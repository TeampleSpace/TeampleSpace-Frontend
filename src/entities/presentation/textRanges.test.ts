import { expect, test } from 'vitest'
import { withText } from './schema.ts'
import { covers, maxRanges, restyle, segments, shifted, tidyRanges, toggled } from './textRanges.ts'

test('구간을 시작 순으로 놓고 겹침을 줄이고 서식 없는 구간을 빼고 맞닿은 같은 서식을 합친다', () => {
  expect(tidyRanges([
    { start: 6, end: 9, bold: true },
    { start: 0, end: 3, bold: true },
    { start: 3, end: 6, bold: true },
    { start: 8, end: 12, italic: true },
    { start: 12, end: 14, bold: false },
    { start: 14, end: 20, color: '#FF0000' },
  ], 16)).toEqual([
    { start: 0, end: 9, bold: true },
    { start: 9, end: 12, italic: true },
    { start: 14, end: 16, color: '#FF0000' },
  ])
})

test('고른 자리만 켜고 끄며 이미 있던 서식은 남긴다', () => {
  const content = { text: '가나다라마바', ranges: [{ start: 0, end: 4, italic: true }] }
  const bold = toggled(content, 2, 6, 'bold')!
  expect(bold).toEqual([
    { start: 0, end: 2, italic: true },
    { start: 2, end: 4, italic: true, bold: true },
    { start: 4, end: 6, bold: true },
  ])
  expect(covers({ ...content, ranges: bold }, 2, 6, 'bold')).toBe(true)
  expect(covers({ ...content, ranges: bold }, 1, 6, 'bold')).toBe(false)
  // 모두 켜진 자리를 다시 누르면 끄고 남은 같은 서식은 합친다
  expect(toggled({ ...content, ranges: bold }, 2, 6, 'bold')).toEqual([{ start: 0, end: 4, italic: true }])
  expect(restyle(content, 1, 3, { color: '#112233' })).toEqual([
    { start: 0, end: 1, italic: true },
    { start: 1, end: 3, italic: true, color: '#112233' },
    { start: 3, end: 4, italic: true },
  ])
})

test('구간이 상한을 넘게 되면 바꾸지 않는다', () => {
  const text = 'a'.repeat(maxRanges * 2 + 2)
  const ranges = Array.from({ length: maxRanges }, (_, index) => ({ start: index * 2, end: index * 2 + 1, bold: true }))
  expect(restyle({ text, ranges }, maxRanges * 2 + 1, maxRanges * 2 + 2, { italic: true })).toBeUndefined()
})

test('글을 지워 맞닿은 같은 서식은 합치고 토막은 서식 순서대로 나눈다', () => {
  const content = { text: 'ab cd', ranges: [{ start: 0, end: 2, bold: true }, { start: 3, end: 5, bold: true }] }
  const next = withText(content, 'abcd')
  expect(next.ranges).toEqual([{ start: 0, end: 4, bold: true }])
  expect(segments({ text: 'xabcy', ranges: [{ start: 1, end: 4, bold: true }] }).map((part) => part.text)).toEqual(['x', 'abc', 'y'])
})

test('팀원이 커서 앞에 글을 넣으면 커서를 그만큼 뒤로 옮기고 뒤에 넣으면 그대로 둔다', () => {
  expect(shifted('abc', 'xxabc', 3)).toBe(5)
  expect(shifted('abc', 'abcxx', 3)).toBe(3)
  expect(shifted('abcdef', 'abef', 5)).toBe(3)
})
