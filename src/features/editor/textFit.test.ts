// @vitest-environment jsdom
import { expect, test } from 'vitest'
import type { TextElement } from '../../entities/presentation/schema.ts'
import { exampleSnapshot } from '../../mocks/example.ts'
import { fittedHeight } from './textFit.ts'

test('따옴표와 세미콜론이 든 글꼴 이름으로 재도 다른 속성이 생기지 않는다', () => {
  const text = exampleSnapshot.presentation!.slides[0].elements.find((element): element is TextElement => element.type === 'text')!
  const fontFamily = "x'; background-image: url(https://example.com/a.png); color: red; font-family: 'y"
  fittedHeight({ ...text, style: { ...text.style, fontFamily } })
  const probe = document.body.querySelector<HTMLElement>('[aria-hidden="true"]')!
  expect(probe.style.backgroundImage).toBe('')
  expect(probe.style.color).toBe('')
  expect(probe.style.width).toBe(`${text.geometry.width}px`)
  expect(probe.style.visibility).toBe('hidden')
})
