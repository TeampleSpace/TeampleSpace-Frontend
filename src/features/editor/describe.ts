import type { Element, Slide } from '../../entities/presentation/schema.ts'

// 목록과 안내에 쓰는 요소 이름
export function describeElement(element: Element): string {
  if (element.type === 'text') return `텍스트 ${element.content.text.slice(0, 14)}`
  if (element.type === 'image') return `이미지 ${element.content.alt}`
  if (element.type === 'unknown') return '표시하지 못하는 요소'
  return element.content.shape === 'ellipse' ? '도형 타원' : '도형 사각형'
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
