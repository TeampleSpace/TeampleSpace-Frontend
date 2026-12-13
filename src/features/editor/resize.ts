// 손잡이로 크기와 각도를 바꿀 때의 계산. 좌표는 모두 문서 단위다
import type { Geometry } from '../../entities/presentation/schema.ts'
import { bounds, union } from './selection.ts'

// 손잡이 자리. x와 y가 -1이면 왼쪽과 위, 1이면 오른쪽과 아래, 0이면 그 축의 가운데다
export type Handle = { x: -1 | 0 | 1; y: -1 | 0 | 1 }

export const handles: (Handle & { name: string; label: string })[] = [
  { name: 'nw', x: -1, y: -1, label: '왼쪽 위' },
  { name: 'n', x: 0, y: -1, label: '위쪽' },
  { name: 'ne', x: 1, y: -1, label: '오른쪽 위' },
  { name: 'e', x: 1, y: 0, label: '오른쪽' },
  { name: 'se', x: 1, y: 1, label: '오른쪽 아래' },
  { name: 's', x: 0, y: 1, label: '아래쪽' },
  { name: 'sw', x: -1, y: 1, label: '왼쪽 아래' },
  { name: 'w', x: -1, y: 0, label: '왼쪽' },
]

// 이보다 작게 줄이지 않는다. 손잡이를 반대쪽 너머로 끌어도 뒤집히지 않는다
export const minSize = 8

const rad = (degrees: number) => (degrees * Math.PI) / 180

// 끈 쪽의 새 너비와 높이. 비율을 지키면 1에서 더 멀어진 축의 배율에 맞춘다. 한 축만 줄여도 따라 줄어든다
function sized(width: number, height: number, handle: Handle, dx: number, dy: number, keepRatio: boolean) {
  let w = handle.x ? Math.max(minSize, width + handle.x * dx) : width
  let h = handle.y ? Math.max(minSize, height + handle.y * dy) : height
  if (keepRatio) {
    const rx = w / width
    const ry = h / height
    const ratio = handle.x && handle.y ? (Math.abs(rx - 1) >= Math.abs(ry - 1) ? rx : ry) : handle.x ? rx : ry
    const floor = Math.max(minSize / width, minSize / height)
    w = width * Math.max(ratio, floor)
    h = height * Math.max(ratio, floor)
  }
  return { w, h }
}

// 한 요소를 손잡이로 끌었을 때의 좌표. 반대쪽 손잡이 자리는 회전한 요소에서도 그대로다
export function resizeOne(geometry: Geometry, handle: Handle, delta: { x: number; y: number }, keepRatio: boolean): Geometry {
  const { x, y, width, height, rotation } = geometry
  const cos = Math.cos(rad(rotation))
  const sin = Math.sin(rad(rotation))
  // 끈 거리를 요소 방향의 거리로 돌린다
  const local = { x: delta.x * cos + delta.y * sin, y: -delta.x * sin + delta.y * cos }
  const size = sized(width, height, handle, local.x, local.y, keepRatio)
  const w = Math.round(size.w)
  const h = Math.round(size.h)
  // 가운데에서 본 반대쪽 손잡이 자리가 바뀐 만큼 가운데를 옮긴다
  const ax = (-handle.x * (width - w)) / 2
  const ay = (-handle.y * (height - h)) / 2
  const cx = x + width / 2 + ax * cos - ay * sin
  const cy = y + height / 2 + ax * sin + ay * cos
  return { ...geometry, x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), width: w, height: h }
}

// 여러 요소를 감싸는 상자의 손잡이로 끌었을 때 요소마다의 좌표. 반대쪽 변을 기준으로 함께 늘리고 줄인다
// 비스듬히 돈 요소는 가로와 세로 배율이 다르면 모양을 그대로 옮길 수 없어 이때는 늘 비율을 지킨다
export function resizeGroup(geometries: Geometry[], handle: Handle, delta: { x: number; y: number }, keepRatio: boolean): Geometry[] {
  const area = union(geometries.map(bounds))
  const slanted = geometries.some((geometry) => geometry.rotation % 90 !== 0)
  const { w, h } = sized(area.width, area.height, handle, delta.x, delta.y, keepRatio || slanted)
  const sx = w / area.width
  const sy = h / area.height
  const anchor = {
    x: handle.x < 0 ? area.x + area.width : handle.x > 0 ? area.x : area.x + area.width / 2,
    y: handle.y < 0 ? area.y + area.height : handle.y > 0 ? area.y : area.y + area.height / 2,
  }
  return geometries.map((geometry) => {
    const cos = Math.cos(rad(geometry.rotation))
    const sin = Math.sin(rad(geometry.rotation))
    // 회전한 요소는 자기 방향의 두 변이 늘어나는 비율로 너비와 높이를 바꾼다
    const gw = Math.round(Math.max(minSize, geometry.width * Math.hypot(sx * cos, sy * sin)))
    const gh = Math.round(Math.max(minSize, geometry.height * Math.hypot(sx * sin, sy * cos)))
    const cx = anchor.x + (geometry.x + geometry.width / 2 - anchor.x) * sx
    const cy = anchor.y + (geometry.y + geometry.height / 2 - anchor.y) * sy
    return { ...geometry, x: Math.round(cx - gw / 2), y: Math.round(cy - gh / 2), width: gw, height: gh }
  })
}

// 0 이상 360 미만의 정수 각도
export function normalAngle(degrees: number) {
  return ((Math.round(degrees) % 360) + 360) % 360
}

// 가운데에서 본 포인터 방향이 바뀐 만큼 돌린다. Shift를 누르면 15도 단위로 맞춘다
export function rotated(initial: number, center: { x: number; y: number }, start: { x: number; y: number }, now: { x: number; y: number }, step: boolean) {
  const angle = (point: { x: number; y: number }) => (Math.atan2(point.y - center.y, point.x - center.x) * 180) / Math.PI
  const value = initial + angle(now) - angle(start)
  return normalAngle(step ? Math.round(value / 15) * 15 : value)
}

// 손잡이로 바꾼 만큼만 놓는 순간의 최신 좌표에 더한다. 끄는 도중 팀원이 바꾼 값을 덮지 않는다
// base는 끌기 시작 때, next는 손잡이로 계산한 좌표다. 끌어 옮기기와 같은 방식이다
export function rebased(current: Geometry, base: Geometry, next: Geometry): Geometry {
  const shift = (key: 'x' | 'y' | 'width' | 'height') =>
    current[key] === base[key] ? next[key] : Math.round((current[key] + next[key] - base[key]) * 100) / 100
  return {
    ...current,
    x: shift('x'),
    y: shift('y'),
    width: Math.max(minSize, shift('width')),
    height: Math.max(minSize, shift('height')),
    rotation: normalAngle(current.rotation + next.rotation - base.rotation),
  }
}
