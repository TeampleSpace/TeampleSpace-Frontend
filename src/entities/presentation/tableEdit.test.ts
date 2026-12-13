import { expect, test } from 'vitest'
import { TABLE_LIMITS, contentBytes, defaultTableContent, tableContentSchema, type TableContent } from './table.ts'
import {
  addColumn, addRow, removeColumn, removeRow, setCellFormat, setCellText, setColumnWidth, setHeaderRow, setRowHeight,
} from './tableEdit.ts'
import type { Edit } from './chartEdit.ts'

const grid = (rows: number, columns: number): TableContent => ({ cells: Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (__, c) => ({ text: `${r}${c}` }))) })
const result = (edit: Edit<TableContent>) => ('value' in edit ? edit.value : edit.reason)
const table = (edit: Edit<TableContent>) => result(edit) as TableContent
const texts = (content: TableContent) => content.cells.map((line) => line.map((cell) => cell.text))

test('셀 글을 바꾸고 500자를 넘으면 바꾸지 않는다', () => {
  const next = table(setCellText(grid(2, 2), 1, 0, '새 글\n둘째 줄'))
  expect(texts(next)).toEqual([['00', '01'], ['새 글\n둘째 줄', '11']])
  expect(result(setCellText(grid(2, 2), 0, 0, 'a'.repeat(500)))).toBeTruthy()
  expect(result(setCellText(grid(2, 2), 0, 0, 'a'.repeat(501)))).toBe('셀에는 500자까지 쓸 수 있어요')
  expect(result(setCellText(grid(1, 1), 0, 0, '\u{1F600}'.repeat(500)))).toMatchObject({ cells: expect.anything() })
})

test('행을 원하는 자리에 넣고 지우며 높이 비율을 함께 맞춘다', () => {
  const content = { ...grid(2, 2), rowHeights: [1, 3] }
  const added = table(addRow(content, 1))
  expect(texts(added)).toEqual([['00', '01'], ['', ''], ['10', '11']])
  expect(added.rowHeights).toEqual([1, 2, 3])
  expect(texts(table(addRow(content)))[2]).toEqual(['', ''])
  expect(table(addRow(grid(2, 2))).rowHeights).toBeUndefined()
  const removed = table(removeRow(added, 1))
  expect(texts(removed)).toEqual([['00', '01'], ['10', '11']])
  expect(removed.rowHeights).toEqual([1, 3])
  expect(result(removeRow(grid(1, 2), 0))).toBe('행은 하나 이상 있어야 해요')
  expect(result(addRow(grid(20, 1)))).toBe('행은 20개까지 넣을 수 있어요')
  expect(texts(table(addRow(content, 99)))[2]).toEqual(['', ''])
})

test('열을 원하는 자리에 넣고 지우며 너비 비율을 함께 맞춘다', () => {
  const content = { ...grid(2, 2), columnWidths: [2, 4] }
  const added = table(addColumn(content, 0))
  expect(texts(added)).toEqual([['', '00', '01'], ['', '10', '11']])
  expect(added.columnWidths).toEqual([3, 2, 4])
  const removed = table(removeColumn(added, 0))
  expect(texts(removed)).toEqual([['00', '01'], ['10', '11']])
  expect(removed.columnWidths).toEqual([2, 4])
  expect(result(removeColumn(grid(2, 1), 0))).toBe('열은 하나 이상 있어야 해요')
  expect(result(addColumn(grid(1, 10)))).toBe('열은 10개까지 넣을 수 있어요')
})

test('행과 열을 넣고 지운 결과는 늘 계약 형식을 통과한다', () => {
  let content: TableContent = { ...grid(2, 2), rowHeights: [1, 2], columnWidths: [1, 1], headerRow: true }
  const steps = [(c: TableContent) => addRow(c, 0), (c: TableContent) => addColumn(c, 1), (c: TableContent) => removeRow(c, 2), (c: TableContent) => removeColumn(c, 0)]
  for (const step of steps) {
    content = table(step(content))
    expect(tableContentSchema.safeParse(content).success).toBe(true)
  }
})

test('셀 서식을 바꾸고 undefined로 지워 표 전체 서식을 따르게 한다', () => {
  const base = grid(2, 2)
  const styled = table(setCellFormat(base, 0, 1, { fill: '#112233', color: '#445566', bold: true, align: 'right' }))
  expect(styled.cells[0][1]).toEqual({ text: '01', fill: '#112233', color: '#445566', bold: true, align: 'right' })
  expect(styled.cells[0][0]).toEqual({ text: '00' })
  const cleared = table(setCellFormat(styled, 0, 1, { fill: undefined, bold: undefined }))
  expect(cleared.cells[0][1]).toEqual({ text: '01', color: '#445566', align: 'right' })
  // null은 칠하지 않는 값으로 남긴다
  expect(table(setCellFormat(base, 1, 1, { fill: null })).cells[1][1]).toEqual({ text: '11', fill: null })
  expect(result(setCellFormat(base, 0, 0, { fill: 'red' }))).toBe('색은 #RRGGBB 형식이어야 해요')
  expect(result(setCellFormat(base, 0, 0, { color: '#12' }))).toBe('색은 #RRGGBB 형식이어야 해요')
  expect(tableContentSchema.safeParse(styled).success).toBe(true)
})

test('머리 행을 켜고 끈다', () => {
  expect(table(setHeaderRow(grid(2, 2), true)).headerRow).toBe(true)
  expect(table(setHeaderRow(defaultTableContent, false)).headerRow).toBe(false)
})

test('열 너비와 행 높이 비율은 없으면 균등에서 시작하고 0 이하는 막는다', () => {
  expect(table(setColumnWidth(grid(2, 3), 1, 2.5)).columnWidths).toEqual([1, 2.5, 1])
  expect(table(setRowHeight({ ...grid(2, 3), rowHeights: [1, 1] }, 0, 3)).rowHeights).toEqual([3, 1])
  expect(result(setColumnWidth(grid(2, 3), 1, 0))).toBe('비율은 0보다 큰 수여야 해요')
  expect(result(setRowHeight(grid(2, 3), 1, -1))).toBe('비율은 0보다 큰 수여야 해요')
  expect(result(setRowHeight(grid(2, 3), 1, NaN))).toBe('비율은 0보다 큰 수여야 해요')
})

test('내용이 64KB를 넘게 키우는 변경은 막고 줄이는 변경은 받는다', () => {
  const full: TableContent = { cells: Array.from({ length: 20 }, () => Array.from({ length: 10 }, () => ({ text: '가'.repeat(100) }))) }
  expect(contentBytes(full)).toBeLessThan(TABLE_LIMITS.contentBytes)
  const grown = table(setCellText(full, 0, 0, '가'.repeat(500)))
  expect(contentBytes(grown)).toBeLessThan(TABLE_LIMITS.contentBytes)
  const big: TableContent = { cells: full.cells.map((line) => line.map(() => ({ text: '가'.repeat(150) }))) }
  expect(contentBytes(big)).toBeGreaterThan(TABLE_LIMITS.contentBytes)
  expect(result(setCellText(big, 0, 0, '가'.repeat(151)))).toBe('표 내용이 너무 커서 더 넣을 수 없어요')
  expect(result(setCellFormat(big, 0, 0, { fill: '#112233' }))).toBe('표 내용이 너무 커서 더 넣을 수 없어요')
  expect(contentBytes(table(setCellText(big, 0, 0, '가')))).toBeLessThan(contentBytes(big))
})
