import { z } from 'zod'
import { tidyRanges } from './textRanges.ts'
import { chartContentSchema, chartStyleSchema } from './chart.ts'
import { tableContentSchema, tableStyleSchema } from './table.ts'

// 백엔드 저장소의 공통 계약을 옮긴 문서 형식이다
// 기준은 contracts/schemas/document.schema.json과 api.schema.json이며 형식을 따로 만들지 않는다
// 계약 예제가 이 형식을 통과하는지는 contracts.test.ts에서 확인한다

const version = z.number().int().min(1)
const color = z.string().regex(/^#[0-9A-Fa-f]{6}$/)

export const sourceRefSchema = z.object({
  materialId: z.string(),
  revisionId: z.string(),
  sourceVersion: version,
  chunkId: z.string().optional(),
  page: z.number().int().min(1).optional(),
  excerpt: z.string().optional(),
  // 삭제된 자료 표시
  sourceDeleted: z.boolean().optional(),
})
export type SourceRef = z.infer<typeof sourceRefSchema>

// 캔버스 단위 좌표. rotation은 도 단위, z는 쌓임 순서다
export const geometrySchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  rotation: z.number(),
  z: z.number().int(),
})
export type Geometry = z.infer<typeof geometrySchema>

const elementBase = {
  id: z.string(),
  slideId: z.string(),
  version,
  geometry: geometrySchema,
  sourceRefs: z.array(sourceRefSchema),
  deletedAt: z.string().optional(),
}

// 글상자, 도형, 이미지에 공통인 꾸밈과 편집 속성
// 그림자는 다섯 값이 모두 있어야 하고 묶음은 같은 슬라이드에서 groupId가 같은 요소다
export const shadowSchema = z.object({ color, blur: z.number(), offsetX: z.number(), offsetY: z.number(), opacity: z.number() })
export type Shadow = z.infer<typeof shadowSchema>
const commonStyle = {
  opacity: z.number().min(0).max(1).optional(),
  shadow: shadowSchema.optional(),
  locked: z.boolean().optional(),
  groupId: z.string().optional(),
  flipX: z.boolean().optional(),
  flipY: z.boolean().optional(),
}

// 글 일부의 서식. 위치는 UTF-16 단위(JS 문자열 인덱스)다
export const textRangeSchema = z.looseObject({
  start: z.number().int().min(0),
  end: z.number().int().min(1),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  strike: z.boolean().optional(),
  color: color.optional(),
})
export type TextRange = z.infer<typeof textRangeSchema>

// 내용과 스타일은 계약이 통째로 바꾸므로 이 화면이 모르는 키도 들고 있다가 저장할 때 다시 싣는다
export const textElementSchema = z.object({
  ...elementBase,
  type: z.literal('text'),
  // 줄바꿈은 개행 문자로 표현한다. ranges는 start 순으로 겹치지 않는다
  content: z.looseObject({ text: z.string(), ranges: z.array(textRangeSchema).max(200).optional() }),
  style: z.looseObject({
    fontFamily: z.string().min(1),
    fontSize: z.number().positive(),
    fontWeight: z.number(),
    color,
    align: z.enum(['left', 'center', 'right']),
    // 글자 크기에 대한 배수
    lineHeight: z.number().positive(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    strike: z.boolean().optional(),
    // 줄 하나가 항목 하나다
    list: z.enum(['none', 'bullet', 'number']).optional(),
    verticalAlign: z.enum(['top', 'middle', 'bottom']).optional(),
    // 글자 크기에 대한 배수
    letterSpacing: z.number().optional(),
  ...commonStyle,
  }),
})

export const shapeElementSchema = z.object({
  ...elementBase,
  type: z.literal('shape'),
  content: z.looseObject({
    shape: z.enum(['rect', 'ellipse', 'line', 'triangle', 'star', 'polygon', 'bubble']),
    // 별은 꼭짓점 수와 안쪽 반지름 비율, 다각형은 변 수. 없으면 5, 0.5, 6
    points: z.number().int().min(4).max(12).optional(),
    innerRatio: z.number().min(0.2).max(0.8).optional(),
    sides: z.number().int().min(5).max(12).optional(),
  }),
  style: z.looseObject({
    fill: color.nullable(),
    stroke: color.nullable(),
    strokeWidth: z.number().min(0),
    cornerRadius: z.number().min(0).optional(),
    strokeDash: z.enum(['solid', 'dash', 'dot']).optional(),
    // 선 도형의 양 끝 모양
    lineStart: z.enum(['none', 'arrow']).optional(),
    lineEnd: z.enum(['none', 'arrow']).optional(),
    gradient: z.object({ startColor: color, endColor: color, angle: z.number().min(0).max(360) }).optional(),
  ...commonStyle,
  }),
})

export const imageElementSchema = z.object({
  ...elementBase,
  type: z.literal('image'),
  content: z.looseObject({
    // 이미지는 확정된 파일 식별자로만 참조한다
    fileObjectId: z.string(),
    alt: z.string(),
    // 원본 이미지에 대한 0과 1 사이 비율
    crop: z
      .object({
        x: z.number().min(0).max(1),
        y: z.number().min(0).max(1),
        width: z.number().positive().max(1),
        height: z.number().positive().max(1),
      })
      .optional(),
    // 서버가 정하는 받기 주소와 발표 생성이 놓은 근거 자료. 요청에 넣어도 서버 값을 쓴다
    url: z.string().optional(),
    materialId: z.string().nullable().optional(),
  }),
  style: z.looseObject(commonStyle),
})

// 표. 내용과 스타일의 한도는 table.ts에 있다
export const tableElementSchema = z.object({
  ...elementBase,
  type: z.literal('table'),
  content: tableContentSchema,
  style: tableStyleSchema,
})

// 차트. 내용과 스타일의 한도는 chart.ts에 있다
export const chartElementSchema = z.object({
  ...elementBase,
  type: z.literal('chart'),
  content: chartContentSchema,
  style: chartStyleSchema,
})

// 모르는 종류이거나 모르는 값이 든 요소. 자리만 표시하고 위치와 크기, 삭제만 받는다
// type은 unknown으로 바꾸고 원래 종류는 kind에 둔다. 지운 것을 되돌릴 때 원래 내용 그대로 다시 만든다
const unknownElementSchema = z
  .object({ ...elementBase, type: z.string(), content: z.record(z.string(), z.unknown()), style: z.record(z.string(), z.unknown()) })
  .transform(({ type, ...element }) => ({ ...element, type: 'unknown' as const, kind: type }))

export const elementSchema = z.union([
  z.discriminatedUnion('type', [textElementSchema, shapeElementSchema, imageElementSchema, tableElementSchema, chartElementSchema]),
  unknownElementSchema,
])
export type Element = z.infer<typeof elementSchema>
export type UnknownElement = z.infer<typeof unknownElementSchema>
export type ShapeElement = z.infer<typeof shapeElementSchema>
export type TextElement = z.infer<typeof textElementSchema>
export type ImageElement = z.infer<typeof imageElementSchema>
export type ChartElement = z.infer<typeof chartElementSchema>
export type TableElement = z.infer<typeof tableElementSchema>

// 글을 바꾸면 앞뒤로 같은 부분을 뺀 가운데를 고친 자리로 보고 서식 구간을 옮긴다
// 고친 자리 끝에 닿은 구간은 새 글까지 늘리고 빈 구간은 뺀다. 대리 쌍 가운데에 걸린 경계는 앞으로 당긴다
export function withText(content: TextElement['content'], text: string): TextElement['content'] {
  if (!content.ranges) return { ...content, text }
  const old = content.text
  let head = 0
  while (head < old.length && head < text.length && old[head] === text[head]) head++
  let tail = 0
  while (tail < old.length - head && tail < text.length - head && old[old.length - 1 - tail] === text[text.length - 1 - tail]) tail++
  const cut = old.length - tail
  const moved = (index: number) => index < head ? index : index < cut ? head : index + text.length - old.length
  const at = (index: number) => {
    const end = Math.min(moved(index), text.length)
    return /[\uDC00-\uDFFF]/.test(text.charAt(end)) && /[\uD800-\uDBFF]/.test(text.charAt(end - 1)) ? end - 1 : end
  }
  // 지워서 맞닿은 같은 서식 구간은 합친다
  const ranges = tidyRanges(content.ranges.map((range) => ({ ...range, start: at(range.start), end: at(range.end) })), text.length)
  return { ...content, text, ranges }
}

// 슬라이드 배경. 모든 요소 아래에 그리고 정하지 않은 슬라이드에는 없다. 그라디언트는 도형과 같은 뜻이다
export const backgroundSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('color'), color }),
  z.object({ type: z.literal('gradient'), startColor: color, endColor: color, angle: z.number().min(0).max(360) }),
  // url은 서버가 정하고 보낼 때는 뺀다. fit이 없으면 cover다
  z.object({ type: z.literal('image'), fileObjectId: z.string(), url: z.string(), fit: z.enum(['cover', 'contain']).optional() }),
])
export type Background = z.infer<typeof backgroundSchema>

export const slideSchema = z.object({
  id: z.string(),
  presentationId: z.string(),
  generation: version,
  version,
  layoutId: z.string().nullable().optional(),
  // 이 화면이 모르는 배경은 문서를 막지 않고 그리지 않는다
  background: backgroundSchema.optional().catch(undefined),
  elementIds: z.array(z.string()),
  elements: z.array(elementSchema),
})
export type Slide = z.infer<typeof slideSchema>

const sameOrder = (ids: string[], items: { id: string }[]) =>
  ids.length === items.length && ids.every((id, index) => items[index].id === id)

export const presentationSchema = z
  .object({
    id: z.string(),
    projectId: z.string(),
    schemaVersion: z.literal(1),
    generation: version,
    version,
    orderVersion: version,
    // 모든 좌표의 기준. 화면 확대 값은 저장하지 않는다
    canvas: z.object({
      width: z.number().positive(),
      height: z.number().positive(),
      unit: z.literal('px'),
    }),
    slideIds: z.array(z.string()),
    slides: z.array(slideSchema),
  })
  .superRefine((doc, context) => {
    // 스키마로 표현하지 못해 서버가 따로 검사하는 조건을 같이 확인한다
    if (!sameOrder(doc.slideIds, doc.slides)) {
      context.addIssue({ code: 'custom', message: 'slideIds와 slides의 순서가 다릅니다' })
    }
    for (const slide of doc.slides) {
      const consistent =
        slide.presentationId === doc.id &&
        slide.generation === doc.generation &&
        sameOrder(slide.elementIds, slide.elements) &&
        slide.elements.every((element) => element.slideId === slide.id)
      if (!consistent) {
        context.addIssue({ code: 'custom', message: `슬라이드 불일치 ${slide.id}` })
      }
    }
  })
export type Presentation = z.infer<typeof presentationSchema>

// 보낸 항목만 바꾸고 각 항목은 통째로 교체된다
export const elementPatchSchema = z.object({
  geometry: geometrySchema.optional(),
  content: z.record(z.string(), z.unknown()).optional(),
  style: z.record(z.string(), z.unknown()).optional(),
  sourceRefs: z.array(sourceRefSchema).optional(),
})
export type ElementPatch = z.infer<typeof elementPatchSchema>

// 요소 수정 요청. Idempotency-Key 헤더와 함께 보낸다
export const elementSaveRequestSchema = z
  .object({
    generation: version,
    // 마지막으로 서버가 확인해 준 요소 버전
    baseVersion: version,
    editGroupId: z.string(),
    clientMutationId: z.string().min(1).max(64),
    finalizeGroup: z.boolean().optional(),
    patch: elementPatchSchema.optional(),
  })
  .refine((request) => request.patch !== undefined || request.finalizeGroup === true, {
    message: 'patch가 없으면 finalizeGroup이 true여야 합니다',
  })
export type ElementSaveRequest = z.infer<typeof elementSaveRequestSchema>

// 요소 변경 응답과 이벤트 payload가 함께 쓰는 항목
export const elementChangeSchema = z.object({
  resource: elementSchema,
  elementVersion: version.optional(),
  slideVersion: version.optional(),
  presentationVersion: version.optional(),
  orderVersion: version.optional(),
  generation: version.optional(),
  changeId: z.string().optional(),
})
export type ElementChange = z.infer<typeof elementChangeSchema>

// 요소 수정 성공 응답
export const elementSaveResultSchema = elementChangeSchema.extend({
  clientMutationId: z.string(),
  eventId: z.string(),
})
export type ElementSaveResult = z.infer<typeof elementSaveResultSchema>

// 요소 삭제 응답과 삭제 이벤트 payload
export const elementDeletedSchema = z.object({
  tombstone: z.object({ resourceType: z.literal('element'), id: z.string(), version, deletedAt: z.string() }),
  elementVersion: version.optional(),
  slideVersion: version.optional(),
  presentationVersion: version.optional(),
})

// 슬라이드 추가, 복제, 삭제, 순서 변경의 응답과 이벤트 payload. 바뀐 뒤의 전체 순서를 싣는다
// 슬라이드 수정 응답과 slide.updated 알림 payload. 지운 배경은 null이다
export const slideUpdatedSchema = z.object({
  background: backgroundSchema.nullable(),
  slideVersion: version,
  presentationVersion: version.optional(),
  generation: version.optional(),
})

export const slideListChangeSchema = z.object({
  resource: slideSchema.optional(),
  tombstone: z.object({ resourceType: z.literal('slide'), id: z.string(), version, deletedAt: z.string() }).optional(),
  slideIds: z.array(z.string()),
  slideVersion: version.optional(),
  presentationVersion: version.optional(),
  orderVersion: version.optional(),
  generation: version.optional(),
})
export type SlideListChange = z.infer<typeof slideListChangeSchema>

// 편집 화면 동기화 스냅샷. 문서와 각 버전, 이벤트 커서를 같은 시점에서 읽은 묶음이다
export const editorSnapshotSchema = z.object({
  scope: z.literal('editor'),
  projectId: z.string(),
  eventCursor: z.string(),
  // 아직 생성 전이면 null
  presentation: presentationSchema.nullable(),
  members: z.array(
    z.object({
      userId: z.string(),
      displayName: z.string(),
      isOwner: z.boolean(),
      membershipVersion: version,
    }),
  ),
  designSettings: z.looseObject({
    version,
    mode: z.enum(['unset', 'template', 'custom']),
  }),
  activeJobs: z.array(
    z.looseObject({
      id: z.string(),
      type: z.string(),
      status: z.enum(['queued', 'running', 'succeeded', 'failed', 'canceled']),
    }),
  ),
  // 문서가 참조하는 자료의 요약
  materials: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      kind: z.enum(['file', 'link', 'memo']),
      version,
      deleted: z.boolean(),
    }),
  ),
})
export type EditorSnapshot = z.infer<typeof editorSnapshotSchema>

// 이벤트 구독의 presence.updated. 나를 뺀 팀원의 현재 커서 전체 목록이다
export const presenceUpdatedSchema = z.object({
  projectId: z.string(),
  cursors: z.array(z.object({ userId: z.string(), slideId: z.string(), x: z.number(), y: z.number() })),
})
export type PresenceCursor = z.infer<typeof presenceUpdatedSchema>['cursors'][number]
