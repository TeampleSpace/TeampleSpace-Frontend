// 고른 요소의 정렬, 간격 배분, 앞뒤 순서 계산. 좌표는 문서 단위이고 바꿀 요소만 돌려준다
import type { Element, Geometry } from '../../entities/presentation/schema.ts'
import { bounds, union } from './selection.ts'

export type Side = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'
export type Order = 'front' | 'forward' | 'backward' | 'back'
export type Change = { id: string; patch: { geometry: Geometry } }

const changed = (element: Element, geometry: Geometry): Change[] =>
  geometry.x === element.geometry.x && geometry.y === element.geometry.y && geometry.z === element.geometry.z
    ? []
    : [{ id: element.id, patch: { geometry } }]

const shifted = (element: Element, dx: number, dy: number) =>
  changed(element, { ...element.geometry, x: element.geometry.x + Math.round(dx), y: element.geometry.y + Math.round(dy) })

// 하나면 슬라이드에, 여럿이면 고른 범위에 맞춘다. 회전한 요소는 화면에 보이는 바깥 상자로 잰다
export function align(elements: Element[], side: Side, canvas: { width: number; height: number }): Change[] {
  if (elements.length === 0) return []
  const area = elements.length === 1 ? { x: 0, y: 0, width: canvas.width, height: canvas.height } : union(elements.map((element) => bounds(element.geometry)))
  return elements.flatMap((element) => {
    const box = bounds(element.geometry)
    const dx = side === 'left' ? area.x - box.x
      : side === 'center' ? area.x + (area.width - box.width) / 2 - box.x
        : side === 'right' ? area.x + area.width - box.width - box.x : 0
    const dy = side === 'top' ? area.y - box.y
      : side === 'middle' ? area.y + (area.height - box.height) / 2 - box.y
        : side === 'bottom' ? area.y + area.height - box.height - box.y : 0
    return shifted(element, dx, dy)
  })
}

// 셋 이상을 고른 범위 안에서 앞에서부터 차례로 놓아 사이 간격을 같게 한다
export function distribute(elements: Element[], axis: 'x' | 'y'): Change[] {
  if (elements.length < 3) return []
  const size = axis === 'x' ? 'width' : 'height'
  const items = elements.map((element) => ({ element, box: bounds(element.geometry) })).sort((a, b) => a.box[axis] - b.box[axis])
  const area = union(items.map(({ box }) => box))
  const gap = (area[size] - items.reduce((sum, { box }) => sum + box[size], 0)) / (items.length - 1)
  let at = area[axis]
  return items.flatMap(({ element, box }) => {
    const shift = at - box[axis]
    at += box[size] + gap
    return axis === 'x' ? shifted(element, shift, 0) : shifted(element, 0, shift)
  })
}

// 고른 요소를 서로의 순서를 지켜 옮긴다. 고른 요소의 z만 바꿀 자리가 없으면 0부터 다시 매긴다
export function restack(elements: Element[], ids: string[], move: Order): Change[] {
  // 그리는 순서와 같다. z가 같으면 원래 순서를 따른다
  const order = elements.filter((element) => !element.deletedAt).sort((a, b) => a.geometry.z - b.geometry.z)
  const picked = (element: Element) => ids.includes(element.id)
  let next = [...order]
  if (move === 'front') next = [...order.filter((element) => !picked(element)), ...order.filter(picked)]
  if (move === 'back') next = [...order.filter(picked), ...order.filter((element) => !picked(element))]
  // 한 단계는 바로 옆의 고르지 않은 요소와 자리를 바꾼다. 가는 쪽 끝부터 보아 붙어 있는 요소는 함께 넘어간다
  if (move === 'forward') for (let i = next.length - 2; i >= 0; i -= 1) swap(next, i, i + 1, picked)
  if (move === 'backward') for (let i = 1; i < next.length; i += 1) swap(next, i, i - 1, picked)
  if (next.every((element, index) => element === order[index])) return []
  const z = fill(next, picked) ?? next.map((_, index) => index)
  return next.flatMap((element, index) => changed(element, { ...element.geometry, z: z[index] }))
}

function swap(list: Element[], from: number, to: number, picked: (element: Element) => boolean) {
  if (picked(list[from]) && !picked(list[to])) [list[from], list[to]] = [list[to], list[from]]
}

// 고르지 않은 요소의 z는 두고 고른 요소만 앞뒤 요소 사이의 빈 값에 넣는다. 계약상 음수도 된다. 빈 값이 모자라면 undefined
function fill(next: Element[], picked: (element: Element) => boolean): number[] | undefined {
  const z = next.map((element) => element.geometry.z)
  for (let start = 0; start < next.length; start += 1) {
    if (!picked(next[start])) continue
    let end = start
    while (end + 1 < next.length && picked(next[end + 1])) end += 1
    const count = end - start + 1
    const low = start > 0 ? z[start - 1] : undefined
    const high = end + 1 < next.length ? z[end + 1] : undefined
    const run = z.slice(start, end + 1)
    const fits = run.every((value, index) => (low === undefined || value > low) && (high === undefined || value < high) && (index === 0 || value > run[index - 1]))
    if (!fits) {
      const first = low !== undefined ? low + 1 : high! - count
      if (high !== undefined && first + count > high) return undefined
      for (let index = 0; index < count; index += 1) z[start + index] = first + index
    }
    start = end
  }
  return z
}
