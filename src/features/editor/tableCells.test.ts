import { expect, test } from 'vitest'
import type { TableContent } from '../../entities/presentation/table.ts'
import { cellAt, clampCell, moveBoundary, stepCell } from './tableCells.ts'

const table: TableContent = { cells: [[{ text: 'a' }, { text: 'b' }], [{ text: 'c' }, { text: 'd' }]], columnWidths: [1, 3] }

test('점이 든 셀을 비율로 찾고 뒤집은 표는 거울 자리로 본다', () => {
  expect(cellAt(table, 400, 100, 90, 10)).toEqual({ row: 0, col: 0 })
  expect(cellAt(table, 400, 100, 110, 60)).toEqual({ row: 1, col: 1 })
  expect(cellAt(table, 400, 100, 390, 10, true)).toEqual({ row: 0, col: 0 })
  expect(cellAt(table, 400, 100, 400, 100)).toEqual({ row: 1, col: 1 })
})

test('Tab은 줄을 넘어 다음 셀로 가고 표 끝에서 멈추며 지운 뒤 셀은 표 안으로 당긴다', () => {
  expect(stepCell({ row: 0, col: 1 }, table, false)).toEqual({ row: 1, col: 0 })
  expect(stepCell({ row: 1, col: 0 }, table, true)).toEqual({ row: 0, col: 1 })
  expect(stepCell({ row: 1, col: 1 }, table, false)).toEqual({ row: 1, col: 1 })
  expect(clampCell({ row: 5, col: -1 }, table)).toEqual({ row: 1, col: 0 })
})

test('경계를 옮기면 두 칸의 합을 지키고 한 칸이 16보다 좁아지지 않는다', () => {
  expect(moveBoundary([1, 3], 2, 400, 0, 50)).toEqual([150, 250])
  expect(moveBoundary(undefined, 3, 300, 1, -500)).toEqual([100, 16, 184])
})
