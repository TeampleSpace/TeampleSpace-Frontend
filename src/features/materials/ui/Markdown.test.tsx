// @vitest-environment jsdom
import { expect, test } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import Markdown from './Markdown.tsx'

test('메모 본문 링크는 새 탭 안내와 마크다운 제목을 함께 가진다', () => {
  render(<Markdown>{'[조사표](https://example.com/form "설문 원본")'}</Markdown>)
  const link = screen.getByRole('link', { name: /^조사표 ?\(새 탭에서 열림\)$/ })
  expect([link.getAttribute('href'), link.getAttribute('title'), link.getAttribute('target')])
    .toEqual(['https://example.com/form', '설문 원본', '_blank'])
})

test('마크다운 표를 키보드로 넘길 수 있는 가로 스크롤 영역 안에 표로 그린다', () => {
  render(<Markdown>{'| 항목 | 비고 |\n| --- | --- |\n| 첫 줄<br>둘째 줄 | a \\| b <b>굵게</b> |\n\n[위로](#top)'}</Markdown>)
  const region = screen.getByRole('region', { name: '표' })
  expect(region.getAttribute('tabindex')).toBe('0')
  const table = within(region).getByRole('table')
  expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['항목', '비고'])
  // 칸 안 줄바꿈 태그만 줄바꿈으로 그리고 다른 원시 HTML은 그리지 않는다
  const [first, second] = within(table).getAllByRole('cell')
  expect([first.querySelector('br') !== null, first.textContent]).toEqual([true, '첫 줄둘째 줄'])
  expect([second.querySelector('b'), second.textContent]).toEqual([null, 'a | b <b>굵게</b>'])
  // 문서 안 이동 링크는 새 탭으로 열지 않는다
  expect(screen.getByRole('link', { name: '위로' }).getAttribute('target')).toBeNull()
})
