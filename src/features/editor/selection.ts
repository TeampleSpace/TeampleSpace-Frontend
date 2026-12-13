// 여러 요소를 고르고 함께 다룰 때 쓰는 계산. 좌표는 모두 문서 단위다
import type { Element, Presentation, Slide } from '../../entities/presentation/schema.ts'
import type { InsertElement } from './session.ts'

type Point = { x: number; y: number }
export type Box = Point & { width: number; height: number }

// 회전한 요소가 화면에서 차지하는 상자. 회전은 가운데를 기준으로 한다
export function bounds({ x, y, width, height, rotation }: Element['geometry']): Box {
  const radians = (rotation * Math.PI) / 180
  const cos = Math.abs(Math.cos(radians))
  const sin = Math.abs(Math.sin(radians))
  const w = width * cos + height * sin
  const h = width * sin + height * cos
  return { x: x + (width - w) / 2, y: y + (height - h) / 2, width: w, height: h }
}

// 끌기 시작점과 지금 점으로 만든 상자
export function boxFrom(start: Point, end: Point): Box {
  return { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) }
}

// 여러 상자를 감싸는 상자
export function union(boxes: Box[]): Box {
  const left = Math.min(...boxes.map((box) => box.x))
  const top = Math.min(...boxes.map((box) => box.y))
  const right = Math.max(...boxes.map((box) => box.x + box.width))
  const bottom = Math.max(...boxes.map((box) => box.y + box.height))
  return { x: left, y: top, width: right - left, height: bottom - top }
}

// outer가 inner를 통째로 품는지
export function contains(outer: Box, inner: Box) {
  return outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.width >= inner.x + inner.width && outer.y + outer.height >= inner.y + inner.height
}

// 슬라이드 전체를 덮는 배경 요소. 여기서 끌면 옮기지 않고 선택 상자를 그린다
export function coversCanvas(element: Element, canvas: { width: number; height: number }) {
  return contains(bounds(element.geometry), { x: 0, y: 0, ...canvas })
}

// 잠근 요소. 화면에서 누르거나 끌어 고르지 않고 옮기지도 않는다. 우클릭과 키보드로는 골라 풀 수 있다
export const isPinned = (element?: Element) => Boolean(element && element.type !== 'unknown' && element.style.locked)

// 요소가 든 묶음. 같은 슬라이드에서 groupId가 같은 요소가 한 묶음이다
// ponytail: 지우고 하나만 남은 묶음은 묶음 없음과 똑같이 동작해 값을 따로 지우지 않는다. 되돌리면 묶음도 돌아온다
export const groupOf = (element?: { style?: Record<string, unknown> }) =>
  typeof element?.style?.groupId === 'string' ? element.style.groupId : undefined

// 묶음에 든 요소를 하나라도 고르면 같은 묶음의 나머지도 고른다
export function withGroups(ids: string[], elements: Element[]): string[] {
  const groups = new Set(elements.filter((element) => ids.includes(element.id)).flatMap((element) => groupOf(element) ?? []))
  if (groups.size === 0) return ids
  const rest = elements.filter((element) => !element.deletedAt && !ids.includes(element.id) && groups.has(groupOf(element) ?? ''))
  return [...ids, ...rest.map((element) => element.id)]
}

// Shift로 넣고 뺄 때는 묶음째 넣고 뺀다
export function toggleGroup(ids: string[], id: string, elements: Element[]): string[] {
  const members = withGroups([id], elements)
  return ids.includes(id) ? ids.filter((other) => !members.includes(other)) : [...ids, ...members.filter((other) => !ids.includes(other))]
}

// 끌어 만든 상자에 조금이라도 닿는 요소. 상자를 통째로 품은 요소는 그 안에서 끌기 시작한 바탕으로 보고 고르지 않는다
export function touching(area: Box, elements: Element[]): string[] {
  return elements
    .filter((element) => {
      if (isPinned(element)) return false
      const box = bounds(element.geometry)
      const meets = box.x <= area.x + area.width && area.x <= box.x + box.width && box.y <= area.y + area.height && area.y <= box.y + box.height
      return meets && !contains(box, area)
    })
    .map((element) => element.id)
}

// 붙여넣거나 복제한 요소들을 같은 거리만큼 함께 옮겨 기존 요소와 같은 자리에 겹치지 않게 하고 맨 위에 놓는다
export function placeGroup<T extends InsertElement>(sources: T[], slide: Slide, canvas?: Presentation['canvas']): T[] {
  const others = slide.elements.filter((element) => !element.deletedAt)
  const area = union(sources.map((source) => source.geometry))
  const taken = (offset: number) => sources.some(({ geometry }) =>
    others.some((element) => element.geometry.x === geometry.x + offset && element.geometry.y === geometry.y + offset))
  let offset = 0
  while (taken(offset)) {
    if (canvas && (area.x + offset + area.width + 20 > canvas.width || area.y + offset + area.height + 20 > canvas.height)) break
    offset += 20
  }
  const top = Math.max(0, ...others.map((element) => element.geometry.z))
  // 원래 쌓인 순서를 지켜 맨 위에 차례로 올린다
  const order = [...sources].sort((a, b) => a.geometry.z - b.geometry.z)
  // 복제하거나 붙여넣은 묶음은 원래 묶음과 떨어진 새 묶음이 된다
  const fresh = new Map<string, string>()
  const regrouped = (source: T) => {
    const group = groupOf(source)
    if (!group) return source.style
    if (!fresh.has(group)) fresh.set(group, crypto.randomUUID())
    return { ...source.style, groupId: fresh.get(group) }
  }
  return sources.map((source) => ({
    ...source,
    style: regrouped(source),
    geometry: { ...source.geometry, x: source.geometry.x + offset, y: source.geometry.y + offset, z: top + 1 + order.indexOf(source) },
  }))
}
