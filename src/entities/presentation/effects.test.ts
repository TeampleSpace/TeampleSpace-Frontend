import { expect, test } from 'vitest'
import type { Element } from './schema.ts'
import { exampleSnapshot } from '../../mocks/example.ts'
import { effectStyle, shadowFilter } from './effects.ts'

const elements = exampleSnapshot.presentation!.slides.flatMap((slide) => slide.elements)
const of = <T extends Element['type']>(type: T) => elements.find((element) => element.type === type) as Extract<Element, { type: T }>
const shadow = { color: '#000000', blur: 8, offsetX: 4, offsetY: 0, opacity: 0.5 }

test('그림자는 회전과 뒤집기를 거꾸로 돌려 슬라이드 기준 방향을 지킨다', () => {
  expect(shadowFilter(shadow, 0)).toBe('drop-shadow(4px 0px 8px #00000080)')
  // 시계 방향 90도로 돌린 상자 안에서는 위쪽으로 두어야 돌린 뒤 오른쪽이 된다
  expect(shadowFilter(shadow, 90)).toBe('drop-shadow(0px -4px 8px #00000080)')
  // 좌우로 뒤집은 상자 안에서는 왼쪽으로 두어야 뒤집은 뒤 오른쪽이 된다
  expect(shadowFilter(shadow, 0, -1, 1)).toBe('drop-shadow(-4px 0px 8px #00000080)')
})

test('도형과 이미지는 뒤집은 뒤 돌리고 글상자의 글은 뒤집지 않는다', () => {
  const shape = of('shape')
  const flipped = { ...shape, geometry: { ...shape.geometry, rotation: 30 }, style: { ...shape.style, flipX: true, flipY: true, opacity: 0.4, shadow } }
  expect(effectStyle(flipped)).toMatchObject({ transform: 'rotate(30deg) scale(-1, -1)', opacity: 0.4 })
  expect(effectStyle(flipped).filter).toMatch(/^drop-shadow\(/)
  const image = of('image')
  expect(effectStyle({ ...image, geometry: { ...image.geometry, rotation: 0 }, style: { flipX: true } }).transform).toBe('scale(-1, 1)')
  const text = of('text')
  expect(effectStyle({ ...text, geometry: { ...text.geometry, rotation: 0 }, style: { ...text.style, flipX: true } }))
    .toEqual({ transform: undefined, opacity: undefined, filter: undefined })
})
