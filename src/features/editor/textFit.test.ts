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

test('목록과 굵게 준 구간을 렌더러와 같은 구조로 재고 자간은 다음 글에 남기지 않는다', () => {
  const text = exampleSnapshot.presentation!.slides[0].elements.find((element): element is TextElement => element.type === 'text')!
  fittedHeight({ ...text, content: { text: '가나\n다', ranges: [{ start: 0, end: 1, bold: true }] }, style: { ...text.style, fontWeight: 400, list: 'bullet', letterSpacing: 0.1 } })
  const probe = document.body.querySelector<HTMLElement>('[aria-hidden="true"]')!
  expect([...probe.children].map((line) => line.textContent)).toEqual(['\u2022가나', '\u2022다'])
  expect((probe.children[0] as HTMLElement).style.paddingLeft).toBe('1.5em')
  // 표식 칸은 들여쓰기 너비로 첫 줄 앞에 당겨 두어 가운데 정렬에서도 글과 함께 움직인다
  expect(probe.querySelector<HTMLElement>('span')?.style).toMatchObject({ width: '1.5em', marginLeft: '-1.5em' })
  expect(probe.querySelector<HTMLElement>('span[style*="font-weight"]')?.style.fontWeight).toBe('700')
  expect(probe.style.letterSpacing).toBe('0.1em')
  fittedHeight(text)
  expect(probe.style.letterSpacing).toBe('')
})
