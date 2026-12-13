import { ApiError, TransportError } from '../../shared/api/client.ts'
import type { ApiClient } from '../../shared/api/client.ts'
import { errorBodySchema } from '../../shared/api/contract.ts'
import { api } from '../session/api.ts'
import {
  jobPageSchema, jobSchema, materialCreatedSchema, materialEnvelopeSchema, materialDeletedSchema, materialListSchema,
  materialNoteSchema, materialSchema, materialSourceSchema, uploadTicketSchema, materialCommentSchema, projectImageSchema, projectImageListSchema,
  materialCommentListSchema, materialCommentDeletedSchema,
} from './model.ts'
import type { CommentAnchor, Job, MaterialSummary, MaterialTab, UploadTicket } from './model.ts'

const segment = encodeURIComponent
export type MaterialQuery = { q?: string; kind?: MaterialTab | ''; status?: MaterialSummary['status']; cursor?: string; limit?: number }

export function createMaterialsApi(client: ApiClient, fetchImpl: typeof fetch = (input, init) => fetch(input, init)) {
  const created = (path: string, body: unknown, key: string) =>
    client.request(path, materialCreatedSchema, { method: 'POST', body, idempotencyKey: key, timeoutMs: 20000 })
  return {
    list: (projectId: string, query: MaterialQuery = {}, signal?: AbortSignal) => {
      const params = new URLSearchParams({ limit: String(query.limit ?? 30) })
      if (query.q) params.set('q', query.q)
      if (query.kind) params.set('kind', query.kind)
      if (query.status) params.set('status', query.status)
      if (query.cursor) params.set('cursor', query.cursor)
      return client.request(`/projects/${segment(projectId)}/materials?${params}`, materialListSchema, { timeoutMs: 10000, signal })
    },
    get: (id: string, signal?: AbortSignal) => client.request(`/materials/${segment(id)}`, materialSchema, { timeoutMs: 10000, signal }),
    // 이름, 설명, 마크다운 본문 가운데 보낸 항목만 바꾼다
    update: (id: string, expectedVersion: number, body: { title?: string; description?: string; markdown?: string; expectedMemoEpoch?: number }) =>
      client.request(`/materials/${segment(id)}`, materialSchema, { method: 'PATCH', body: { ...body, expectedVersion }, timeoutMs: 15000 }),
    remove: (id: string, expectedVersion: number) =>
      client.request(`/materials/${segment(id)}`, materialDeletedSchema, { method: 'DELETE', body: { expectedVersion }, timeoutMs: 15000 }),
    // 보관한 원본으로 분석만 다시 한다. 재시도할 때 같은 키를 다시 보낸다
    reprocess: (id: string, key: string) =>
      client.request(`/materials/${segment(id)}/reprocess`, materialCreatedSchema, { method: 'POST', idempotencyKey: key, timeoutMs: 15000 }),
    summarize: (id: string, expectedRevisionId: string, key: string) =>
      client.request(`/materials/${segment(id)}/summary-jobs`, jobSchema, {
        method: 'POST', body: { expectedRevisionId }, idempotencyKey: key, timeoutMs: 15000,
      }),
    // 지금 개정에 팀원 확인 표시를 붙이거나 뗀다
    verify: (id: string, expectedVersion: number, verified: boolean) =>
      client.request(`/materials/${segment(id)}/verification`, materialEnvelopeSchema, { method: 'PUT', body: { expectedVersion, verified }, timeoutMs: 15000 }),
    verifySources: (id: string, expectedRevisionId: string, key: string) =>
      client.request(`/materials/${segment(id)}/verification-jobs`, jobSchema, {
        method: 'POST', body: { expectedRevisionId }, idempotencyKey: key, timeoutMs: 15000,
      }),
    // 자료의 가장 최근 출처 대조 작업. 자료 응답에는 담기지 않는다
    // status를 주면 그 상태의 가장 최근 작업만 찾는다
    latestVerification: async (projectId: string, id: string, signal?: AbortSignal, status?: Job['status']): Promise<Job | undefined> => {
      const params = new URLSearchParams({ type: 'material_verification', targetType: 'material', targetId: id, limit: '1', ...status && { status } })
      return (await client.request(`/projects/${segment(projectId)}/jobs?${params}`, jobPageSchema, { timeoutMs: 10000, signal })).items[0]
    },
    note: (id: string, signal?: AbortSignal) => client.request(`/materials/${segment(id)}/note`, materialNoteSchema, { timeoutMs: 10000, signal }),
    // 오래된 댓글부터 온다. cursor는 앞 페이지 마지막 댓글이다
    comments: (id: string, cursor?: string, signal?: AbortSignal) =>
      client.request(`/materials/${segment(id)}/comments${cursor ? `?${new URLSearchParams({ cursor })}` : ''}`, materialCommentListSchema, { timeoutMs: 10000, signal }),
    // 응답을 받지 못하면 같은 키로 다시 보낸다
    addComment: (id: string, body: string, key: string, anchor?: CommentAnchor) =>
      client.request(`/materials/${segment(id)}/comments`, materialCommentSchema, { method: 'POST', body: anchor ? { body, anchor } : { body }, idempotencyKey: key, timeoutMs: 15000 }),
    // 해결과 다시 열기. 이미 같은 상태면 서버가 그대로 돌려준다
    resolveComment: (id: string, commentId: string, resolved: boolean) =>
      client.request(`/materials/${segment(id)}/comments/${segment(commentId)}`, materialCommentSchema, { method: 'PATCH', body: { resolved }, timeoutMs: 15000 }),
    deleteComment: (id: string, commentId: string) =>
      client.request(`/materials/${segment(id)}/comments/${segment(commentId)}`, materialCommentDeletedSchema, { method: 'DELETE', timeoutMs: 15000 }),
    job: (id: string, signal?: AbortSignal) => client.request(`/jobs/${segment(id)}`, jobSchema, { timeoutMs: 10000, signal }),
    // 한 개정의 원문. 개정을 주지 않으면 현재 개정이다
    source: (id: string, revisionId?: string, signal?: AbortSignal) =>
      client.request(`/materials/${segment(id)}/source${revisionId ? `?${new URLSearchParams({ revisionId })}` : ''}`, materialSourceSchema, { timeoutMs: 10000, signal }),
    prepareUpload: (projectId: string, body: { kind: string; fileName: string; mimeType: string; sizeBytes: number; checksumSha256: string }, signal?: AbortSignal) =>
      client.request(`/projects/${segment(projectId)}/uploads`, uploadTicketSchema, { method: 'POST', body, timeoutMs: 15000, signal }),
    // 파일 전송에는 발급받은 헤더만 싣는다. CSRF 헤더는 싣지 않는다
    sendFile: async (ticket: UploadTicket, file: Blob, signal?: AbortSignal) => {
      let response: Response
      try {
        response = await fetchImpl(ticket.uploadUrl, { method: ticket.uploadMethod, headers: ticket.uploadHeaders, body: file, signal })
      } catch (cause) {
        if (signal?.aborted) throw cause
        throw new TransportError('network', { cause })
      }
      if (response.ok) return
      const error = errorBodySchema.safeParse(await response.json().catch(() => undefined))
      if (error.success) throw new ApiError(response.status, error.data)
      throw new TransportError('invalid_response', { status: response.status })
    },
    // 등록 요청은 응답을 받지 못하면 같은 키와 본문으로 다시 보낸다
    createFile: (projectId: string, body: { uploadId: string; title?: string }, key: string) => created(`/projects/${segment(projectId)}/materials/file`, body, key),
    images: (projectId: string, cursor?: string, signal?: AbortSignal) => {
      const params = new URLSearchParams({ limit: '30', ...cursor && { cursor } })
      return client.request(`/projects/${segment(projectId)}/images?${params}`, projectImageListSchema, { timeoutMs: 10000, signal })
    },
    createImage: (projectId: string, body: { uploadId: string }, key: string) =>
      client.request(`/projects/${segment(projectId)}/images`, projectImageSchema, { method: 'POST', body, idempotencyKey: key, timeoutMs: 20000 }),
    createLink: (projectId: string, body: { url: string; title?: string; description?: string }, key: string) => created(`/projects/${segment(projectId)}/materials/link`, body, key),
    createMemo: (projectId: string, body: { title: string; markdown: string; createdFrom?: 'research' }, key: string) => created(`/projects/${segment(projectId)}/materials/memo`, body, key),
    cancelJob: (id: string) => client.request(`/jobs/${segment(id)}/cancel`, jobSchema, { method: 'POST', timeoutMs: 15000 }),
  }
}
export type MaterialsApi = ReturnType<typeof createMaterialsApi>
export const materialsApi = createMaterialsApi(api)
