// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { defaultChartContent, defaultChartStyle, type ChartContent, type ChartStyle } from '../../../entities/presentation/chart.ts'
import { ChartPanel } from './ChartPanel.tsx'

afterEach(cleanup)

// 부모가 돌려받은 값을 다시 넘겨 주는 모양으로 붙인다
function Host({ content = defaultChartContent, style = defaultChartStyle, seen }: { content?: ChartContent; style?: ChartStyle; seen: { content: ChartContent[]; style: ChartStyle[]; done: () => void } }) {
  const [now, setNow] = useState(content)
  const [look, setLook] = useState(style)
  return (
    <ChartPanel content={now} style={look}
      onContent={(next) => { seen.content.push(next); setNow(next) }}
      onChange={(next) => { seen.style.push(next); setLook(next) }}
      onDone={() => { seen.done() }} />
  )
}
const fresh = () => ({ content: [] as ChartContent[], style: [] as ChartStyle[], done: vi.fn() })
const last = <T,>(list: T[]) => list[list.length - 1]
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

test('종류와 값과 이름을 고치면 바뀐 content를 돌려주고 칸을 떠날 때 한 단계로 끝낸다', () => {
  const seen = fresh()
  render(<Host seen={seen} />)
  fireEvent.change(screen.getByLabelText('차트 종류'), { target: { value: 'line' } })
  expect(last(seen.content).kind).toBe('line')
  expect(seen.done).toHaveBeenCalledTimes(1)
  type('항목 2 계열 1 값', '-4.5')
  expect(last(seen.content).series[0].values).toEqual([10, -4.5, 30])
  expect(seen.done).toHaveBeenCalledTimes(1)
  fireEvent.blur(screen.getByLabelText('항목 2 계열 1 값'))
  expect(seen.done).toHaveBeenCalledTimes(2)
  type('항목 1 이름', '가')
  type('계열 1 이름', '매출')
  type('차트 제목', '분기')
  expect(last(seen.content)).toMatchObject({ categories: ['가', '항목 2', '항목 3'], series: [{ name: '매출' }], title: '분기' })
})

test('항목과 계열을 넣고 지우고 한도에서 이유를 보이며 바꾸지 않는다', () => {
  const seen = fresh()
  render(<Host seen={seen} />)
  fireEvent.click(screen.getByRole('button', { name: '계열 넣기' }))
  expect(last(seen.content).series).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: '항목 3 지우기' }))
  expect(last(seen.content).categories).toEqual(['항목 1', '항목 2'])
  for (let count = 2; count < 20; count += 1) fireEvent.click(screen.getByRole('button', { name: '항목 넣기' }))
  const before = seen.content.length
  fireEvent.click(screen.getByRole('button', { name: '항목 넣기' }))
  expect(seen.content).toHaveLength(before)
  expect(screen.getByRole('status').textContent).toBe('항목은 20개까지 넣을 수 있어요')
  expect(screen.getAllByRole('button', { name: /^항목 \d+ 지우기$/ })).toHaveLength(20)
})

test('한도를 넘는 입력은 보내지 않고 이유를 보이며 칸을 떠나면 저장된 값으로 돌아온다', () => {
  const seen = fresh()
  render(<Host seen={seen} />)
  type('항목 1 계열 1 값', '1e12')
  type('항목 1 이름', 'a'.repeat(51))
  type('차트 제목', 'a'.repeat(101))
  expect(seen.content).toHaveLength(0)
  expect(screen.getByRole('status').textContent).toBe('제목은 100자까지 쓸 수 있어요')
  type('항목 1 계열 1 값', 'abc')
  expect(screen.getByRole('status').textContent).toBe('숫자만 쓸 수 있어요')
  fireEvent.blur(screen.getByLabelText('항목 1 계열 1 값'))
  expect((screen.getByLabelText('항목 1 계열 1 값') as HTMLInputElement).value).toBe('10')
  expect(screen.getByRole('status').textContent).toBe('')
})

test('범례와 값 보이기와 계열 색을 style로 돌려주고 원 차트에서는 항목 색을 고친다', () => {
  const seen = fresh()
  render(<Host seen={seen} />)
  fireEvent.click(screen.getByLabelText('값 보이기'))
  expect(last(seen.style).showValues).toBe(true)
  fireEvent.click(screen.getByLabelText('범례 보이기'))
  expect(last(seen.style).showLegend).toBe(false)
  expect(seen.done).toHaveBeenCalledTimes(2)
  const colors = within(screen.getByRole('group', { name: '차트 색' }))
  expect(colors.queryByLabelText('계열 2 색상')).toBeNull()
  fireEvent.change(colors.getByLabelText('계열 1 색상'), { target: { value: '#00ff00' } })
  expect(last(seen.style).palette[0].toLowerCase()).toBe('#00ff00')
  fireEvent.change(screen.getByLabelText('차트 종류'), { target: { value: 'pie' } })
  const pie = within(screen.getByRole('group', { name: '차트 색' }))
  expect(pie.getAllByLabelText(/^항목 \d 색상$/)).toHaveLength(3)
  fireEvent.change(pie.getByLabelText('항목 3 색상'), { target: { value: '#0000ff' } })
  // 팔레트가 여섯 가지라 길이를 늘리지 않고 그 칸만 바뀐다
  expect(last(seen.style).palette).toHaveLength(6)
  expect(last(seen.style).palette[2].toLowerCase()).toBe('#0000ff')
})

test('원 차트의 음수 값은 막고 읽기 전용이면 모든 칸이 꺼진다', () => {
  const seen = fresh()
  render(<Host seen={seen} content={{ ...defaultChartContent, kind: 'pie' }} />)
  type('항목 1 계열 1 값', '-1')
  expect(seen.content).toHaveLength(0)
  expect(screen.getByRole('status').textContent).toBe('원 차트의 값은 0 이상이어야 해요')
  cleanup()
  const spy = vi.fn()
  render(<ChartPanel content={defaultChartContent} style={defaultChartStyle} disabled onContent={spy} onChange={spy} onDone={spy} />)
  expect(screen.getByLabelText('차트 종류')).toHaveProperty('disabled', true)
  expect(screen.getByRole('button', { name: '항목 넣기' })).toHaveProperty('disabled', true)
})
