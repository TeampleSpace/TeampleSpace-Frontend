// @vitest-environment jsdom
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Editor } from '@tiptap/react'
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

test('표를 넣고 표 편집 메뉴로 행과 열을 고친 뒤 표를 지운다', async () => {
  const onChange = vi.fn()
  render(<MarkdownEditor id="memo" value="" onChange={onChange} page />)
  const body = await screen.findByRole('textbox', { name: '메모 내용' })
  fireEvent.focus(body)
  const size = () => [body.querySelectorAll('tr').length, body.querySelector('tr')?.children.length]
  const menu = () => screen.queryByRole('menu')

  fireEvent.click(screen.getByRole('button', { name: '표' }))
  await waitFor(() => expect(size()).toEqual([3, 3]))
  expect(onChange).toHaveBeenLastCalledWith(expect.stringContaining('| --- | --- | --- |'))

  // 커서가 표 안이면 표 버튼이 표 편집 메뉴 버튼으로 바뀐다
  const edit = screen.getByRole('button', { name: '표 편집' })
  expect([edit.getAttribute('aria-pressed'), edit.getAttribute('aria-haspopup')]).toEqual(['true', 'menu'])

  // 버튼에서 Enter나 Space는 클릭으로 바뀐다. 첫 행은 머리글이라 위에 행 추가와 행 삭제가 막히고 이유를 알린다
  edit.focus()
  fireEvent.click(edit)
  const above = screen.getByRole('menuitem', { name: '위에 행 추가' })
  const removeRow = screen.getByRole('menuitem', { name: '행 삭제' })
  expect([above, removeRow].map((item) => [item.hasAttribute('disabled'), document.getElementById(item.getAttribute('aria-describedby') ?? '')?.textContent]))
    .toEqual(Array(2).fill([true, '첫 행은 표의 머리글이라 지우거나 위에 행을 넣을 수 없어요']))

  // 열면 쓸 수 있는 첫 항목으로 가고 위아래 방향키로 쓸 수 있는 항목만 돌아가며 옮긴다
  const focused = () => document.activeElement?.textContent
  expect(focused()).toBe('아래에 행 추가')
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
  expect(focused()).toBe('왼쪽에 열 추가')
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })
  expect(focused()).toBe('표 삭제')

  // Esc는 메뉴만 닫고 표 편집 버튼으로 돌아간다. 기본 동작을 막아 창 안이어도 창 닫기로 가지 않는다. 바깥을 눌러도 닫힌다
  expect(fireEvent.keyDown(document.activeElement!, { key: 'Escape' })).toBe(false)
  expect([menu(), document.activeElement]).toEqual([null, edit])
  fireEvent.click(edit)
  fireEvent.pointerDown(document.body)
  expect(menu()).toBeNull()

  // Tab으로 다음 칸으로 간다. 세 번이면 첫 본문 행이다
  for (let index = 0; index < 3; index++) fireEvent.keyDown(body, { key: 'Tab' })

  // 항목을 고르면 메뉴를 닫고 편집 영역의 원래 칸에서 실행한다
  const pick = async (name: string, expected: number[]) => {
    fireEvent.click(screen.getByRole('button', { name: '표 편집' }))
    fireEvent.click(screen.getByRole('menuitem', { name }))
    await waitFor(() => expect(size()).toEqual(expected))
    await waitFor(() => expect([menu(), document.activeElement]).toEqual([null, body]))
  }
  await pick('위에 행 추가', [4, 3])
  await pick('아래에 행 추가', [5, 3])
  await pick('행 삭제', [4, 3])
  await pick('오른쪽에 열 추가', [4, 4])
  await pick('왼쪽에 열 추가', [4, 5])
  await pick('열 삭제', [4, 4])

  fireEvent.click(screen.getByRole('button', { name: '표 편집' }))
  fireEvent.click(screen.getByRole('menuitem', { name: '표 삭제' }))
  await waitFor(() => expect(body.querySelector('table')).toBeNull())
  expect(onChange).toHaveBeenLastCalledWith(expect.not.stringContaining('|'))
  expect(screen.getByRole('button', { name: '표' }).getAttribute('aria-haspopup')).toBeNull()
})

test('표 편집 메뉴가 도구 줄 오른쪽을 넘으면 메뉴를 열 때 도구 줄 오른쪽에 맞춘다', async () => {
  // 좁은 화면처럼 도구 줄 오른쪽 끝이 375px이고 메뉴는 400px까지 나간다
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, 0, this.getAttribute('role') === 'menu' ? 400 : 375, 32)
  })
  render(<MarkdownEditor id="memo" value={'| 항목 | 비고 |\n| --- | --- |\n| 설문 | 민지 |'} onChange={vi.fn()} page />)
  fireEvent.focus(await screen.findByRole('textbox', { name: '메모 내용' }))
  fireEvent.click(await screen.findByRole('button', { name: '표 편집' }))
  expect(screen.getByRole('menu').style.left).toBe('-25px')
  rect.mockRestore()
})

test('표 편집 메뉴가 자르는 상자의 아래를 넘으면 메뉴를 열 때 높이를 줄인다', async () => {
  // 창 본문처럼 스크롤하는 상자의 아래 끝이 300px이고 메뉴는 200px에서 시작해 500px까지 내려간다
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute('role') === 'menu') return new DOMRect(0, 200, 200, 300)
    return new DOMRect(0, 0, 375, this.style.overflowY === 'auto' ? 300 : 32)
  })
  render(<div style={{ overflowY: 'auto' }}><MarkdownEditor id="memo" value={'| 항목 | 비고 |\n| --- | --- |\n| 설문 | 민지 |'} onChange={vi.fn()} /></div>)
  fireEvent.focus(await screen.findByRole('textbox', { name: '메모 내용' }))
  fireEvent.click(await screen.findByRole('button', { name: '표 편집' }))
  expect(screen.getByRole('menu').style.maxHeight).toBe('92px')
  rect.mockRestore()
})

test('여러 칸을 고르면 고른 범위 전체로 머리글과 남는 행과 열을 판단한다', async () => {
  render(<MarkdownEditor id="memo" value={'| 항목 | 비고 |\n| --- | --- |\n| 설문 | 민지 |\n| 인터뷰 | 준호 |'} onChange={vi.fn()} />)
  const body = await screen.findByRole('textbox', { name: '메모 내용' })
  const editor = (body as unknown as { editor: Editor }).editor
  // 칸 위치를 표의 순서대로 모은다. 머리글 두 칸, 본문 네 칸이다
  const cells: number[] = []
  editor.state.doc.descendants((node, pos) => { if (node.type.name === 'tableHeader' || node.type.name === 'tableCell') cells.push(pos) })
  const blocked = async (anchorCell: number, headCell: number) => {
    act(() => { editor.commands.setCellSelection({ anchorCell: cells[anchorCell], headCell: cells[headCell] }) })
    fireEvent.click(await screen.findByRole('button', { name: '표 편집' }))
    const names = screen.getAllByRole('menuitem').filter((item) => item.hasAttribute('disabled')).map((item) => item.textContent)
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    return names
  }

  // 머리글 칸에서 본문 칸까지 고르면 머리글을 지우거나 그 위에 넣지 않는다
  expect(await blocked(0, 2)).toEqual(['위에 행 추가', '행 삭제'])
  // 본문 행을 모두 고르면 행을 지울 수 없다
  expect(await blocked(2, 4)).toEqual(['행 삭제'])
  // 한 행의 열을 모두 고르면 열을 지울 수 없다
  expect(await blocked(2, 3)).toEqual(['열 삭제'])
  // 본문 행 하나만 고르면 지울 수 있다
  expect(await blocked(4, 4)).toEqual([])
})
