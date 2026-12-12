import { fileExtensions } from '../../entities/material/fileFormats.ts'
import { ApiError } from '../../shared/api/client.ts'
import type { MaterialsApi } from '../../entities/material/api.ts'
import { isUncertain } from '../../entities/material/errors.ts'
import { formatBytes } from '../../entities/material/model.ts'
import type { Material, ProjectImage, UploadTicket } from '../../entities/material/model.ts'

export type UploadStep = 'hashing' | 'preparing' | 'sending' | 'registering'
export const uploadSteps: { step: UploadStep; label: string }[] = [
  { step: 'hashing', label: '파일 확인' },
  { step: 'preparing', label: '업로드 준비' },
  { step: 'sending', label: '파일 전송' },
  { step: 'registering', label: '자료 등록' },
]

// 다시 시도할 때 이어 쓰는 진행 상태. 파일을 바꾸면 새로 만든다
export type UploadProgress = {
  ticket?: UploadTicket
  sent?: boolean
  // 결과를 모르는 등록 요청. 같은 키와 본문으로 다시 보낸다
  register?: { key: string; body: { uploadId: string; title?: string } }
}

export type UploadRule = { kind: string; mimeType: string; maxBytes: number }

// 올리기 전에 기능 지원 정보의 형식과 크기로 확인한다. 최종 판단은 서버가 한다
export function fileRule(file: File, rules: UploadRule[]) {
  const dot = file.name.lastIndexOf('.')
  const extension = dot < 0 ? '' : file.name.slice(dot + 1).toLowerCase()
  const match = rules.find((rule) => rule.mimeType === file.type)
  if (match) return match.kind === 'material_pdf' || fileExtensions[match.mimeType]?.includes(extension) ? match : undefined
  if (!['', 'application/octet-stream', 'application/zip', 'application/x-ole-storage'].includes(file.type)) return undefined
  return rules.find((rule) => fileExtensions[rule.mimeType]?.includes(extension))
}

export function checkFile(file: File, rules: UploadRule[]): string | null {
  if (!rules.length) return '지금은 파일을 올릴 수 없어요. 잠시 뒤 다시 시도해 주세요'
  const rule = fileRule(file, rules)
  if (!rule) return '지원하지 않는 파일 형식이에요'
  if (file.size === 0) return '빈 파일은 올릴 수 없어요'
  if (file.size > rule.maxBytes) return `파일이 ${formatBytes(rule.maxBytes)}를 넘어요`
  return null
}

export async function sha256Hex(file: Blob) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

// 업로드 준비, 파일 전송, 등록을 차례로 한다. 실패한 단계부터 다시 이어 간다
// 등록만 자료 파일과 프로젝트 이미지가 달라 함수로 받는다
export async function upload<T>(
  api: MaterialsApi, projectId: string, file: File, rule: UploadRule, progress: UploadProgress,
  onStep: (step: UploadStep) => void, register: (body: { uploadId: string; title?: string }, key: string) => Promise<T>,
  title = '', signal?: AbortSignal,
): Promise<T> {
  try {
    // 응답을 잃은 등록은 티켓이 만료됐어도 먼저 같은 요청으로 확인한다
    if (progress.register) {
      onStep('registering')
      return await register(progress.register.body, progress.register.key)
    }
    if (!progress.ticket || new Date(progress.ticket.expiresAt).getTime() <= Date.now()) {
      onStep('hashing')
      const checksumSha256 = await sha256Hex(file)
      signal?.throwIfAborted()
      onStep('preparing')
      progress.ticket = await api.prepareUpload(projectId, { kind: rule.kind, fileName: file.name, mimeType: rule.mimeType, sizeBytes: file.size, checksumSha256 }, signal)
      progress.sent = false; progress.register = undefined
    }
    if (!progress.sent) {
      onStep('sending')
      await api.sendFile(progress.ticket, file, signal)
      progress.sent = true
    }
    signal?.throwIfAborted()
    onStep('registering')
    progress.register ??= { key: crypto.randomUUID(), body: { uploadId: progress.ticket.uploadId, ...(title ? { title } : {}) } }
    return await register(progress.register.body, progress.register.key)
  } catch (reason) {
    // 결과를 모르는 등록만 같은 키로 다시 보낸다
    if (!isUncertain(reason)) progress.register = undefined
    if (reason instanceof ApiError) {
      // 전송이 끝나지 않았으면 전송부터, 업로드를 못 쓰게 됐으면 준비부터 다시 한다
      if (reason.code === 'UPLOAD_INCOMPLETE') progress.sent = false
      if (['UPLOAD_EXPIRED', 'UPLOAD_REJECTED', 'UPLOAD_ALREADY_USED', 'FILE_URL_EXPIRED', 'NOT_FOUND'].includes(reason.code)) {
        progress.ticket = undefined; progress.sent = false
      }
    }
    throw reason
  }
}

export const addFile = (
  api: MaterialsApi, projectId: string, file: File, title: string, rule: UploadRule,
  progress: UploadProgress, onStep: (step: UploadStep) => void, signal?: AbortSignal,
): Promise<Material> =>
  upload(api, projectId, file, rule, progress, onStep, async (body, key) => (await api.createFile(projectId, body, key)).material, title, signal)

// 메모와 슬라이드에 넣을 이미지를 올린다. 형식은 기능 지원 정보의 image 항목으로 고른다
export const addImage = (api: MaterialsApi, projectId: string, file: File, rule: UploadRule, progress: UploadProgress, signal?: AbortSignal): Promise<ProjectImage> =>
  upload(api, projectId, file, rule, progress, () => {}, (body, key) => api.createImage(projectId, body, key), '', signal)

export const imageRule = (file: File, rules: UploadRule[]) => rules.find((rule) => rule.kind === 'image' && rule.mimeType === file.type)

// 본문에는 같은 출처의 프로젝트 이미지만 그린다. 바깥 주소는 요청하지 않는다
export const isProjectImage = (src: unknown): src is string => typeof src === 'string' && /^\/v1\/projects\/[^/?#]+\/images\/[^/?#]+$/.test(src)

// 업로드 단계의 실패를 사용자 문구로 바꾼다
export function uploadErrorMessage(reason: unknown, rule: UploadRule | undefined): string | null {
  if (!(reason instanceof ApiError)) return null
  const detail = reason.fieldErrors[0]?.code
  const messages: Record<string, string> = {
    UPLOAD_TYPE_NOT_ALLOWED: '지원하지 않는 파일 형식이에요',
    UPLOAD_TOO_LARGE: rule ? `파일이 ${formatBytes(rule.maxBytes)}를 넘어요` : '파일이 허용 크기를 넘어요',
    UPLOAD_EXPIRED: '업로드 시간이 지났어요. 다시 시도하면 파일을 처음부터 올려요',
    UPLOAD_INCOMPLETE: '파일 전송이 끝나지 않았어요. 다시 시도하면 파일을 다시 보내요',
    UPLOAD_ALREADY_USED: '이미 등록한 업로드예요. 자료 목록을 확인해 주세요',
    UPLOAD_REJECTED: detail === 'NOT_PDF' ? 'PDF 형식이 아니에요. 다른 파일을 선택해 주세요' : detail === 'TYPE_MISMATCH' ? '파일 내용과 형식이 달라요. 다른 파일을 선택해 주세요' : '전송한 파일을 확인하지 못했어요. 다시 시도하면 파일을 처음부터 올려요',
    FILE_URL_EXPIRED: '업로드 주소가 만료됐어요. 다시 시도하면 파일을 처음부터 올려요',
  }
  return messages[reason.code] ?? null
}
