import type { TableContent } from '../../entities/presentation/table.ts'
import { splits } from '../../entities/presentation/tableLayout.ts'

export type Cell = { row: number; col: number }

const indexOf = (sizes: number[], at: number) => {
  let edge = 0
  for (let index = 0; index < sizes.length; index++) {
    edge += sizes[index]
    if (at < edge) return index
  }
  return sizes.length - 1
}

// 표 상자 안의 점이 든 셀. 뒤집은 표는 거울 자리로 본다
export function cellAt(content: TableContent, width: number, height: number, x: number, y: number, flipX = false, flipY = false): Cell {
  const rows = content.cells.length
  const columns = content.cells[0].length
  return {
    row: indexOf(splits(height, content.rowHeights, rows), flipY ? height - y : y),
    col: indexOf(splits(width, content.columnWidths, columns), flipX ? width - x : x),
  }
}

// 행이나 열을 지워 셀이 표 밖이면 가장 가까운 셀로 당긴다
export function clampCell(cell: Cell, content: TableContent): Cell {
  return {
    row: Math.min(Math.max(0, cell.row), content.cells.length - 1),
    col: Math.min(Math.max(0, cell.col), content.cells[0].length - 1),
  }
}

// Tab은 다음 셀, Shift와 Tab은 앞 셀로 가고 줄 끝에서 다음 줄로 넘어간다. 표 끝에서는 그대로다
export function stepCell(cell: Cell, content: TableContent, back: boolean): Cell {
  const columns = content.cells[0].length
  const last = content.cells.length * columns - 1
  const index = Math.min(Math.max(0, cell.row * columns + cell.col + (back ? -1 : 1)), last)
  return { row: Math.floor(index / columns), col: index % columns }
}

// index번 경계(index와 index+1 사이)를 delta만큼 옮긴 비율. 두 칸의 합은 지키고 한 칸이 16보다 좁아지지 않는다
export function moveBoundary(ratios: number[] | undefined, count: number, total: number, index: number, delta: number): number[] {
  const sizes = splits(total, ratios, count)
  const pair = sizes[index] + sizes[index + 1]
  const least = Math.min(16, pair / 2)
  const first = Math.min(Math.max(sizes[index] + delta, least), pair - least)
  sizes[index] = first
  sizes[index + 1] = pair - first
  return sizes.map((size) => Math.round(size * 100) / 100)
}
