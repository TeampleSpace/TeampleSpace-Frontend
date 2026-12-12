import { z } from 'zod'
import type { ApiClient } from '../../shared/api/client.ts'
import { api } from '../session/api.ts'
import type { Job } from './model.ts'
import { jobSchema, materialSchema } from './model.ts'

function limitedText(max: number) {
  return z.string().min(1).refine(value => value.length <= max || Array.from(value).length <= max)
}

// 백엔드 계약 stage-2.schema.json의 MaterialResearchResult
// action은 이어 묻기를 처리한 방식이다. save는 앞선 답변을 자료로 추가했고 rewrite는 형태만 바꿨다. 없으면 조사다
const researchResultSchema = z.object({
  type: z.literal('material_research'),
  action: z.enum(['research', 'save', 'rewrite']).optional(),
  topic: limitedText(200),
  markdown: limitedText(8000),
  sources: z.array(z.object({ title: limitedText(200), url: z.string().regex(/^https?:\/\//).max(2000) })).min(1).max(10),
  // 조사가 찾은 웹 이미지. 이 항목이 생기기 전의 결과에는 없다. 형식이 어긋나면 답변은 살리고 이미지만 뺀다
  images: z.array(z.object({
    url: z.string().regex(/^https:\/\//).max(2000), alt: z.string().max(200), sourceUrl: z.string().regex(/^https?:\/\//).max(2000),
  })).max(6).default([]).catch([]),
})
const editedResultSchema = researchResultSchema.extend({ markdown: limitedText(100000) })

export function parseResearchResult(job: Job) {
  const operation = job.research?.operation
  const schema = operation === 'revise' || operation === 'organize' ? editedResultSchema : researchResultSchema
  return schema.safeParse(job.resultRef)
}

export type ResearchResult = z.infer<typeof researchResultSchema>
export type ResearchImage = ResearchResult['images'][number]
export const topicMax = 200

export type ResearchOperation = 'append' | 'revise' | 'organize'
export type ResearchTarget = { materialId: string; operation: ResearchOperation; expectedVersion: number; expectedMemoSeq?: number; expectedMemoEpoch?: number }

export function researchTopic(job: Job) {
  return job.research?.topic ?? (typeof job.resultRef?.topic === 'string' ? job.resultRef.topic : '')
}

const page = z.object({ items: z.array(jobSchema), nextCursor: z.string().nullable() })

export function createResearchApi(client: ApiClient) {
  const path = (projectId: string) => `/projects/${encodeURIComponent(projectId)}`
  return {
    start: (projectId: string, topic: string, key: string, target?: ResearchTarget | { followUpJobId: string }) =>
      client.request(`${path(projectId)}/research-jobs`, jobSchema, {
        method: 'POST', body: { topic, ...target }, idempotencyKey: key, timeoutMs: 15000,
      }),
    // 대화의 첫 조사 목록과 한 대화의 이어 묻기. 서버는 최근 것부터 준다
    threads: (projectId: string, cursor?: string, signal?: AbortSignal) =>
      client.request(`${path(projectId)}/jobs?${new URLSearchParams({ type: 'material_research', targetType: 'project', limit: '30', ...(cursor && { cursor }) })}`, page, { timeoutMs: 10000, signal }),
    thread: (projectId: string, threadId: string, signal?: AbortSignal) =>
      client.request(`${path(projectId)}/jobs?${new URLSearchParams({ type: 'material_research', targetType: 'research_thread', targetId: threadId, limit: '100' })}`, page, { timeoutMs: 10000, signal }),
    apply: (projectId: string, jobId: string, body: { title: string }) =>
      client.request(`${path(projectId)}/research-jobs/${encodeURIComponent(jobId)}/apply`, z.object({ material: materialSchema }), {
        method: 'POST', body, timeoutMs: 20000,
      }),
  }
}
export const researchApi = createResearchApi(api)
