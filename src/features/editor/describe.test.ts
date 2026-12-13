import { expect, test } from 'vitest'
import type { Element } from '../../entities/presentation/schema.ts'
import { exampleSnapshot } from '../../mocks/example.ts'
import { summarize } from './describe.ts'

const elements = exampleSnapshot.presentation!.slides[0].elements
const shape = elements.find((element) => element.type === 'shape')!
const text = elements.find((element) => element.type === 'text')!
const changed = (element: Element, geometry: Partial<Element['geometry']>) => ({ ...element, geometry: { ...element.geometry, ...geometry } }) as Element

test('충돌 안내 요약은 서로 다른 위치와 크기와 각도를 덧붙인다', () => {
  const { x, y, width, height } = shape.geometry
  // 크기나 각도만 달라도 차이가 보인다
  expect(summarize(changed(shape, { width: width + 10, rotation: 30 }), shape))
    .toBe(`도형 사각형 (위치 X ${x}, Y ${y}, 너비 ${width + 10}, 높이 ${height}, 각도 30도)`)
  // 글은 내용이 보이니 같은 위치와 크기는 붙이지 않는다
  expect(summarize(text, text)).toBe(text.content.text)
  expect(summarize(changed(text, { x: 5 }), text)).toBe(`${text.content.text} (위치 X 5, Y ${text.geometry.y})`)
})
