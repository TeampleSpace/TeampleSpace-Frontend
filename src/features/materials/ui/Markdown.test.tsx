// @vitest-environment jsdom
import { expect, test } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import Markdown from './Markdown.tsx'

test('노트 본문 링크는 새 탭 안내와 마크다운 제목을 함께 가진다', () => {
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

test('노트 이미지는 프로젝트 이미지 주소만 그리고 열리지 않거나 바깥 주소면 대체 글을 보인다', () => {
  render(<Markdown>{'![팀 사진](/v1/projects/p1/images/f1)\n\n![바깥 사진](https://example.com/a.png)'}</Markdown>)
  const image = screen.getByRole('img', { name: '팀 사진' })
  expect([image.getAttribute('src'), image.getAttribute('loading')]).toEqual(['/v1/projects/p1/images/f1', 'lazy'])
  // 바깥 주소는 요청하지 않는다
  expect(screen.getByText('이미지를 불러오지 못했어요 바깥 사진')).toBeTruthy()
  expect(document.querySelector('img[src^="https:"]')).toBeNull()
  fireEvent.error(image)
  expect(screen.getByText('이미지를 불러오지 못했어요 팀 사진')).toBeTruthy()
  expect(screen.queryByRole('img')).toBeNull()
})

test('부모가 다시 그려도 표를 새로 붙이지 않아 가로 스크롤 위치가 남는다', () => {
  const text = '| 항목 | 비고 |\n| --- | --- |\n| 가 | 나 |'
  const { container, rerender } = render(<div data-band="0"><Markdown>{text}</Markdown></div>)
  const region = within(container).getByRole('region', { name: '표' })
  rerender(<div data-band="1"><Markdown>{text}</Markdown></div>)
  expect(within(container).getByRole('region', { name: '표' })).toBe(region)
})

test('인용으로 그리면 번호 문단과 밑줄이 든 주소가 문서와 같고 이미지는 불러오지 않는다', () => {
  const { container } = render(<Markdown quote>{'3\\. 결론\n\n주소 https://example.com/a_b/~c?q=x_y 끝\n\n![설문 결과](/v1/projects/p/images/i)'}</Markdown>)
  expect(container.querySelector('ol')).toBeNull()
  expect(container.querySelector('p')?.textContent).toBe('3. 결론')
  expect(container.querySelector('a')?.getAttribute('href')).toBe('https://example.com/a_b/~c?q=x_y')
  expect(container.querySelector('img')).toBeNull()
  expect(screen.getByText('이미지 설문 결과')).toBeTruthy()
})
