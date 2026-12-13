import { expect, test } from 'vitest'
import example from '../../../contracts/examples/element-table.json'
import invalid from '../../../contracts/examples/invalid/element-table-merged-cell.json'
import { defaultTableContent, defaultTableStyle, tableContentSchema, tableStyleSchema } from './table.ts'

const cells = (rows: number, columns: number, text = '') => Array.from({ length: rows }, () => Array.from({ length: columns }, () => ({ text })))
const bad = (content: unknown) => expect(tableContentSchema.safeParse(content).success).toBe(false)
const good = (content: unknown) => expect(tableContentSchema.safeParse(content).success).toBe(true)

test('계약 예제는 통과하고 병합 셀 예제는 막는다', () => {
  good(example.content)
  expect(tableStyleSchema.safeParse(example.style).success).toBe(true)
  bad(invalid.content)
  good(defaultTableContent)
  expect(tableStyleSchema.safeParse(defaultTableStyle).success).toBe(true)
})

test('행 20, 열 10 한도를 넘거나 모자라면 막고 모든 행의 셀 수가 같아야 한다', () => {
  good({ cells: cells(20, 10) })
  bad({ cells: cells(21, 1) })
  bad({ cells: cells(1, 11) })
  bad({ cells: [] })
  bad({ cells: [[]] })
  bad({ cells: [[{ text: 'a' }, { text: 'b' }], [{ text: 'c' }]] })
})

test('셀 글은 500자까지이고 이모지도 한 글자로 센다', () => {
  good({ cells: cells(1, 1, 'a'.repeat(500)) })
  bad({ cells: cells(1, 1, 'a'.repeat(501)) })
  good({ cells: cells(1, 1, '\u{1F600}'.repeat(500)) })
  bad({ cells: cells(1, 1, '\u{1F600}'.repeat(501)) })
  good({ cells: cells(1, 1, '줄\n바꿈') })
})

test('셀 서식은 색 형식과 정렬 값을 검사하고 fill은 null을 받는다', () => {
  const one = (cell: object) => ({ cells: [[{ text: 'a', ...cell }]] })
  good(one({ fill: null, color: '#E8611F', bold: false, align: 'center' }))
  bad(one({ fill: 'red' }))
  bad(one({ color: '#FFF' }))
  bad(one({ align: 'justify' }))
  bad(one({ rowSpan: 2 }))
})

test('열 너비와 행 높이는 있으면 열 수와 행 수만큼의 양수여야 한다', () => {
  good({ cells: cells(2, 3), columnWidths: [1, 2, 3], rowHeights: [1, 1] })
  bad({ cells: cells(2, 3), columnWidths: [1, 2] })
  bad({ cells: cells(2, 3), rowHeights: [1] })
  bad({ cells: cells(2, 3), columnWidths: [1, 0, 3] })
  bad({ cells: cells(2, 3), rowHeights: [1, -1] })
})

test('내용이 JSON으로 64KB를 넘으면 막는다', () => {
  // 한글은 UTF-8로 세 바이트라 바이트로 센다
  const big = (rows: number) => ({ cells: cells(rows, 10, '가'.repeat(500)).map((line) => line.slice(0, 10)) })
  good({ cells: cells(1, 10, '가'.repeat(500)) })
  bad(big(20))
})

test('표 스타일의 글자 크기, 테두리, 색을 검사한다', () => {
  const ok = (style: object) => tableStyleSchema.safeParse({ ...defaultTableStyle, ...style }).success
  expect(ok({ borderColor: null, borderWidth: 0 })).toBe(true)
  expect(ok({ borderWidth: -1 })).toBe(false)
  expect(ok({ fontSize: 401 })).toBe(false)
  expect(ok({ fontSize: 0 })).toBe(false)
  expect(ok({ color: 'black' })).toBe(false)
  expect(ok({ headerFill: '#ZZZZZZ' })).toBe(false)
  expect(ok({ verticalAlign: 'center' })).toBe(false)
  expect(ok({ lineHeight: 0 })).toBe(false)
  expect(ok({ fill: null })).toBe(true)
})
