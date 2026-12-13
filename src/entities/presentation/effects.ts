import type { CSSProperties } from 'react'
import type { Element, Shadow } from './schema.ts'

const round = (value: number) => Math.round(value * 100) / 100

// 상자를 돌리고 뒤집은 뒤에도 그림자가 슬라이드에서 offset만큼 떨어지도록 거꾸로 돌려 둔다
export function shadowFilter(shadow: Shadow, rotation: number, sx = 1, sy = 1): string {
  const radians = rotation * Math.PI / 180
  const x = sx * (shadow.offsetX * Math.cos(radians) + shadow.offsetY * Math.sin(radians))
  const y = sy * (shadow.offsetY * Math.cos(radians) - shadow.offsetX * Math.sin(radians))
  const alpha = Math.round(shadow.opacity * 255).toString(16).padStart(2, '0')
  return `drop-shadow(${round(x)}px ${round(y)}px ${shadow.blur}px ${shadow.color}${alpha})`
}

// 회전, 뒤집기, 투명도, 그림자를 요소 상자 스타일로 바꾼다
// 뒤집기는 도형과 이미지만 상자 안에서 거울처럼 그리고 글상자의 글은 뒤집지 않는다. 회전은 뒤집은 다음이다
// 그림자는 그린 모양을 따르고 요소 투명도가 그림자에도 곱해진다
export function effectStyle(element: Element): CSSProperties {
  const { rotation } = element.geometry
  if (element.type === 'unknown') return { transform: rotation ? `rotate(${rotation}deg)` : undefined }
  const { style } = element
  const flips = element.type !== 'text'
  const sx = flips && style.flipX ? -1 : 1
  const sy = flips && style.flipY ? -1 : 1
  const transform = [rotation ? `rotate(${rotation}deg)` : '', sx < 0 || sy < 0 ? `scale(${sx}, ${sy})` : ''].filter(Boolean).join(' ')
  return {
    transform: transform || undefined,
    opacity: style.opacity,
    filter: style.shadow && shadowFilter(style.shadow, rotation, sx, sy),
  }
}
