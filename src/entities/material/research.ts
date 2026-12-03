import { z } from 'zod'
import type { ApiClient } from '../../shared/api/client.ts'
import { api } from '../session/api.ts'
import type { Job } from './model.ts'
import { jobSchema, materialSchema } from './model.ts'

// 백엔드 계약 stage-2.schema.json의 MaterialResearchResult
export const researchResultSchema = z.object({
  type: z.literal('material_research'),
  topic: z.string().min(1).max(200),
  markdown: z.string().min(1).max(8000),
  sources: z.array(z.object({ title: z.string().min(1).max(200), url: z.string().regex(/^https?:\/\//).max(2000) })).min(1).max(10),
})
export type ResearchResult = z.infer<typeof researchResultSchema>
export const topicMax = 200

export type ResearchOperation = 'append' | 'revise' | 'organize'
export type ResearchTarget = { materialId: string; operation: ResearchOperation }

export function researchTopic(job: Job) {
  return job.research?.topic ?? (typeof job.resultRef?.topic === 'string' ? job.resultRef.topic : '')
}

export function createResearchApi(client: ApiClient) {
  const path = (projectId: string) => `/projects/${encodeURIComponent(projectId)}`
  return {
    start: (projectId: string, topic: string, key: string, target?: ResearchTarget) =>
      client.request(`${path(projectId)}/research-jobs`, jobSchema, {
        method: 'POST', body: { topic, ...target }, idempotencyKey: key, timeoutMs: 15000,
      }),
    list: (projectId: string, cursor?: string, signal?: AbortSignal) => {
      const query = new URLSearchParams({ type: 'material_research', limit: '20' })
      if (cursor) query.set('cursor', cursor)
      return client.request(`${path(projectId)}/jobs?${query}`, z.object({ items: z.array(jobSchema), nextCursor: z.string().nullable() }), { timeoutMs: 10000, signal })
    },
    apply: (projectId: string, jobId: string, body: { title?: string; memoUpdate?: { after: number; data: string } }) =>
      client.request(`${path(projectId)}/research-jobs/${encodeURIComponent(jobId)}/apply`, z.object({ material: materialSchema }), {
        method: 'POST', body, timeoutMs: 20000,
      }),
  }
}
export const researchApi = createResearchApi(api)
export function researchMarkdown(result: ResearchResult) {
  const label = (text: string) => text.replace(/[[\]\\]/g, '\\$&')
  const sources = result.sources.map((source, index) => `${index + 1}. [${label(source.title)}](<${source.url}>)`)
  return `> AI 자료 조사로 정리한 내용이에요. 출처에서 사실을 확인해 주세요.\n\n${result.markdown}\n\n## 출처\n\n${sources.join('\n')}\n`
}
