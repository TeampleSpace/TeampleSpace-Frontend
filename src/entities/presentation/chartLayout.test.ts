import { expect, test } from 'vitest'
import type { ChartContent, ChartStyle } from './chart.ts'
import { axisOf, chartMarks, estimateWidth, fit, formatTick, formatValue, type Mark } from './chartLayout.ts'

// 글자 하나가 글자 크기만큼인 자로 재서 계산을 손으로 따라갈 수 있게 한다
const unit = (text: string, size: number) => [...text].length * size
const style: ChartStyle = { fontFamily: 'Pretendard', fontSize: 10, color: '#000000', palette: ['#111111', '#222222', '#333333'] }
const bar: ChartContent = { kind: 'bar', categories: ['A', 'B'], series: [{ name: 'S1', values: [10, 20] }] }
const pick = <T extends Mark['type']>(marks: Mark[], type: T) => marks.filter((mark): mark is Extract<Mark, { type: T }> => mark.type === type)
const texts = (marks: Mark[]) => pick(marks, 'text').map((mark) => mark.text)

test('눈금은 1, 2, 5, 10의 배수 간격으로 0을 포함해 정한다', () => {
  expect(axisOf([10, 20, 30])).toMatchObject({ min: 0, max: 30, step: 10, ticks: [0, 10, 20, 30], decimals: 0 })
  expect(axisOf([-5, 12])).toMatchObject({ min: -5, max: 15, step: 5, ticks: [-5, 0, 5, 10, 15] })
  expect(axisOf([0.3, 0.9])).toMatchObject({ max: 1, step: 0.5, ticks: [0, 0.5, 1], decimals: 1 })
  expect(axisOf([0, 0])).toMatchObject({ max: 1, ticks: [0, 0.5, 1] })
  expect(axisOf([1000])).toMatchObject({ step: 500, ticks: [0, 500, 1000] })
  expect(axisOf([0.7]).max).toBe(0.8)
})

test('눈금과 값 글자는 천 단위 쉼표를 넣고 값은 끝의 0을 뺀다', () => {
  expect(formatTick(1234.5, 1)).toBe('1,234.5')
  expect(formatTick(2000, 0)).toBe('2,000')
  expect(formatTick(-0, 0)).toBe('0')
  expect(formatValue(12.3456)).toBe('12.35')
  expect(formatValue(5)).toBe('5')
  expect(formatValue(1234.5)).toBe('1,234.5')
  expect(formatValue(-0.001)).toBe('0')
})

test('너비를 넘는 글은 끝을 줄여 말줄임표를 붙인다', () => {
  expect(fit('abcdef', 50, 10, 400, unit)).toBe('abcd…')
  expect(fit('abc', 50, 10, 400, unit)).toBe('abc')
  expect(fit('abc', 10, 10, 400, unit)).toBe('…')
  expect(fit('abc', 5, 10, 400, unit)).toBe('')
  expect(fit('abc', 0, 10, 400, unit)).toBe('')
  expect(estimateWidth('가a', 10, 400)).toBeCloseTo(15.5)
})

test('막대는 값 0의 선에서 값까지 한 칸 가운데 70%에 그리고 범례와 항목 이름을 놓는다', () => {
  const marks = chartMarks(bar, style, 200, 100, unit)
  const [first, second] = pick(marks, 'rect').filter((mark) => mark.color === '#111111' && mark.width === 49)
  expect(first).toMatchObject({ x: 54.5, y: 30, height: 14 })
  expect(second).toMatchObject({ x: 124.5, y: 16, height: 28 })
  expect(texts(marks)).toEqual(['S1', '0', '5', '10', '15', '20', 'A', 'B'])
  // 범례 색 사각형은 한 변이 글자 크기의 0.7배이고 가운데 정렬이다
  expect(pick(marks, 'rect').find((mark) => mark.width === 7)).toMatchObject({ x: 83.5, y: 72.5, height: 7, color: '#111111' })
  expect(pick(marks, 'text').find((mark) => mark.text === 'A')).toMatchObject({ x: 79, y: 52, anchor: 'middle' })
  const grid = pick(marks, 'line')
  expect(grid).toHaveLength(5)
  expect(grid[0]).toMatchObject({ y1: 44, opacity: 0.4, x1: 44, x2: 184 })
  expect(grid[1].opacity).toBe(0.15)
  expect(pick(marks, 'text').find((mark) => mark.text === '20')).toMatchObject({ x: 36, y: 16, anchor: 'end' })
})

test('제목은 맨 위 왼쪽에 1.25배 크기로 놓고 그림 영역은 그만큼 줄어든다', () => {
  const marks = chartMarks({ ...bar, title: 'T' }, style, 200, 100, unit)
  expect(pick(marks, 'text')[0]).toMatchObject({ text: 'T', x: 16, y: 24.75, size: 12.5, weight: 600, anchor: 'start' })
  // 맨 위 눈금선이 제목 줄 높이 17.5와 간격 8만큼 내려온다
  expect(pick(marks, 'line').at(-1)!.y1).toBe(41.5)
  expect(texts(chartMarks({ ...bar, title: 'x'.repeat(40) }, style, 200, 100, unit))[0]).toBe('x'.repeat(12) + '\u2026')
})

test('범례를 끄면 자리를 두지 않고 이름이 빈 계열은 빼되 색은 빼기 전 순서를 쓴다', () => {
  const off = chartMarks(bar, { ...style, showLegend: false }, 200, 100, unit)
  expect(texts(off)).not.toContain('S1')
  // 범례 자리 16과 간격 8이 그래프로 돌아온다
  expect(pick(off, 'line')[0].y1).toBe(68)
  const named = chartMarks({ ...bar, series: [{ name: '', values: [1, 2] }, { name: 'B', values: [3, 4] }] }, style, 200, 100, unit)
  const swatches = pick(named, 'rect').filter((mark) => mark.width === 7)
  expect(swatches.map((mark) => mark.color)).toEqual(['#222222'])
  expect(texts(named)).toContain('B')
})

test('범례는 넘치면 줄을 바꾸고 두 줄까지만 그린다', () => {
  const names = ['A'.repeat(12), 'B'.repeat(12), 'C'.repeat(12)]
  const marks = chartMarks({ ...bar, series: names.map((name) => ({ name, values: [1, 2] })) }, style, 200, 200, unit)
  expect(pick(marks, 'rect').filter((mark) => mark.width === 7)).toHaveLength(2)
  expect(texts(marks)).not.toContain('C'.repeat(12))
})

test('값 보이기를 켜면 막대 끝 바깥에 적고 음수가 있으면 아래도 비운다', () => {
  const marks = chartMarks(bar, { ...style, showValues: true }, 200, 100, unit)
  // 위 여백 12 + 4 만큼 그래프가 내려가고 막대 끝에서 4 떨어진 위쪽에 글자 가운데가 온다
  expect(pick(marks, 'rect').find((mark) => mark.color === '#111111' && mark.width === 49 && mark.x > 100)).toMatchObject({ y: 32, height: 12 })
  expect(pick(marks, 'text').find((mark) => mark.text === '20' && mark.anchor === 'middle')).toMatchObject({ x: 149, y: 22 })
  const mixed = chartMarks({ ...bar, series: [{ name: 'S1', values: [-10, 20] }] }, { ...style, showValues: true }, 200, 300, unit)
  const negative = pick(mixed, 'rect').find((mark) => mark.color === '#111111' && mark.width > 20 && mark.x < 100)!
  expect(pick(mixed, 'text').find((mark) => mark.text === '-10' && mark.anchor === 'middle')!.y).toBeCloseTo(negative.y + negative.height + 4 + 6)
})

test('선은 칸 가운데 점을 직선으로 잇고 값은 점 위 6 떨어진 곳에 적는다', () => {
  const line: ChartContent = { kind: 'line', categories: ['A', 'B'], series: [{ name: 'S1', values: [0, 20] }] }
  const marks = chartMarks(line, { ...style, showValues: true }, 200, 200, unit)
  const [path] = pick(marks, 'polyline')
  expect(path.points).toHaveLength(2)
  expect(path.points[0][0]).toBe(44 + 35)
  const dots = pick(marks, 'circle')
  expect(dots).toHaveLength(2)
  expect(dots[0]).toMatchObject({ r: 3, fill: true, color: '#111111' })
  // 값 0도 양수처럼 점 위에 적는다
  expect(pick(marks, 'text').find((mark) => mark.text === '0' && mark.anchor === 'middle')!.y).toBeCloseTo(dots[0].cy - 6 - 6)
  expect(pick(chartMarks({ ...line, categories: ['A'], series: [{ name: 'S1', values: [3] }] }, style, 200, 200, unit), 'polyline')).toHaveLength(0)
})

test('원은 12시에서 시계 방향으로 항목 순서대로 조각을 그리고 5% 미만은 퍼센트를 적지 않는다', () => {
  const pie: ChartContent = { kind: 'pie', categories: ['A', 'B', 'C'], series: [{ name: 'S', values: [1, 1, 2] }] }
  const marks = chartMarks(pie, { ...style, showLegend: false, showValues: true }, 132, 132, unit)
  expect(pick(marks, 'path').map((mark) => [mark.d, mark.color])).toEqual([
    ['M66 66L66 16A50 50 0 0 1 116 66Z', '#111111'],
    ['M66 66L116 66A50 50 0 0 1 66 116Z', '#222222'],
    ['M66 66L66 116A50 50 0 0 1 66 16Z', '#333333'],
  ])
  expect(texts(marks)).toEqual(['25%', '25%', '50%'])
  const first = pick(marks, 'text')[0]
  expect(first.x).toBeCloseTo(66 + 32.5 * Math.SQRT1_2, 2)
  expect(first.y).toBeCloseTo(66 - 32.5 * Math.SQRT1_2, 2)
  const small = chartMarks({ ...pie, series: [{ name: 'S', values: [1, 99, 0] }] }, { ...style, showLegend: false, showValues: true }, 132, 132, unit)
  expect(texts(small)).toEqual(['99%'])
  expect(pick(small, 'path')).toHaveLength(2)
})

test('원은 첫 계열만 그리고 값이 모두 0이면 테두리만 그리고 한 조각이면 꽉 찬 원이다', () => {
  const pie: ChartContent = { kind: 'pie', categories: ['A', 'B'], series: [{ name: 'S', values: [0, 0] }, { name: 'T', values: [5, 5] }] }
  const empty = chartMarks(pie, { ...style, showLegend: false }, 132, 132, unit)
  expect(empty).toEqual([{ type: 'circle', cx: 66, cy: 66, r: 50, color: '#000000', fill: false, opacity: 0.15 }])
  const whole = chartMarks({ ...pie, series: [{ name: 'S', values: [0, 7] }] }, { ...style, showLegend: false }, 132, 132, unit)
  expect(whole).toEqual([{ type: 'circle', cx: 66, cy: 66, r: 50, color: '#222222', fill: true, opacity: 1 }])
  // 원의 범례는 항목 이름이고 팔레트는 항목 순서다
  const legend = chartMarks(pie, style, 200, 200, unit)
  expect(pick(legend, 'rect').map((mark) => mark.color)).toEqual(['#111111', '#222222'])
  expect(texts(legend)).toEqual(['A', 'B'])
})

test('팔레트가 모자라면 처음부터 다시 쓰고 너무 작은 상자에서도 깨지지 않는다', () => {
  const many: ChartContent = { kind: 'bar', categories: ['A'], series: [1, 2, 3, 4].map((value) => ({ name: 's' + value, values: [value] })) }
  const colors = pick(chartMarks(many, { ...style, showLegend: false }, 200, 100, unit), 'rect').map((mark) => mark.color)
  expect(colors).toEqual(['#111111', '#222222', '#333333', '#111111'])
  for (const kind of ['bar', 'line', 'pie'] as const) {
    expect(() => chartMarks({ ...bar, kind }, { ...style, showValues: true }, 10, 10, unit)).not.toThrow()
  }
})
