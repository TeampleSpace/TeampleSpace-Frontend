import { z } from 'zod'
import { fileFormat } from './fileFormats.ts'

// 백엔드 계약의 자료, 원문, 팀 메모, 작업 형식을 옮긴 것이다
// 기준은 contracts/schemas/stage-2.schema.json과 api.schema.json이며 형식을 따로 만들지 않는다

const version = z.number().int().min(1)
export const materialKindSchema = z.enum(['file', 'link', 'memo'])
export type MaterialKind = z.infer<typeof materialKindSchema>
// research는 AI 자료 조사 결과를 저장한 메모다
export const materialCreatedFromSchema = z.enum(['direct', 'research'])
// 목록 탭. research 탭은 AI 자료 조사로 저장한 메모만 모은다
export const materialTabSchema = z.enum(['file', 'link', 'memo', 'research'])
export type MaterialTab = z.infer<typeof materialTabSchema>
export const materialStatusSchema = z.enum(['processing', 'ready', 'failed'])
const personSchema = z.object({ userId: z.string(), name: z.string() })
const pageCount = z.number().int().min(1).nullable()

export const jobSchema = z.object({
  id: z.string(), projectId: z.string().optional(), type: z.string(),
  status: z.enum(['queued', 'running', 'succeeded', 'failed', 'canceled']),
  progress: z.number().int().min(0).max(100),
  targetType: z.string().optional(), targetId: z.string().optional(), attempt: z.number().int().min(0).optional(),
  inputVersions: z.record(z.string(), z.unknown()).optional(),
  research: z.object({
    topic: z.string(), operation: z.enum(['new', 'append', 'revise', 'organize']),
    materialKind: materialKindSchema.optional(), materialId: z.string().optional(), materialTitle: z.string().optional(), appliedMaterialId: z.string().optional(), applicationConflict: z.boolean().optional(),
    // 이어 묻는 조사가 속한 대화의 첫 조사와 바로 앞 조사
    threadId: z.string().optional(), followUpJobId: z.string().optional(),
    // 자료에서 골라 이 조사에 인용한 글
    quote: z.object({ materialId: z.string(), text: z.string() }).optional(),
    // 조사를 요청한 팀원. 이어 묻기와 자료 추가는 이 팀원만 한다
    requester: z.object({ id: z.string(), name: z.string() }).optional(),
  }).optional(),
  resultRef: z.record(z.string(), z.unknown()).nullable().optional(),
  error: z.object({ code: z.string(), message: z.string(), retryable: z.boolean().optional() }).nullable().optional(),
  cancelRequestedAt: z.string().nullable().optional(),
  createdAt: z.string(), updatedAt: z.string(), finishedAt: z.string().nullable().optional(),
})
export type Job = z.infer<typeof jobSchema>
export const jobPageSchema = z.object({ items: z.array(jobSchema), nextCursor: z.string().nullable() })

// 조사로 만든 메모만 객체이고 그 밖의 자료는 null이다. 본문이 바뀌면 서버가 확인 전으로 돌린다
// 백엔드 계약 확정 전 초안이라 바뀌면 이 묶음만 고친다
export const verificationSchema = z.object({
  status: z.enum(['unverified', 'verified']),
  verifiedBy: personSchema.nullable(),
  verifiedAt: z.string().nullable(),
})
export type Verification = z.infer<typeof verificationSchema>
// 출처 대조 작업의 결과. AI 판정은 참고용이고 확인 표시를 바꾸지 않는다
export const verificationResultSchema = z.object({
  type: z.literal('material_verification'), revisionId: z.string(),
  // 인용 문장 전체 수. 앞의 일부만 대조하면 claims보다 크다. 이 값이 없던 때의 결과는 claims 수로 본다
  totalClaims: z.number().int().nonnegative().optional(),
  claims: z.array(z.object({
    text: z.string(), sourceUrl: z.string(), verdict: z.enum(['supported', 'unsupported', 'unreachable', 'inconclusive']),
    note: z.string().nullable().optional(),
  })),
})
export type VerificationResult = z.infer<typeof verificationResultSchema>

const summaryFields = {
  id: z.string(), projectId: z.string(), kind: materialKindSchema, createdFrom: materialCreatedFromSchema.optional(),
  title: z.string(), status: materialStatusSchema,
  version, pageCount, memoEpoch: z.number().int().nonnegative().optional(), createdBy: personSchema, createdAt: z.string(), updatedAt: z.string(),
  verification: verificationSchema.nullable().optional(),
}
export const materialSummarySchema = z.object(summaryFields)
export type MaterialSummary = z.infer<typeof materialSummarySchema>
export const materialListSchema = z.object({
  items: z.array(materialSummarySchema), nextCursor: z.string().nullable(),
  counts: z.object({ all: z.number().int(), file: z.number().int(), link: z.number().int(), memo: z.number().int(), research: z.number().int().optional() }),
})
export type MaterialList = z.infer<typeof materialListSchema>

export const materialAnalysisSchema = z.object({
  overview: z.string(),
  keyPoints: z.array(z.object({ claim: z.string(), evidence: z.string() })),
  presentationPoints: z.array(z.string()),
})
export type MaterialAnalysis = z.infer<typeof materialAnalysisSchema>

export const materialRevisionSchema = z.object({
  id: z.string(), sourceVersion: version, pageCount, summary: z.string().nullable(), analysis: materialAnalysisSchema.nullable(),
  excerpt: z.object({ text: z.string(), page: z.number().int().min(1).nullable() }).nullable(),
  createdBy: personSchema, createdAt: z.string(),
})
export const materialSchema = z.object({
  ...summaryFields,
  description: z.string().nullable(),
  source: z.object({
    fileName: z.string().nullable(), mimeType: z.string().nullable(),
    sizeBytes: z.number().int().nullable(), url: z.string().nullable(),
  }),
  currentRevision: materialRevisionSchema.nullable(),
  job: jobSchema.nullable(),
  summaryJob: jobSchema.nullable().optional(),
  canDelete: z.boolean(),
})
export type Material = z.infer<typeof materialSchema>
export const materialEnvelopeSchema = z.object({ material: materialSchema })
export const materialCreatedSchema = z.object({ material: materialSchema, job: jobSchema.nullable() })
export const materialDeletedSchema = z.object({
  tombstone: z.object({ resourceType: z.literal('material'), id: z.string(), version, deletedAt: z.string() }),
  eventId: z.string(),
})

export const uploadTicketSchema = z.object({
  uploadId: z.string(), uploadUrl: z.string().min(1), uploadMethod: z.literal('PUT'),
  uploadHeaders: z.record(z.string(), z.string()), expiresAt: z.string(),
})
export type UploadTicket = z.infer<typeof uploadTicketSchema>

// 메모와 슬라이드에 넣는 프로젝트 이미지. url은 같은 출처의 받기 주소다
export const projectImageSchema = z.object({ fileObjectId: z.string(), url: z.string().startsWith('/v1/projects/') })
export type ProjectImage = z.infer<typeof projectImageSchema>
// 슬라이드에 놓을 수 있는 프로젝트 이미지. 최근 것부터 온다
export const projectImageListSchema = z.object({
  items: z.array(projectImageSchema.extend({
    fileName: z.string().nullable(), mimeType: z.string(), sizeBytes: z.number(), createdAt: z.string(), materialId: z.string().nullable(),
  })),
  nextCursor: z.string().nullable(),
})
export type ProjectImageItem = z.infer<typeof projectImageListSchema>['items'][number]

export const materialSourceSchema = z.object({
  materialId: z.string(), revisionId: z.string(), sourceVersion: version, kind: materialKindSchema, title: z.string(),
  file: z.object({
    url: z.string().min(1), expiresAt: z.string(), mimeType: z.string(), fileName: z.string(),
    sizeBytes: z.number().int().min(1), pageCount, text: z.string().nullable().optional(),
  }).nullable(),
  markdown: z.string().nullable(),
  link: z.object({ url: z.string(), title: z.string().nullable(), text: z.string() }).nullable(),
})
export type MaterialSource = z.infer<typeof materialSourceSchema>

export const materialNoteSchema = z.object({
  materialId: z.string(), markdown: z.string(), version: z.number().int().min(0),
  updatedBy: z.string().nullable(), updatedByName: z.string().nullable(), updatedAt: z.string().nullable(),
})
export type MaterialNote = z.infer<typeof materialNoteSchema>
export const materialNoteSavedSchema = z.object({ materialId: z.string(), version, eventId: z.string() })

// 노트가 달린 본문 글. start와 end는 화면이 만든 위치 값이고 서버는 그대로 돌려준다
export const commentAnchorSchema = z.object({
  exact: z.string(), prefix: z.string().optional(), suffix: z.string().optional(), start: z.string().optional(), end: z.string().optional(),
})
export type CommentAnchor = z.infer<typeof commentAnchorSchema>
export const materialCommentSchema = z.object({
  id: z.string(), materialId: z.string(), body: z.string(),
  author: z.object({ userId: z.string(), name: z.string() }), createdAt: z.string(),
  anchor: commentAnchorSchema.nullish(), resolvedAt: z.string().nullish(), resolvedBy: z.object({ userId: z.string(), name: z.string() }).nullish(),
})
export type MaterialComment = z.infer<typeof materialCommentSchema>
export const materialCommentListSchema = z.object({ items: z.array(materialCommentSchema), nextCursor: z.string().nullable() })
export const materialCommentDeletedSchema = z.object({ id: z.string(), materialId: z.string(), deleted: z.literal(true) })

// 계약이 정한 입력 길이
export const limits = { title: 255, description: 2000, markdown: 100000, note: 20000, comment: 2000, url: 2048 }

export const kindLabels: Record<MaterialKind, string> = { file: '파일', link: '링크', memo: '노트' }
export const tabLabels: Record<MaterialTab, string> = { ...kindLabels, research: '조사' }
const statusLabels: Record<MaterialSummary['status'], string> = {
  processing: '처리 중', ready: '분석 완료', failed: '분석 실패',
}
// 링크는 AI 분석 없이 본문만 읽으므로 읽기 결과로 부른다
const linkStatusLabels: Record<MaterialSummary['status'], string> = {
  processing: '본문 읽는 중', ready: '본문 읽음', failed: '본문 읽지 못함',
}
export function statusLabel(item: Pick<MaterialSummary, 'kind' | 'status'>) {
  return (item.kind === 'link' ? linkStatusLabels : statusLabels)[item.status]
}

// 목록과 상세의 유형 줄. PDF는 실제 쪽수를 함께 보여 준다
export function kindLine(item: Pick<MaterialSummary, 'kind' | 'pageCount'> & { createdFrom?: MaterialSummary['createdFrom']; source?: { mimeType: string | null } }) {
  if (item.createdFrom === 'research') return '조사'
  const label = item.kind === 'file' && item.source ? fileFormat(item.source.mimeType) : kindLabels[item.kind]
  return item.pageCount ? `${label} · ${item.pageCount}쪽` : label
}

// 오늘과 어제는 시각으로, 그 밖은 날짜로 적는다
export function formatWhen(value: string, now = new Date()) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const day = (target: Date) => new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime()
  const diff = Math.round((day(now) - day(date)) / 86400000)
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  if (diff === 0) return `오늘 ${time}`
  if (diff === 1) return `어제 ${time}`
  return `${date.getFullYear() === now.getFullYear() ? '' : `${date.getFullYear()}년 `}${date.getMonth() + 1}월 ${date.getDate()}일`
}

export function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

// 링크 주소는 서버에 보내기 전에 형식만 확인한다. 허용 여부는 서버가 정한다
export function normalizeUrl(value: string): string | null {
  const text = value.trim()
  if (!text || text.length > limits.url) return null
  try {
    const url = new URL(text)
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) return null
    return url.toString()
  } catch { return null }
}

// 분석 작업의 실패 코드별 안내. 계약의 오류 코드 목록에서 HTTP 상태가 없는 항목이다
export const jobErrorMessages: Record<string, string> = {
  ANALYSIS_FAILED: '분석 중 문제가 생겼어요. 잠시 뒤 다시 시도해 주세요',
  MATERIAL_UNREADABLE: '파일을 읽을 수 없어요. 손상됐거나 암호가 걸린 파일인지 확인해 주세요',
  LINK_FETCH_FAILED: '사이트에서 문서를 받지 못했어요. 주소가 틀렸거나 사이트가 외부 수집을 막았을 수 있어요',
  LINK_BLOCKED: '이 주소의 문서는 가져올 수 없어요',
  LINK_UNSUPPORTED_CONTENT: '글로 읽을 수 없는 형식의 링크예요',
  LINK_TOO_LARGE: '문서가 너무 커서 가져오지 못했어요',
  LINK_NO_CONTENT: '로그인 화면이거나 본문이 거의 없는 페이지예요',
  JOB_ATTEMPTS_EXHAUSTED: '분석을 끝내지 못했어요. 다시 시도해 주세요',
  JOB_TARGET_GONE: '자료가 삭제되어 분석을 멈췄어요',
}

// 진행률을 아직 모르면 값 없이 두어 움직이는 막대로 보여 준다
export const jobPercent = (job: Pick<Job, 'status' | 'progress'>) => job.status === 'running' && job.progress > 0 ? job.progress : undefined
