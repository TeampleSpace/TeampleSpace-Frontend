import { z } from 'zod'
import { api } from '../session/api.ts'
import { jobSchema } from '../material/model.ts'

// 발표 대본. 백엔드 계약 확정 전 초안이라 바뀌면 이 묶음만 고친다
// 대본이 없는 슬라이드는 키워드가 비어 있고 오래됨이다. 대본을 만든 적이 없으면 generation이 null이다
export const scriptSlideSchema = z.object({
  slideId: z.string(),
  keywords: z.array(z.string()),
  transition: z.string().nullable(),
  stale: z.boolean(),
})
export type ScriptSlide = z.infer<typeof scriptSlideSchema>

export const scriptSchema = z.object({
  generation: z.number().int().nullable(),
  slides: z.array(scriptSlideSchema),
  // 가장 최근 대본 작업. 없으면 null이다
  job: jobSchema.nullable(),
})
export type Script = z.infer<typeof scriptSchema>

const path = (presentationId: string) => `/presentations/${encodeURIComponent(presentationId)}`

export const scriptApi = {
  get: (presentationId: string, signal?: AbortSignal) =>
    api.request(`${path(presentationId)}/script`, scriptSchema, { timeoutMs: 10000, signal }),
  // 진행 중인 대본 작업이 있으면 서버가 새로 만들지 않고 그 작업을 돌려준다
  create: (presentationId: string, key: string) =>
    api.request(`${path(presentationId)}/script-jobs`, jobSchema, { method: 'POST', idempotencyKey: key, timeoutMs: 15000 }),
}
