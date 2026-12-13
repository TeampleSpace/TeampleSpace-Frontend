// 이미지 자르기 계산. 틀 좌표는 요소 상자 왼쪽 위를 0으로 둔 요소 방향의 좌표다
import type { Geometry, ImageElement } from '../../entities/presentation/schema.ts'
import type { Handle } from './resize.ts'
import { minSize } from './resize.ts'

export type Rect = { x: number; y: number; width: number; height: number }
type Crop = NonNullable<ImageElement['content']['crop']>

const whole: Crop = { x: 0, y: 0, width: 1, height: 1 }
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max))
const ratio = (value: number) => Math.round(value * 1e6) / 1e6

// 지금 상자에서 본 원본 전체 자리
export function fullArea(geometry: Geometry, crop: Crop = whole): Rect {
  const width = geometry.width / crop.width
  const height = geometry.height / crop.height
  return { x: 0 - crop.x * width, y: 0 - crop.y * height, width, height }
}

// 틀을 옮긴다. 원본 밖으로 나가지 않는다
export function moveFrame(frame: Rect, full: Rect, dx: number, dy: number): Rect {
  return {
    ...frame,
    x: clamp(frame.x + dx, full.x, full.x + full.width - frame.width),
    y: clamp(frame.y + dy, full.y, full.y + full.height - frame.height),
  }
}

// 손잡이로 틀 크기를 바꾼다. 반대쪽 변은 그대로고 원본 밖으로 나가거나 최소 크기보다 작아지지 않는다
export function resizeFrame(frame: Rect, full: Rect, handle: Handle, dx: number, dy: number): Rect {
  let left = frame.x
  let top = frame.y
  let right = frame.x + frame.width
  let bottom = frame.y + frame.height
  if (handle.x < 0) left = clamp(left + dx, full.x, right - minSize)
  if (handle.x > 0) right = clamp(right + dx, left + minSize, full.x + full.width)
  if (handle.y < 0) top = clamp(top + dy, full.y, bottom - minSize)
  if (handle.y > 0) bottom = clamp(bottom + dy, top + minSize, full.y + full.height)
  return { x: left, y: top, width: right - left, height: bottom - top }
}

// 고른 틀로 새 상자와 자르기 값을 구한다. 그림은 화면에서 제자리에 남고 회전한 요소도 같은 방향으로 옮긴다
// 원본 전체를 고르면 자르기 값을 뺀다. 뒤집은 요소는 화면에서 틀이 거울로 보이니 상자 중심 이동도 거울로 옮긴다
export function cropResult(geometry: Geometry, crop: Crop | undefined, frame: Rect, flip: { x?: boolean; y?: boolean } = {}): { geometry: Geometry; crop?: Crop } {
  const full = fullArea(geometry, crop)
  const width = Math.max(1, Math.round(frame.width))
  const height = Math.max(1, Math.round(frame.height))
  const radians = (geometry.rotation * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const ox = (flip.x ? -1 : 1) * (frame.x + frame.width / 2 - geometry.width / 2)
  const oy = (flip.y ? -1 : 1) * (frame.y + frame.height / 2 - geometry.height / 2)
  const cx = geometry.x + geometry.width / 2 + ox * cos - oy * sin
  const cy = geometry.y + geometry.height / 2 + ox * sin + oy * cos
  const next = { ...geometry, x: Math.round(cx - width / 2), y: Math.round(cy - height / 2), width, height }
  const w = clamp(ratio(frame.width / full.width), 1e-6, 1)
  const h = clamp(ratio(frame.height / full.height), 1e-6, 1)
  const area = {
    x: clamp(ratio((frame.x - full.x) / full.width), 0, 1 - w),
    y: clamp(ratio((frame.y - full.y) / full.height), 0, 1 - h),
    width: w,
    height: h,
  }
  const all = area.x === 0 && area.y === 0 && area.width === 1 && area.height === 1
  return all ? { geometry: next } : { geometry: next, crop: area }
}
