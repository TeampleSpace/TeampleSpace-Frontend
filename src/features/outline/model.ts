import { z } from 'zod'

const version = z.number().int().positive()

export const outlineSourceSchema = z.object({
  materialId: z.string(),
  revisionId: z.string(),
  sourceVersion: version,
  sourceDeleted: z.boolean(),
})

const outlineItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string(),
  position: z.number().int().nonnegative(),
  sourceRefs: z.array(outlineSourceSchema),
})

export const outlineSchema = z.object({
  projectId: z.string(),
  version,
  items: z.array(outlineItemSchema),
})

export type OutlineSource = z.infer<typeof outlineSourceSchema>
export type OutlineItem = z.infer<typeof outlineItemSchema>
export type Outline = z.infer<typeof outlineSchema>
export type OutlineItemInput = { id?: string; title: string; summary: string; sourceIds: string[] }
export type OutlineInput = { expectedVersion: number; items: OutlineItemInput[] }
export type OutlineFields = { title: string; claim: string; content: string; details: string }

export const outlineLimits = { items: 100, title: 255, summary: 10000, sources: 20 }

const claimHeader = '핵심 주장\n'
const contentHeader = '\n\n발표 내용\n'

const escapedHeader = '<!-- teamplespace-outline-escaped-v1 -->\n'
const detailsHeader = '\n\n자세한 설명\n'

export function readOutlineSummary(summary: string): Omit<OutlineFields, 'title'> {
  let claim = ''
  let body = summary
  if (summary.startsWith(claimHeader)) {
    const end = summary.indexOf(contentHeader, claimHeader.length)
    const candidate = summary.slice(claimHeader.length, end)
    if (end >= 0 && !candidate.includes('\n')) {
      claim = candidate
      body = summary.slice(end + contentHeader.length)
    }
  }
  const escaped = body.startsWith(escapedHeader)
  if (escaped) body = body.slice(escapedHeader.length)
  const split = body.indexOf(detailsHeader)
  const content = split < 0 ? body : body.slice(0, split)
  const details = split < 0 ? '' : body.slice(split + detailsHeader.length)
  return { claim, content: escaped ? content.replace(/^(\\+)자세한 설명$/gm, (_, slashes: string) => slashes.slice(1) + '자세한 설명') : content, details }
}

export function writeOutlineSummary(claim: string, content: string, details = '') {
  // 사용자가 본문에 같은 중간 제목을 입력해도 설명과 구분한다
  const escaped = content.includes(detailsHeader) || content.startsWith(escapedHeader)
    ? escapedHeader + content.replace(/^(\\*)자세한 설명$/gm, '\\$1자세한 설명') : content
  const body = claim || escaped.startsWith(claimHeader) ? `${claimHeader}${claim}${contentHeader}${escaped}` : escaped
  return details ? body + detailsHeader + details : body
}

export function fieldsOf(item?: OutlineItem): OutlineFields {
  return { title: item?.title ?? '', ...readOutlineSummary(item?.summary ?? '') }
}

export function outlineItemInput(item: OutlineItem): OutlineItemInput {
  return { id: item.id, title: item.title, summary: item.summary, sourceIds: item.sourceRefs.filter((source) => !source.sourceDeleted).map((source) => source.materialId) }
}

export function validateOutlineFields(fields: OutlineFields) {
  const title = fields.title.trim()
  const summary = writeOutlineSummary(fields.claim.trim(), fields.content, fields.details)
  const titleError = !title ? '슬라이드 제목을 입력해 주세요' : undefined
  const summaryError = Array.from(summary).length > outlineLimits.summary ? '핵심 주장, 발표 내용, 자세한 설명을 합쳐 10000자까지 입력할 수 있어요' : undefined
  return { title, summary, titleError, summaryError }
}
