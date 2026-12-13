import { expect, test } from 'vitest'
import type { TextElement } from './schema.ts'
import { exampleSnapshot } from '../../mocks/example.ts'
import { textBlocks, textStyle } from './textStyle.ts'

const text = exampleSnapshot.presentation!.slides[0].elements.find((element): element is TextElement => element.type === 'text')!

test('서식 구간과 목록을 줄마다 표식을 단 블록과 토막으로 나눈다', () => {
  const element = { ...text, content: { text: '가나\n다라\n', ranges: [{ start: 1, end: 4, bold: true, color: '#FF0000' }] }, style: { ...text.style, fontWeight: 400, list: 'number' as const } }
  const bold = { fontWeight: 700, color: '#FF0000' }
  expect(textBlocks(element)).toEqual([
    { marker: '1.', runs: [{ text: '가' }, { text: '나', style: bold }] },
    { marker: '2.', runs: [{ text: '다', style: bold }, { text: '라' }] },
    { marker: '3.', runs: [] },
  ])
  // 글상자가 이미 굵으면 구간 굵기는 그대로 두고, 목록이 아니면 블록 하나다
  expect(textBlocks({ ...element, style: { ...element.style, fontWeight: 800, list: 'none' } })).toEqual([
    { runs: [{ text: '가' }, { text: '나\n다', style: { color: '#FF0000' } }, { text: '라\n' }] },
  ])
})

test('글상자 전체 기울임, 밑줄, 취소선, 자간을 화면 스타일로 바꾼다', () => {
  expect(textStyle({ ...text, style: { ...text.style, italic: true, underline: true, strike: true, letterSpacing: 0.1 } })).toMatchObject({
    fontStyle: 'italic', textDecorationLine: 'underline line-through', letterSpacing: '0.1em',
  })
  expect(textStyle(text)).toMatchObject({ fontStyle: undefined, textDecorationLine: undefined, letterSpacing: undefined })
})
