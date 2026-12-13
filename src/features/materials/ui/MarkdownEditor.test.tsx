// @vitest-environment jsdom
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { Editor } from '@tiptap/react'
import { MarkdownEditor } from './MarkdownEditor.tsx'
import { commentLink } from '../commentAnchors.ts'
import { materialsApi } from '../../../entities/material/api.ts'
import { SessionContext } from '../../../entities/session/sessionContext.ts'
import type { AuthCapabilities } from '../../../entities/session/model.ts'
import { TransportError } from '../../../shared/api/client.ts'
import capabilitiesExample from '../../../../contracts/examples/capabilities.json'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

// jsdom에는 화면 배치가 없어 편집기가 커서 위치로 스크롤할 때 쓰는 함수를 빈 값으로 채운다
beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  window.scrollTo = () => {}
})

test('마크다운을 서식이 적용된 모습으로 보여 주고 서식 도구로 바꾼 결과를 마크다운으로 내보낸다', async () => {
  const onChange = vi.fn()
  const { rerender } = render(<MarkdownEditor id="memo" value={'## 설문 결과\n\n**반납함**이 멀다'} onChange={onChange} />)
  const body = await screen.findByRole('textbox', { name: '노트 내용' })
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
  const body = await screen.findByRole('textbox', { name: '노트 내용' })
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
  fireEvent.focus(await screen.findByRole('textbox', { name: '노트 내용' }))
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
  fireEvent.focus(await screen.findByRole('textbox', { name: '노트 내용' }))
  fireEvent.click(await screen.findByRole('button', { name: '표 편집' }))
  expect(screen.getByRole('menu').style.maxHeight).toBe('92px')
  rect.mockRestore()
})

test('여러 칸을 고르면 고른 범위 전체로 머리글과 남는 행과 열을 판단한다', async () => {
  render(<MarkdownEditor id="memo" value={'| 항목 | 비고 |\n| --- | --- |\n| 설문 | 민지 |\n| 인터뷰 | 준호 |'} onChange={vi.fn()} />)
  const body = await screen.findByRole('textbox', { name: '노트 내용' })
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

// 이미지 올리기는 기능 지원 정보의 image 형식으로 고르고 업로드 요청은 대역으로 받는다
const imageRules = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].map((mimeType) => ({ kind: 'image', mimeType, maxBytes: 10485760 }))
function renderWithImages(value: string, onChange = vi.fn()) {
  const capabilities = { ...capabilitiesExample, uploadTypes: imageRules } as AuthCapabilities
  render(<SessionContext value={{ user: null, setUser: vi.fn(), refresh: vi.fn(), capabilities, loading: false, error: undefined }}>
    <MarkdownEditor id="memo" value={value} onChange={onChange} projectId="p1" />
  </SessionContext>)
  return onChange
}
const pickImage = (file: File) => fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } })

test('이미지는 올리기 전에 형식과 크기를 안내하고 실패하면 쓰던 글을 남긴 채 다시 올려 고른 자리에 넣는다', async () => {
  const ticket = { uploadId: 'u1', uploadUrl: 'https://storage.test/u1', uploadMethod: 'PUT' as const, uploadHeaders: {}, expiresAt: '2999-01-01T00:00:00Z' }
  const prepare = vi.spyOn(materialsApi, 'prepareUpload').mockResolvedValue(ticket)
  vi.spyOn(materialsApi, 'sendFile').mockResolvedValue()
  const register = vi.spyOn(materialsApi, 'createImage')
    .mockRejectedValueOnce(new TransportError('network'))
    .mockResolvedValue({ fileObjectId: 'f1', url: '/v1/projects/p1/images/f1' })
  const onChange = renderWithImages('설문 결과')
  const body = await screen.findByRole('textbox', { name: '노트 내용' })
  await waitFor(() => expect(body.textContent).toBe('설문 결과'))
  // 글 끝에 커서를 두고 고른다
  act(() => { (body as unknown as { editor: Editor }).editor.commands.focus('end') })
  expect(screen.getByRole('button', { name: '이미지' })).toHaveProperty('disabled', false)

  pickImage(new File(['<svg/>'], '도표.svg', { type: 'image/svg+xml' }))
  expect(screen.getByRole('alert').textContent).toContain('PNG, JPG, WebP, GIF 이미지만 올릴 수 있어요')
  pickImage(new File([new Uint8Array(10485761)], '큰 사진.gif', { type: 'image/gif' }))
  expect(screen.getByRole('alert').textContent).toContain('10MB보다 큰 이미지는 올릴 수 없어요')
  expect(prepare).not.toHaveBeenCalled()

  pickImage(new File(['png'], '이용률 도표.png', { type: 'image/png' }))
  const failed = await screen.findByText('이미지를 올리지 못했어요. 쓰던 내용은 그대로 있어요')
  expect(body.textContent).toBe('설문 결과')
  expect(body.querySelector('img[src]')).toBeNull()
  fireEvent.click(within(failed.parentElement!).getByRole('button', { name: '다시 시도' }))

  await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('설문 결과\n\n![이용률 도표](/v1/projects/p1/images/f1)'))
  expect(body.querySelector('img[src]')?.getAttribute('src')).toBe('/v1/projects/p1/images/f1')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByText('이미지를 넣었어요')).toBeTruthy()
  // 다른 알림을 닫은 뒤에는 넣었다는 문구가 다시 나오지 않는다
  pickImage(new File(['<svg/>'], '도표.svg', { type: 'image/svg+xml' }))
  fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: '닫기' }))
  expect(screen.queryByText('이미지를 넣었어요')).toBeNull()
  // 같은 키로 다시 등록해 이미지가 한 번만 만들어진다
  expect(register.mock.calls[1][2]).toBe(register.mock.calls[0][2])
  expect(prepare).toHaveBeenCalledTimes(1)
})

test('프로젝트 이미지가 아닌 주소는 그리지 않고 이미지를 고르면 설명을 고친다', async () => {
  const onChange = renderWithImages('![팀 사진](/v1/projects/p1/images/f1)\n\n![바깥 사진](https://example.com/a.png)')
  const body = await screen.findByRole('textbox', { name: '노트 내용' })
  // 줄 끝의 보조 요소를 빼고 주소가 있는 이미지만 센다
  await waitFor(() => expect(body.querySelectorAll('img[src]')).toHaveLength(1))
  expect(body.textContent).toContain('이미지를 불러오지 못했어요 바깥 사진')

  // 열리지 않는 이미지는 같은 자리에 대체 블록을 그린다
  fireEvent.error(body.querySelector('img[src]')!)
  expect(body.textContent).toContain('이미지를 불러오지 못했어요 팀 사진')

  const editor = (body as unknown as { editor: Editor }).editor
  act(() => { editor.commands.setNodeSelection(1) })
  const describe = await screen.findByRole('button', { name: '이미지 설명' })
  expect(describe.getAttribute('aria-pressed')).toBe('true')
  vi.spyOn(window, 'prompt').mockReturnValue('발표 팀 사진')
  fireEvent.click(describe)
  await waitFor(() => expect(onChange).toHaveBeenLastCalledWith('![발표 팀 사진](/v1/projects/p1/images/f1)\n\n![바깥 사진](https://example.com/a.png)'))
})

test('붙여 넣은 이미지는 기본 설명으로 올려 넣는다', async () => {
  const ticket = { uploadId: 'u2', uploadUrl: 'https://storage.test/u2', uploadMethod: 'PUT' as const, uploadHeaders: {}, expiresAt: '2999-01-01T00:00:00Z' }
  vi.spyOn(materialsApi, 'prepareUpload').mockResolvedValue(ticket)
  vi.spyOn(materialsApi, 'sendFile').mockResolvedValue()
  vi.spyOn(materialsApi, 'createImage').mockResolvedValue({ fileObjectId: 'f2', url: '/v1/projects/p1/images/f2' })
  const onChange = renderWithImages('')
  const body = await screen.findByRole('textbox', { name: '노트 내용' })
  const file = new File(['png'], 'image.png', { type: 'image/png' })
  fireEvent.paste(body, { clipboardData: { files: [file], types: ['Files'], getData: () => '' } })
  await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(expect.stringContaining('![붙여 넣은 이미지](/v1/projects/p1/images/f2)')))
})

test('등록 응답을 기다리는 동안 취소하거나 다른 이미지를 고르면 늦게 온 이미지는 넣지 않는다', async () => {
  const ticket = { uploadId: 'u3', uploadUrl: 'https://storage.test/u3', uploadMethod: 'PUT' as const, uploadHeaders: {}, expiresAt: '2999-01-01T00:00:00Z' }
  vi.spyOn(materialsApi, 'prepareUpload').mockResolvedValue(ticket)
  vi.spyOn(materialsApi, 'sendFile').mockResolvedValue()
  const late: ((image: { fileObjectId: string; url: string }) => void)[] = []
  vi.spyOn(materialsApi, 'createImage').mockImplementation(() => new Promise((resolve) => { late.push(resolve) }))
  const onChange = renderWithImages('설문 결과')
  const body = await screen.findByRole('textbox', { name: '노트 내용' })
  await waitFor(() => expect(body.textContent).toBe('설문 결과'))

  pickImage(new File(['png'], '첫 사진.png', { type: 'image/png' }))
  await waitFor(() => expect(late).toHaveLength(1))
  fireEvent.click(screen.getByRole('button', { name: '취소' }))
  await act(async () => { late[0]({ fileObjectId: 'f1', url: '/v1/projects/p1/images/f1' }) })

  pickImage(new File(['png'], '둘째 사진.png', { type: 'image/png' }))
  await waitFor(() => expect(late).toHaveLength(2))
  pickImage(new File(['png'], '셋째 사진.png', { type: 'image/png' }))
  await waitFor(() => expect(late).toHaveLength(3))
  await act(async () => { late[1]({ fileObjectId: 'f2', url: '/v1/projects/p1/images/f2' }) })
  await act(async () => { late[2]({ fileObjectId: 'f3', url: '/v1/projects/p1/images/f3' }) })

  await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(expect.stringContaining('![셋째 사진](/v1/projects/p1/images/f3)')))
  expect([...body.querySelectorAll('img[src]')].map((image) => image.getAttribute('src'))).toEqual(['/v1/projects/p1/images/f3'])
})

test('선택 막대는 Esc로 닫아도 고른 글과 편집기 초점을 지키고 표에 걸친 글은 표 모양 그대로 넘긴다', async () => {
  const onAsk = vi.fn()
  render(<MarkdownEditor id="memo" value={'첫 문단\n\n| 항목 | 값 |\n| --- | --- |\n| 속도 | 120 |'} onChange={vi.fn()} onAsk={onAsk} />)
  const body = await screen.findByRole('textbox', { name: '노트 내용' })
  const editor = (body as unknown as { editor: Editor }).editor
  let end = 0
  editor.state.doc.descendants((node, pos) => { if (node.text === '120') end = pos + 3 })
  const bar = () => screen.queryByRole('toolbar', { name: '고른 글' })
  const pick = async (from: number, to: number) => {
    act(() => { editor.chain().focus().setTextSelection({ from, to }).run() })
    return screen.findByRole('button', { name: 'AI에게 묻기' }, { timeout: 2000 })
  }

  // 편집기에서 Esc를 누르면 막대만 닫는다
  await pick(1, 3)
  fireEvent.keyDown(body, { key: 'Escape' })
  await waitFor(() => expect(bar()).toBeNull())
  expect(editor.state.selection.from).toBe(1)
  expect(editor.state.selection.to).toBe(3)
  expect(document.activeElement).toBe(body)

  // 막대 버튼에서 Esc를 누르면 편집기로 돌아간다
  const ask = await pick(1, end)
  ask.focus()
  fireEvent.keyDown(ask, { key: 'Escape' })
  await waitFor(() => expect(bar()).toBeNull())
  expect(document.activeElement).toBe(body)
  expect(editor.state.selection.to).toBe(end)

  // 문단과 표에 걸친 글은 마크다운으로 넘기고 창을 닫으면 편집기로 초점을 돌린다
  const again = await pick(2, end)
  fireEvent.click(again)
  expect(onAsk.mock.calls[0][0]).toMatch(/^ 문단\n+\| 항목 +\| 값 +\|\n\| -+ \| -+ \|\n\| 속도 +\| 120 +\|/)
  again.blur()
  act(() => onAsk.mock.calls[0][1]())
  expect(document.activeElement).toBe(body)
  expect(editor.state.selection.from).toBe(2)
})

test('한 문단 안의 고른 글도 마크다운으로 넘기고 이어진 빈 줄은 하나로 줄이며 창을 닫으면 읽던 자리로 돌아간다', async () => {
  const onAsk = vi.fn()
  const scrollTo = vi.spyOn(window, 'scrollTo')
  render(<MarkdownEditor id="memo" value={'2 \\* 3 \\* 4 snake_case_name'} onChange={vi.fn()} onAsk={onAsk} />)
  const body = await screen.findByRole('textbox', { name: '노트 내용' })
  const editor = (body as unknown as { editor: Editor }).editor
  const ask = async (from: number, to: number) => {
    act(() => { editor.chain().focus().setTextSelection({ from, to }).run() })
    fireEvent.click(await screen.findByRole('button', { name: 'AI에게 묻기' }, { timeout: 2000 }))
    return onAsk.mock.calls.at(-1)!
  }

  // 글자 그대로의 별표는 기울임으로 읽히지 않게 마크다운으로 넘긴다
  const [text] = await ask(1, editor.state.doc.content.size - 1)
  expect(text).toBe('2 \\* 3 \\* 4 snake\\_case\\_name')

  // 빈 문단이 여럿 이어져도 빈 줄 하나로 넘긴다
  act(() => { editor.commands.setContent({ type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: '앞 문단' }] }, { type: 'paragraph' }, { type: 'paragraph' }, { type: 'paragraph' },
    { type: 'paragraph', content: [{ type: 'text', text: '뒤 문단' }] },
  ] }) })
  // 고른 글의 문서 안 높이. 화면 높이는 여기서 스크롤만큼 뺀 값이다
  let docTop = 940
  vi.spyOn(editor.view, 'coordsAtPos').mockImplementation(() => ({ top: docTop - window.scrollY, bottom: 0, left: 0, right: 0 }))
  Object.defineProperty(window, 'scrollY', { value: 640, configurable: true })
  const [gap, back] = await ask(1, editor.state.doc.content.size - 1)
  expect(gap).toBe('앞 문단\n\n뒤 문단')

  // 창이 닫히기 전에 화면이 움직이고 팀원이 위쪽에 200만큼 글을 넣어도 고른 글을 열 때의 화면 높이에 두고 초점은 편집기로 보낸다
  Object.defineProperty(window, 'scrollY', { value: 41, configurable: true })
  docTop = 1140
  act(() => back())
  expect(document.activeElement).toBe(body)
  expect(scrollTo).toHaveBeenLastCalledWith(0, 840)
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true })
})

test('고른 글에 노트를 달고 노트가 달린 글과 노트 사이를 오간다', async () => {
  Element.prototype.scrollIntoView = () => {}
  const comments = commentLink()
  render(<><MarkdownEditor id="memo" value="교내 카페 컵 배출량은 하루 평균 1200개다." onChange={vi.fn()} comments={comments} />
    <p data-note="n1" tabIndex={-1}>남긴 노트</p></>)
  const body = await screen.findByRole('textbox', { name: '노트 내용' })
  const editor = (body as unknown as { editor: Editor }).editor
  const from = editor.state.doc.textContent.indexOf('하루') + 1, to = from + '하루 평균 1200개'.length

  // 글을 고르면 노트 남기기만 보이고 누르면 앞뒤 글과 함께 고른 글을 넘긴다
  act(() => { editor.chain().focus().setTextSelection({ from: from - 1, to }).run() })
  fireEvent.click(await screen.findByRole('button', { name: '노트 남기기' }, { timeout: 2000 }))
  expect(screen.queryByRole('button', { name: 'AI에게 묻기' })).toBeNull()
  const anchor = comments.get().draft!.anchor
  expect(anchor).toEqual({ exact: '하루 평균 1200개', prefix: '교내 카페 컵 배출량은 ', suffix: '다.' })

  // 노트가 달린 글에 커서를 두면 노트로 갈 수 있다
  act(() => comments.set({ draft: undefined, items: [{ id: 'n1', materialId: 'memo', body: '출처', author: { userId: 'u1', name: '민지' }, createdAt: '2026-12-14T00:00:00Z', anchor }] }))
  expect(body.querySelector('[data-comment="n1"]')?.textContent).toBe('하루 평균 1200개')
  act(() => { editor.chain().focus().setTextSelection(from + 2).run() })
  // jsdom에는 화면 배치가 없어 막대가 숨은 것으로 계산된다. 보이는지는 실제 브라우저에서 본다
  fireEvent.click(await screen.findByText('노트 보기', {}, { timeout: 2000 }))
  expect(document.activeElement).toBe(screen.getByText('남긴 노트'))

  // 노트에서 본문의 그 글을 골라 보여 준다
  act(() => { expect(comments.reveal('n1')).toBe(true) })
  expect([editor.state.selection.from, editor.state.selection.to]).toEqual([from, to])
  await waitFor(() => expect(document.activeElement).toBe(body))
  expect(comments.reveal('없는 노트')).toBe(false)
})

test('고른 글의 번호 문단과 주소는 문서와 같게 넘기고 다시 읽어도 같은 문단이다', async () => {
  const onAsk = vi.fn()
  render(<MarkdownEditor id="memo" value="첫 글" onChange={vi.fn()} onAsk={onAsk} />)
  const body = await screen.findByRole('textbox', { name: '노트 내용' })
  const editor = (body as unknown as { editor: Editor }).editor
  const lines = ['3. 결론은 다음과 같다', '- 줄표로 시작', '# 샵으로 시작', '> 꺾쇠로 시작', '주소 https://example.com/a_b/~c?q=x_y 와 snake_case']
  act(() => { editor.commands.setContent({ type: 'doc', content: lines.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })) }) })
  act(() => { editor.chain().focus().setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 }).run() })
  fireEvent.click(await screen.findByRole('button', { name: 'AI에게 묻기' }, { timeout: 2000 }))
  const [text] = onAsk.mock.calls[0]
  expect(text).toBe('3\\. 결론은 다음과 같다\n\n\\- 줄표로 시작\n\n\\# 샵으로 시작\n\n&gt; 꺾쇠로 시작\n\n주소 https://example.com/a_b/~c?q=x_y 와 snake\\_case')
  act(() => { editor.commands.setContent(text, { contentType: 'markdown' }) })
  expect(editor.state.doc.content.content.map((node) => [node.type.name, node.textContent])).toEqual(lines.map((line) => ['paragraph', line]))
})
