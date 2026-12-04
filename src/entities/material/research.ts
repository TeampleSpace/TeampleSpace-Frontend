import { z } from 'zod'
import type { ApiClient } from '../../shared/api/client.ts'
import { api } from '../session/api.ts'
import type { Job } from './model.ts'
import { jobSchema, materialSchema } from './model.ts'

function limitedText(max: number) {
  return z.string().min(1).refine(value => value.length <= max || Array.from(value).length <= max)
}

// 백엔드 계약 stage-2.schema.json의 MaterialResearchResult
const researchResultSchema = z.object({
  type: z.literal('material_research'),
  topic: limitedText(200),
  markdown: limitedText(8000),
  sources: z.array(z.object({ title: limitedText(200), url: z.string().regex(/^https?:\/\//).max(2000) })).min(1).max(10),
})
const editedResultSchema = researchResultSchema.extend({ markdown: limitedText(100000) })

export function parseResearchResult(job: Job) {
  const operation = job.research?.operation
  const schema = operation === 'revise' || operation === 'organize' ? editedResultSchema : researchResultSchema
  return schema.safeParse(job.resultRef)
}

export type ResearchResult = z.infer<typeof researchResultSchema>
export const topicMax = 200

export type ResearchOperation = 'append' | 'revise' | 'organize'
export type ResearchTarget = { materialId: string; operation: ResearchOperation; expectedVersion: number; expectedMemoSeq?: number; expectedMemoEpoch?: number }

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
    apply: (projectId: string, jobId: string, body: { title: string }) =>
      client.request(`${path(projectId)}/research-jobs/${encodeURIComponent(jobId)}/apply`, z.object({ material: materialSchema }), {
        method: 'POST', body, timeoutMs: 20000,
      }),
  }
}
export const researchApi = createResearchApi(api)
