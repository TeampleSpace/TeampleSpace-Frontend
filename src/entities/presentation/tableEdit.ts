import { TABLE_LIMITS, contentBytes, textProblem, type TableCell, type TableContent } from './table.ts'
import type { Edit } from './chartEdit.ts'

// 표 편집 동작. 한도를 넘거나 계약에 어긋나면 바꾸지 않고 이유를 돌려준다
const colorPattern = /^#[0-9A-Fa-f]{6}$/

// 내용이 64KB를 넘게 키우는 변경만 막고 이미 큰 표를 줄이는 변경은 받는다
function done(before: TableContent, next: TableContent): Edit<TableContent> {
  if (contentBytes(next) > TABLE_LIMITS.contentBytes && contentBytes(next) > contentBytes(before)) {
    return { reason: '표 내용이 너무 커서 더 넣을 수 없어요' }
  }
  return { value: next }
}

const average = (list: number[]) => list.reduce((sum, value) => sum + value, 0) / list.length
const insertAt = <T>(list: T[], index: number, item: T) => [...list.slice(0, index), item, ...list.slice(index)]
const dropAt = <T>(list: T[], index: number) => list.filter((_, at) => at !== index)
const clamp = (index: number, max: number) => Math.min(Math.max(0, Math.round(index)), max)

export function setCellText(content: TableContent, row: number, col: number, text: string): Edit<TableContent> {
  const reason = textProblem(text)
  if (reason) return { reason }
  return done(content, {
    ...content,
    cells: content.cells.map((line, r) => (r === row ? line.map((cell, c) => (c === col ? { ...cell, text } : cell)) : line)),
  })
}

// at은 새 행이 들어갈 자리이고 없으면 맨 아래다. 높이 비율은 있으면 평균으로 채운다
export function addRow(content: TableContent, at = content.cells.length): Edit<TableContent> {
  if (content.cells.length >= TABLE_LIMITS.rows) return { reason: `행은 ${TABLE_LIMITS.rows}개까지 넣을 수 있어요` }
  const index = clamp(at, content.cells.length)
  const blank: TableCell[] = content.cells[0].map(() => ({ text: '' }))
  return done(content, {
    ...content,
    cells: insertAt(content.cells, index, blank),
    ...(content.rowHeights && { rowHeights: insertAt(content.rowHeights, index, average(content.rowHeights)) }),
  })
}

export function removeRow(content: TableContent, row: number): Edit<TableContent> {
  if (content.cells.length <= 1) return { reason: '행은 하나 이상 있어야 해요' }
  return done(content, {
    ...content,
    cells: dropAt(content.cells, row),
    ...(content.rowHeights && { rowHeights: dropAt(content.rowHeights, row) }),
  })
}

export function addColumn(content: TableContent, at = content.cells[0].length): Edit<TableContent> {
  if (content.cells[0].length >= TABLE_LIMITS.columns) return { reason: `열은 ${TABLE_LIMITS.columns}개까지 넣을 수 있어요` }
  const index = clamp(at, content.cells[0].length)
  return done(content, {
    ...content,
    cells: content.cells.map((line) => insertAt<TableCell>(line, index, { text: '' })),
    ...(content.columnWidths && { columnWidths: insertAt(content.columnWidths, index, average(content.columnWidths)) }),
  })
}

export function removeColumn(content: TableContent, col: number): Edit<TableContent> {
  if (content.cells[0].length <= 1) return { reason: '열은 하나 이상 있어야 해요' }
  return done(content, {
    ...content,
    cells: content.cells.map((line) => dropAt(line, col)),
    ...(content.columnWidths && { columnWidths: dropAt(content.columnWidths, col) }),
  })
}

// 서식 값이 undefined이면 그 서식을 지워 표 전체 서식을 따르게 한다. fill이 null이면 칠하지 않는다
export type CellFormat = Partial<Pick<TableCell, 'fill' | 'color' | 'bold' | 'align'>>

export function setCellFormat(content: TableContent, row: number, col: number, format: CellFormat): Edit<TableContent> {
  for (const key of ['fill', 'color'] as const) {
    const value = format[key]
    if (typeof value === 'string' && !colorPattern.test(value)) return { reason: '색은 #RRGGBB 형식이어야 해요' }
  }
  const cell: Record<string, unknown> = { ...content.cells[row][col] }
  for (const [key, value] of Object.entries(format)) {
    if (value === undefined) delete cell[key]
    else cell[key] = value
  }
  return done(content, {
    ...content,
    cells: content.cells.map((line, r) => (r === row ? line.map((old, c) => (c === col ? (cell as TableCell) : old)) : line)),
  })
}

export function setHeaderRow(content: TableContent, on: boolean): Edit<TableContent> {
  return { value: { ...content, headerRow: on } }
}

function ratioProblem(ratio: number) {
  return Number.isFinite(ratio) && ratio > 0 ? null : '비율은 0보다 큰 수여야 해요'
}

// 비율이 아직 없으면 모두 1인 균등 비율에서 시작한다
export function setColumnWidth(content: TableContent, col: number, ratio: number): Edit<TableContent> {
  const reason = ratioProblem(ratio)
  if (reason) return { reason }
  const widths = content.columnWidths ?? content.cells[0].map(() => 1)
  return { value: { ...content, columnWidths: widths.map((old, at) => (at === col ? ratio : old)) } }
}

export function setRowHeight(content: TableContent, row: number, ratio: number): Edit<TableContent> {
  const reason = ratioProblem(ratio)
  if (reason) return { reason }
  const heights = content.rowHeights ?? content.cells.map(() => 1)
  return { value: { ...content, rowHeights: heights.map((old, at) => (at === row ? ratio : old)) } }
}
