// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import type { ChartContent, ChartStyle } from './chart.ts'
import { ChartView } from './ChartView.tsx'

afterEach(cleanup)

const style: ChartStyle = { fontFamily: 'Pretendard', fontSize: 14, color: '#141820', palette: ['#285BDD', '#E8611F'], showValues: true }
const content = (kind: ChartContent['kind']): ChartContent => ({
  kind, title: '주간', categories: ['1주', '2주'], series: [{ name: '찬성', values: [42, 55.5] }, { name: '반대', values: [18, 12] }],
})

test('차트 종류마다 요소 상자 크기의 SVG로 그린다', () => {
  const { container, rerender } = render(<ChartView content={content('bar')} style={style} width={720} height={360} />)
  const svg = container.querySelector('svg')!
  expect(svg.getAttribute('viewBox')).toBe('0 0 720 360')
  expect(svg.getAttribute('aria-label')).toBe('주간')
  // 계열 둘과 항목 둘이라 막대 넷에 범례 색 사각형 둘
  expect(container.querySelectorAll('rect[fill="#285BDD"]')).toHaveLength(3)
  expect(container.querySelectorAll('rect[fill="#E8611F"]')).toHaveLength(3)
  const title = [...container.querySelectorAll('text')].find((node) => node.textContent === '주간')!
  expect(title.getAttribute('font-weight')).toBe('600')
  expect(title.getAttribute('font-family')).toBe("'Pretendard', var(--font-slide)")
  expect(title.getAttribute('fill')).toBe('#141820')
  rerender(<ChartView content={content('line')} style={style} width={720} height={360} />)
  expect(container.querySelectorAll('polyline')).toHaveLength(2)
  expect(container.querySelectorAll('circle')).toHaveLength(4)
  rerender(<ChartView content={content('pie')} style={style} width={720} height={360} />)
  expect(container.querySelectorAll('path')).toHaveLength(2)
  expect([...container.querySelectorAll('text')].map((node) => node.textContent)).toEqual(expect.arrayContaining(['43%', '57%']))
})

test('제목이 없으면 낭독 이름을 차트로 두고 모두 0인 원은 테두리만 그린다', () => {
  const empty: ChartContent = { kind: 'pie', categories: ['a'], series: [{ name: 's', values: [0] }] }
  const { container } = render(<ChartView content={empty} style={style} width={300} height={200} />)
  expect(container.querySelector('svg')!.getAttribute('aria-label')).toBe('차트')
  const ring = container.querySelector('circle')!
  expect(ring.getAttribute('fill')).toBe('none')
  expect(ring.getAttribute('stroke-opacity')).toBe('0.15')
  expect(container.querySelectorAll('path')).toHaveLength(0)
})
