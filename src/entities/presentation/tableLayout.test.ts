import { expect, test } from 'vitest'
import example from '../../../contracts/examples/element-table.json'
import { defaultTableStyle, type TableContent, type TableStyle } from './table.ts'
import { splits, tableLayout } from './tableLayout.ts'

const content = example.content as TableContent
const style = example.style as TableStyle
const at = (layout: ReturnType<typeof tableLayout>, row: number, col: number) => layout.cells.find((cell) => cell.row === row && cell.col === col)!

test('열 너비와 행 높이는 비율을 합으로 나눠 요소 상자를 꽉 채운다', () => {
  const layout = tableLayout(content, style, 720, 240)
  expect(layout.xs).toEqual([0, 320, 560, 720])
  expect(layout.ys).toEqual([0, 80, 160, 240])
  expect(at(layout, 1, 1)).toMatchObject({ x: 320, y: 80, width: 240, height: 80 })
})

test('비율이 없거나 맞지 않거나 쓸 수 없으면 균등하게 나눈다', () => {
  expect(splits(90, undefined, 3)).toEqual([30, 30, 30])
  expect(splits(90, [1, 2], 3)).toEqual([30, 30, 30])
  expect(splits(90, [1, 0, 1], 3)).toEqual([30, 30, 30])
  expect(splits(100, [1, 3], 2)).toEqual([25, 75])
})

test('글 영역은 셀에서 좌우 12 상하 8을 뺀 곳이고 너무 작으면 0이다', () => {
  const layout = tableLayout(content, style, 720, 240)
  expect(at(layout, 0, 0).textBox).toEqual({ x: 12, y: 8, width: 296, height: 64 })
  expect(at(layout, 1, 2).textBox).toEqual({ x: 572, y: 88, width: 136, height: 64 })
  const tiny = tableLayout({ cells: [[{ text: 'a' }]] }, style, 20, 10)
  expect(at(tiny, 0, 0).textBox).toMatchObject({ width: 0, height: 0 })
})

test('머리글 행은 굵게 하고 머리글 색과 채움을 쓰되 셀 서식이 먼저다', () => {
  const layout = tableLayout(content, style, 720, 240)
  expect(at(layout, 0, 1)).toMatchObject({ weight: 700, fill: '#285BDD', color: '#FFFFFF' })
  expect(at(layout, 1, 0)).toMatchObject({ weight: 400, fill: null, color: '#141820' })
  // 셀 bold, color, fill이 먼저이고 fill이 null이면 칠하지 않는다
  expect(at(layout, 2, 1)).toMatchObject({ weight: 700 })
  expect(at(layout, 2, 2)).toMatchObject({ color: '#E8611F', fill: null, weight: 400 })
  const custom = tableLayout({ ...content, cells: [[{ text: 'a', fill: '#112233', bold: false, color: '#000000' }, { text: 'b' }]] }, style, 200, 50)
  expect(at(custom, 0, 0)).toMatchObject({ fill: '#112233', weight: 400, color: '#000000' })
  expect(at(custom, 0, 1)).toMatchObject({ fill: '#285BDD', weight: 700 })
})

test('머리글 행을 끄면 첫 행도 본문이고 머리글 채움이 없으면 표 채움을 쓴다', () => {
  const off = tableLayout({ ...content, headerRow: false }, style, 720, 240)
  expect(at(off, 0, 0)).toMatchObject({ weight: 400, fill: null, color: '#141820' })
  const noHeaderFill = { ...style, fill: '#EEEEEE', headerFill: undefined, headerColor: undefined }
  const layout = tableLayout(content, noHeaderFill, 720, 240)
  expect(at(layout, 0, 0)).toMatchObject({ fill: '#EEEEEE', color: '#141820' })
  expect(at(layout, 1, 0).fill).toBe('#EEEEEE')
})

test('가로 정렬은 셀, 표, left 순이고 세로 정렬은 표 값이거나 가운데다', () => {
  const layout = tableLayout(content, style, 720, 240)
  expect(at(layout, 1, 2).align).toBe('right')
  expect(at(layout, 1, 0)).toMatchObject({ align: 'left', verticalAlign: 'middle' })
  const plain = { ...defaultTableStyle, align: undefined, verticalAlign: undefined }
  expect(at(tableLayout({ cells: [[{ text: 'a' }]] }, plain, 100, 50), 0, 0)).toMatchObject({ align: 'left', verticalAlign: 'middle' })
  const styled = { ...style, align: 'center' as const, verticalAlign: 'bottom' as const }
  expect(at(tableLayout(content, styled, 720, 240), 1, 0)).toMatchObject({ align: 'center', verticalAlign: 'bottom' })
  expect(at(tableLayout(content, styled, 720, 240), 1, 2).align).toBe('right')
})

test('테두리는 셀 경계의 가운데에 긋고 바깥 네 변은 굵기 전체가 상자 안에 보이게 들인다', () => {
  const layout = tableLayout(content, { ...style, borderWidth: 4 }, 720, 240)
  const horizontal = layout.borders.filter((line) => line.y1 === line.y2).map((line) => line.y1)
  const vertical = layout.borders.filter((line) => line.x1 === line.x2).map((line) => line.x1)
  expect(horizontal).toEqual([2, 80, 160, 238])
  expect(vertical).toEqual([2, 320, 560, 718])
  expect(layout.borderWidth).toBe(4)
  // 선은 상자 끝까지 이어진다
  expect(layout.borders[0]).toEqual({ x1: 0, y1: 2, x2: 720, y2: 2 })
  expect(layout.borders.at(-1)).toEqual({ x1: 718, y1: 0, x2: 718, y2: 240 })
})

test('테두리 색이 null이거나 굵기가 0이면 긋지 않는다', () => {
  expect(tableLayout(content, { ...style, borderColor: null }, 720, 240).borders).toEqual([])
  const none = tableLayout(content, { ...style, borderWidth: 0 }, 720, 240)
  expect(none.borders).toEqual([])
  expect(none.borderWidth).toBe(0)
})

test('셀 하나짜리 표도 바깥 네 변만 긋는다', () => {
  const layout = tableLayout({ cells: [[{ text: 'a' }]] }, { ...style, borderWidth: 2 }, 100, 50)
  expect(layout.borders).toHaveLength(4)
  expect(layout.borders.filter((line) => line.y1 === line.y2).map((line) => line.y1)).toEqual([1, 49])
})
