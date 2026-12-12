// @vitest-environment jsdom
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MarkdownEditor } from './MarkdownEditor.tsx'

afterEach(cleanup)

// jsdom에는 화면 배치가 없어 편집기가 커서 위치로 스크롤할 때 쓰는 함수를 빈 값으로 채운다
beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () => new DOMRect()
})

test('마크다운을 서식이 적용된 모습으로 보여 주고 서식 도구로 바꾼 결과를 마크다운으로 내보낸다', async () => {
  const onChange = vi.fn()
  const { rerender } = render(<MarkdownEditor id="memo" value={'## 설문 결과\n\n**반납함**이 멀다'} onChange={onChange} />)
  const body = await screen.findByRole('textbox', { name: '메모 내용' })
  await waitFor(() => expect(body.querySelector('h2')?.textContent).toBe('설문 결과'))
  expect(body.querySelector('strong')?.textContent).toBe('반납함')

  // 제목 줄에 커서를 두면 제목 도구가 눌린 상태로 보인다
  fireEvent.focus(body)
  const heading = screen.getByRole('button', { name: '제목' })
  await waitFor(() => expect(heading.getAttribute('aria-pressed')).toBe('true'))

  // 제목을 풀면 마크다운의 샵이 빠진다
  fireEvent.click(heading)
  await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('설문 결과\n\n**반납함**이 멀다'))

  // 바깥에서 값이 바뀌면 편집기 내용도 바뀐다
  rerender(<MarkdownEditor id="memo" value="> 다른 팀원이 고친 내용" onChange={onChange} />)
  await waitFor(() => expect(body.querySelector('blockquote')?.textContent).toBe('다른 팀원이 고친 내용'))

  // 막아 두면 고칠 수 없고 서식 도구도 꺼진다
  rerender(<MarkdownEditor id="memo" value="> 다른 팀원이 고친 내용" disabled onChange={onChange} />)
  await waitFor(() => expect(body.getAttribute('contenteditable')).toBe('false'))
  expect(screen.getByRole('button', { name: '굵게' })).toHaveProperty('disabled', true)
})

test('표를 넣고 행과 열을 고친 뒤 표를 지운다', async () => {
  const onChange = vi.fn()
  render(<MarkdownEditor id="memo" value="" onChange={onChange} page />)
  const body = await screen.findByRole('textbox', { name: '메모 내용' })
  fireEvent.focus(body)
  const rows = () => body.querySelectorAll('tr').length
  const columns = () => body.querySelector('tr')?.children.length

  // 표 편집 도구는 커서가 표 안에 있을 때만 보인다
  expect(screen.queryByRole('button', { name: '행 추가' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '표' }))
  await waitFor(() => expect([rows(), columns()]).toEqual([3, 3]))
  expect(onChange).toHaveBeenLastCalledWith(expect.stringContaining('| --- | --- | --- |'))
  // 표 안에는 표를 또 넣지 않는다
  expect(screen.getByRole('button', { name: '표' })).toHaveProperty('disabled', true)

  fireEvent.click(screen.getByRole('button', { name: '행 추가' }))
  await waitFor(() => expect(rows()).toBe(4))
  fireEvent.click(screen.getByRole('button', { name: '열 추가' }))
  await waitFor(() => expect(columns()).toBe(4))
  fireEvent.click(screen.getByRole('button', { name: '행 삭제' }))
  await waitFor(() => expect(rows()).toBe(3))
  fireEvent.click(screen.getByRole('button', { name: '열 삭제' }))
  await waitFor(() => expect(columns()).toBe(3))

  fireEvent.click(screen.getByRole('button', { name: '표 삭제' }))
  await waitFor(() => expect(body.querySelector('table')).toBeNull())
  expect(onChange).toHaveBeenLastCalledWith(expect.not.stringContaining('|'))
  expect(screen.queryByRole('button', { name: '행 추가' })).toBeNull()
})
