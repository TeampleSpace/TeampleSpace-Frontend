import { expect, test } from 'vitest'
import example from '../../../contracts/examples/element-chart.json'
import invalid from '../../../contracts/examples/invalid/element-chart-palette-too-long.json'
import {
  chartContentSchema, chartStyleSchema, defaultChartContent, defaultChartStyle, nameProblem, valueProblem, type ChartContent,
} from './chart.ts'
import {
  addCategory, addSeries, removeCategory, removeSeries, renameCategory, renameSeries, setKind, setPaletteColor, setTitle, setValue,
} from './chartEdit.ts'

const base = defaultChartContent
const valueOf = (edit: { value: ChartContent } | { reason: string }) => ('value' in edit ? edit.value : edit.reason)
const bad = (content: unknown) => expect(chartContentSchema.safeParse(content).success).toBe(false)

test('계약 예제는 통과하고 어긋난 예제는 막는다', () => {
  expect(chartContentSchema.safeParse(example.content).success).toBe(true)
  expect(chartStyleSchema.safeParse(example.style).success).toBe(true)
  expect(chartContentSchema.safeParse(invalid.content).success && chartStyleSchema.safeParse(invalid.style).success).toBe(false)
  expect(chartContentSchema.safeParse(defaultChartContent).success).toBe(true)
  expect(chartStyleSchema.safeParse(defaultChartStyle).success).toBe(true)
})

test('항목 20, 계열 6, 이름 50자, 제목 100자 한도를 글자 수로 센다', () => {
  const categories = (count: number) => Array.from({ length: count }, (_, index) => `c${index}`)
  const filled = (count: number) => ({ ...base, categories: categories(count), series: [{ name: 'a', values: Array(count).fill(1) }] })
  expect(chartContentSchema.safeParse(filled(20)).success).toBe(true)
  bad(filled(21))
  bad({ ...base, series: Array.from({ length: 7 }, () => ({ name: 'a', values: [1, 2, 3] })) })
  // 이모지는 UTF-16으로 둘이지만 한 글자로 센다
  const emoji = (count: number) => '\u{1F600}'.repeat(count)
  expect(chartContentSchema.safeParse({ ...base, categories: [emoji(50), 'b', 'c'] }).success).toBe(true)
  bad({ ...base, categories: [emoji(51), 'b', 'c'] })
  bad({ ...base, categories: ['', 'b', 'c'] })
  bad({ ...base, series: [{ name: 'x'.repeat(51), values: [1, 2, 3] }] })
  expect(chartContentSchema.safeParse({ ...base, series: [{ name: '', values: [1, 2, 3] }] }).success).toBe(true)
  expect(chartContentSchema.safeParse({ ...base, title: 'x'.repeat(100) }).success).toBe(true)
  bad({ ...base, title: 'x'.repeat(101) })
})

test('값은 절댓값이 1조 미만이고 계열마다 항목 수와 같아야 한다', () => {
  const one = (value: number) => ({ ...base, categories: ['a'], series: [{ name: 's', values: [value] }] })
  expect(chartContentSchema.safeParse(one(999_999_999_999)).success).toBe(true)
  expect(chartContentSchema.safeParse(one(-999_999_999_999)).success).toBe(true)
  bad(one(1e12))
  bad(one(-1e12))
  bad(one(Infinity))
  bad({ ...base, series: [{ name: 's', values: [1, 2] }] })
})

test('원 차트는 첫 계열만 0 이상이어야 하고 모두 0이어도 받는다', () => {
  const pie = (...series: number[][]) => ({ ...base, kind: 'pie', series: series.map((values, index) => ({ name: 's' + index, values })) })
  expect(chartContentSchema.safeParse(pie([0, 0, 0])).success).toBe(true)
  expect(chartContentSchema.safeParse(pie([1, 2, 3], [-1, 2, 3])).success).toBe(true)
  bad(pie([1, -2, 3]))
})

test('스타일의 색, 글자 크기, 팔레트 수를 검사한다', () => {
  const ok = chartStyleSchema.safeParse
  expect(ok({ ...defaultChartStyle, fontSize: 400 }).success).toBe(true)
  expect(ok({ ...defaultChartStyle, fontSize: 401 }).success).toBe(false)
  expect(ok({ ...defaultChartStyle, fontSize: 0 }).success).toBe(false)
  expect(ok({ ...defaultChartStyle, color: 'red' }).success).toBe(false)
  expect(ok({ ...defaultChartStyle, palette: [] }).success).toBe(false)
  expect(ok({ ...defaultChartStyle, palette: Array(12).fill('#000000') }).success).toBe(true)
  expect(ok({ ...defaultChartStyle, palette: Array(13).fill('#000000') }).success).toBe(false)
  expect(ok({ ...defaultChartStyle, opacity: 1.5 }).success).toBe(false)
})

test('입력 검사는 한도를 넘는 이유를 돌려준다', () => {
  expect(nameProblem('a'.repeat(50), 50)).toBeNull()
  expect(nameProblem('a'.repeat(51), 50)).toBe('50자까지 쓸 수 있어요')
  expect(nameProblem(' ', 50, true)).toBe('이름은 비워 둘 수 없어요')
  expect(valueProblem('-12.5')).toBeNull()
  expect(valueProblem('')).toBe('값을 입력해 주세요')
  expect(valueProblem('abc')).toMatch('숫자')
  expect(valueProblem('1e12')).toMatch('1조')
  expect(valueProblem('999999999999')).toBeNull()
})

test('항목과 계열을 넣고 지울 때 값 수를 맞추고 한도에서 막는다', () => {
  const added = valueOf(addCategory(base)) as ChartContent
  expect(added.categories).toEqual(['항목 1', '항목 2', '항목 3', '항목 4'])
  expect(added.series[0].values).toEqual([10, 20, 30, 0])
  let full = base
  for (let index = base.categories.length; index < 20; index += 1) full = valueOf(addCategory(full)) as ChartContent
  expect(full.categories).toHaveLength(20)
  expect(valueOf(addCategory(full))).toBe('항목은 20개까지 넣을 수 있어요')

  const two = valueOf(addSeries(base)) as ChartContent
  expect(two.series[1]).toEqual({ name: '계열 2', values: [0, 0, 0] })
  let many = base
  for (let index = 1; index < 6; index += 1) many = valueOf(addSeries(many)) as ChartContent
  expect(valueOf(addSeries(many))).toBe('계열은 6개까지 넣을 수 있어요')

  const removed = valueOf(removeCategory(two, 1)) as ChartContent
  expect(removed.categories).toEqual(['항목 1', '항목 3'])
  expect(removed.series.map((series) => series.values)).toEqual([[10, 30], [0, 0]])
  expect(valueOf(removeCategory({ ...base, categories: ['a'], series: [{ name: 's', values: [1] }] }, 0))).toBe('항목은 하나 이상 있어야 해요')
  expect((valueOf(removeSeries(two, 0)) as ChartContent).series.map((series) => series.name)).toEqual(['계열 2'])
  expect(valueOf(removeSeries(base, 0))).toBe('계열은 하나 이상 있어야 해요')
  for (const result of [added, two, removed]) expect(chartContentSchema.safeParse(result).success).toBe(true)
})

test('이름과 값과 제목을 고칠 때 한도를 넘으면 바꾸지 않는다', () => {
  expect((valueOf(renameCategory(base, 0, '가')) as ChartContent).categories[0]).toBe('가')
  expect(valueOf(renameCategory(base, 0, ''))).toBe('항목 이름은 이름은 비워 둘 수 없어요')
  expect(valueOf(renameCategory(base, 0, 'a'.repeat(51)))).toBe('항목 이름은 50자까지 쓸 수 있어요')
  expect((valueOf(renameSeries(base, 0, '')) as ChartContent).series[0].name).toBe('')
  expect(valueOf(renameSeries(base, 0, 'a'.repeat(51)))).toBe('계열 이름은 50자까지 쓸 수 있어요')
  expect((valueOf(setValue(base, 0, 1, ' -4.5 ')) as ChartContent).series[0].values).toEqual([10, -4.5, 30])
  expect(valueOf(setValue(base, 0, 1, '1e12'))).toMatch('1조')
  expect((valueOf(setTitle(base, '제목')) as ChartContent).title).toBe('제목')
  expect('title' in (valueOf(setTitle({ ...base, title: 'a' }, '')) as ChartContent)).toBe(false)
  expect(valueOf(setTitle(base, 'a'.repeat(101)))).toBe('제목은 100자까지 쓸 수 있어요')
})

test('원 차트로 바꾸거나 값을 고칠 때 첫 계열의 음수를 막는다', () => {
  const negative = valueOf(setValue(base, 0, 0, '-1')) as ChartContent
  expect(valueOf(setKind(negative, 'pie'))).toMatch('음수')
  const pie = valueOf(setKind(base, 'pie')) as ChartContent
  expect(pie.kind).toBe('pie')
  expect(valueOf(setValue(pie, 0, 0, '-1'))).toMatch('0 이상')
  // 첫 계열이 아니면 음수도 저장한다
  const two = valueOf(addSeries(pie)) as ChartContent
  expect(chartContentSchema.safeParse(valueOf(setValue(two, 1, 0, '-1'))).success).toBe(true)
})

test('모자란 팔레트 칸을 고치면 같은 색으로 늘리고 열두 가지를 넘기지 않는다', () => {
  const short = { ...defaultChartStyle, palette: ['#111111', '#222222'] }
  const grown = setPaletteColor(short, 3, '#333333')
  expect('value' in grown && grown.value.palette).toEqual(['#111111', '#222222', '#111111', '#333333'])
  const same = setPaletteColor(short, 1, '#999999')
  expect('value' in same && same.value.palette).toEqual(['#111111', '#999999'])
  expect(setPaletteColor(short, 12, '#333333')).toEqual({ reason: '색은 12가지까지 따로 정할 수 있어요' })
})
