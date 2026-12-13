import type { Element, Slide, UnknownElement } from '../../entities/presentation/schema.ts'

const kindNames: Record<string, string> = { table: '표', chart: '차트', shape: '도형' }
const shapeNames: Record<string, string> = { line: '선', triangle: '삼각형', star: '별', polygon: '다각형', bubble: '말풍선' }

// 표시하지 못하는 요소의 원래 종류. 아는 이름은 한글로, 모르는 이름은 서버가 준 그대로 쓴다
export function kindName(element: UnknownElement): string {
  const kind = kindNames[element.kind] ?? element.kind
  const shape = element.kind === 'shape' && typeof element.content.shape === 'string' ? element.content.shape : undefined
  return shape ? `${kind} ${shapeNames[shape] ?? shape}` : kind
}

// 목록과 안내에 쓰는 요소 이름
export function describeElement(element: Element): string {
  if (element.type === 'text') return `텍스트 ${element.content.text.slice(0, 14)}`
  if (element.type === 'image') return `이미지 ${element.content.alt}`
  if (element.type === 'unknown') return `표시하지 못하는 요소 ${kindName(element)}`
  if (element.type === 'table') return `표 ${element.content.cells.length}행 ${element.content.cells[0].length}열`
  if (element.type === 'chart') return `차트 ${element.content.title ?? ''}`.trim()
  const names: Record<string, string> = { rect: '사각형', ellipse: '타원', ...shapeNames }
  return `도형 ${names[element.content.shape]}`
}

// 계약에 제목 표시가 없어 글자가 가장 큰 글상자의 첫 줄을 쓴다. 단계 번호나 따옴표처럼 숫자와 기호만 있는 글은 뺀다
export function slideName(slide: Slide, index: number): string {
  let title: { text: string; size: number } | undefined
  for (const element of slide.elements) {
    if (element.type !== 'text' || element.deletedAt) continue
    const text = element.content.text.trim().split('\n')[0]
    if (/[^\p{N}\p{P}\p{S}\s]/u.test(text) && (!title || element.style.fontSize > title.size)) {
      title = { text, size: element.style.fontSize }
    }
  }
  return title?.text ?? `슬라이드 ${index + 1}`
}

// 충돌 안내에 보여 줄 요소 내용. 위치와 크기와 각도는 서로 다를 때만 덧붙인다. 글이 아닌 요소는 위치를 늘 붙인다
export function summarize(element: Element | undefined, other: Element | undefined): string {
  if (!element) return '불러오는 중'
  const label = element.type === 'text' ? element.content.text : describeElement(element)
  const { x, y, width, height, rotation } = element.geometry
  const base = other?.geometry
  const details = [
    (element.type !== 'text' || (base && (base.x !== x || base.y !== y))) && `위치 X ${x}, Y ${y}`,
    base && (base.width !== width || base.height !== height) && `너비 ${width}, 높이 ${height}`,
    base && base.rotation !== rotation && `각도 ${rotation}도`,
  ].filter(Boolean)
  return details.length ? `${label} (${details.join(', ')})` : label
}
