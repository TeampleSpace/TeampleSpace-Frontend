import type { TableContent, TableStyle } from './table.ts'

// 표를 그리는 계산이다. 기준은 공유 노트 table-chart-render.md의 표 절이고 길이는 모두 문서 단위다

export const CELL_PAD_X = 12
export const CELL_PAD_Y = 8

export type Align = 'left' | 'center' | 'right'
export type VerticalAlign = 'top' | 'middle' | 'bottom'
export type Rect = { x: number; y: number; width: number; height: number }

export type CellLayout = Rect & {
  row: number
  col: number
  text: string
  // 셀 안쪽 여백을 뺀 글 영역이다. 줄바꿈 너비는 이 영역의 너비다
  textBox: Rect
  // null이면 칠하지 않는다
  fill: string | null
  color: string
  weight: 400 | 700
  align: Align
  verticalAlign: VerticalAlign
}

export type BorderLine = { x1: number; y1: number; x2: number; y2: number }

// 비율을 합으로 나눠 길이를 나눈다. 수가 맞지 않거나 쓸 수 없는 값이 있으면 균등하다
export function splits(total: number, ratios: number[] | undefined, count: number): number[] {
  const usable = ratios && ratios.length === count && ratios.every((ratio) => Number.isFinite(ratio) && ratio > 0)
  const weights = usable ? ratios : Array.from({ length: count }, () => 1)
  const sum = weights.reduce((acc, weight) => acc + weight, 0)
  return weights.map((weight) => (total * weight) / sum)
}

const offsets = (sizes: number[]) => sizes.reduce<number[]>((acc, size) => [...acc, acc[acc.length - 1] + size], [0])

export function tableLayout(content: TableContent, style: TableStyle, width: number, height: number) {
  const rows = content.cells.length
  const columns = content.cells[0].length
  const widths = splits(width, content.columnWidths, columns)
  const heights = splits(height, content.rowHeights, rows)
  const xs = offsets(widths)
  const ys = offsets(heights)

  const cells = content.cells.flatMap((line, row): CellLayout[] =>
    line.map((cell, col) => {
      const header = content.headerRow === true && row === 0
      // 셀 서식이 먼저이고 없으면 머리글 행, 표 전체 순서다. 셀 fill이 null이면 칠하지 않는다
      const fill = cell.fill !== undefined ? cell.fill : (header ? style.headerFill ?? style.fill : style.fill) ?? null
      const box = { x: xs[col], y: ys[row], width: widths[col], height: heights[row] }
      return {
        ...box,
        row,
        col,
        text: cell.text,
        textBox: { x: box.x + CELL_PAD_X, y: box.y + CELL_PAD_Y, width: Math.max(0, box.width - CELL_PAD_X * 2), height: Math.max(0, box.height - CELL_PAD_Y * 2) },
        fill,
        color: cell.color ?? (header ? style.headerColor : undefined) ?? style.color,
        weight: cell.bold === undefined ? (header ? 700 : 400) : cell.bold ? 700 : 400,
        align: cell.align ?? style.align ?? 'left',
        verticalAlign: style.verticalAlign ?? 'middle',
      }
    }),
  )

  // 선은 경계의 가운데에 놓되 바깥 네 변은 굵기 전체가 상자 안에 보이게 굵기의 절반만큼 들인다
  const line = style.borderColor === null || style.borderWidth <= 0 ? null : style.borderWidth
  const half = (line ?? 0) / 2
  const rowEdges = ys.map((y, index) => (index === 0 ? half : index === rows ? height - half : y))
  const colEdges = xs.map((x, index) => (index === 0 ? half : index === columns ? width - half : x))
  const borders: BorderLine[] = line === null ? [] : [
    ...rowEdges.map((y) => ({ x1: 0, y1: y, x2: width, y2: y })),
    ...colEdges.map((x) => ({ x1: x, y1: 0, x2: x, y2: height })),
  ]

  return { cells, borders, borderWidth: line ?? 0, borderColor: style.borderColor, xs, ys }
}
