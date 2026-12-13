// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider, useParams } from 'react-router'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { materialsApi } from '../../../entities/material/api.ts'
import { elementSaveResultSchema } from '../../../entities/presentation/schema.ts'
import type { EditorSnapshot, Element } from '../../../entities/presentation/schema.ts'
// 병합 셀이 든 표는 이 화면이 그리지 못해 자리 표시 요소로 읽는다
import table from '../../../../contracts/examples/invalid/element-table-merged-cell.json'
import chart from '../../../../contracts/examples/element-chart.json'
import { exampleSnapshot } from '../../../mocks/example.ts'
import { createMockServer } from '../../../mocks/server.ts'
import { ApiError, createApiClient } from '../../../shared/api/client.ts'
import { createEditorSession } from '../session.ts'
import type { EditorSession } from '../session.ts'
import { slideName } from '../describe.ts'
import { SlideEditor } from './SlideEditor.tsx'

// 계약 예제 둘째 슬라이드의 본문 글상자. 화면은 모킹 서버에 붙인 실제 편집 세션으로 그린다
const projectId = exampleSnapshot.projectId
const slideId = '0193a000-0000-7000-8000-0000000000a2'
const bodyId = '0193a000-0000-7000-8000-00000000e005'
const [userA, userB] = exampleSnapshot.members.map((member) => member.userId)

const sessions: EditorSession[] = []

function open(fetchImpl: typeof fetch, saveDelayMs = 10) {
  const session = createEditorSession({
    client: createApiClient(fetchImpl),
    fetchImpl,
    projectId,
    saveDelayMs,
  })
  sessions.push(session)
  session.start()
  return session
}

function Screen({ session, onCreateSample }: { session: EditorSession; onCreateSample?: () => Promise<void> }) {
  const { slideId: current } = useParams()
  return (
    <SlideEditor
      projectId={projectId}
      projectName="팀 과제"
      session={session}
      slideId={current}
      onCreateSample={onCreateSample}
    />
  )
}

function mount(session: EditorSession, onCreateSample?: () => Promise<void>) {
  const router = createMemoryRouter(
    [
      {
        path: '/projects/:projectId/slides/:slideId?',
        element: <Screen session={session} onCreateSample={onCreateSample} />,
      },
      { path: '*', element: <p>다른 화면</p> },
    ],
    { initialEntries: [`/projects/${projectId}/slides/${slideId}`] },
  )
  render(<RouterProvider router={router} />)
  return router
}

// 표 요소와 서식 구간이 든 본문을 더한 스냅샷. 표는 서버가 보내는 계약 모양 그대로 둔다
function seeded(): EditorSnapshot {
  const snapshot = structuredClone(exampleSnapshot)
  const slide = snapshot.presentation!.slides.find((candidate) => candidate.id === slideId)!
  slide.elements.push({ ...table, slideId } as unknown as Element)
  slide.elementIds.push(table.id)
  const text = slide.elements.find((element) => element.id === bodyId)!
  if (text.type === 'text') {
    text.content.ranges = [{ start: 0, end: 2, bold: true }, { start: 3, end: 7, italic: true }]
    Object.assign(text.style, { italic: true, letterSpacing: 0.1 })
  }
  return snapshot
}

function setup(initial = exampleSnapshot) {
  const server = createMockServer(initial)
  const serverText = () => {
    const element = server
      .getDocument()
      .slides.flatMap((slide) => slide.elements)
      .find((candidate) => candidate.id === bodyId)
    return element?.type === 'text' ? element.content.text : undefined
  }
  // 화면을 거치지 않고 저장하는 다른 팀원
  const saveAsTeammate = (value: string) =>
    createApiClient(server.fetchAs(userB)).request(
      `/slides/${slideId}/elements/${bodyId}`,
      elementSaveResultSchema,
      {
        method: 'PATCH',
        idempotencyKey: crypto.randomUUID(),
        body: {
          generation: 1,
          baseVersion: 1,
          editGroupId: crypto.randomUUID(),
          clientMutationId: crypto.randomUUID(),
          patch: { content: { text: value } },
        },
      },
    )
  return { server, serverText, saveAsTeammate }
}

const body = () => screen.findByRole('button', { name: /^텍스트 조사 결과 요약/ })

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})

afterEach(() => {
  for (const session of sessions.splice(0)) session.stop()
  cleanup()
  vi.restoreAllMocks()
})

test('슬라이드 목록과 주소의 슬라이드를 보여 주고 글을 고치면 자동으로 저장한다', async () => {
  const { server, serverText } = setup()
  mount(open(server.fetchAs(userA)))

  expect(await screen.findByRole('heading', { name: '팀 과제' })).toBeTruthy()
  expect(screen.getByText(`팀원 ${exampleSnapshot.members.length}명`)).toBeTruthy()
  const links = screen.getAllByRole('link').filter((link) => link.getAttribute('href')?.includes('/slides/'))
  expect(links).toHaveLength(exampleSnapshot.presentation!.slides.length)
  expect(links[1].getAttribute('aria-current')).toBe('page')
  expect(screen.getByRole('status').textContent).toBe('자동 저장됨')

  fireEvent.doubleClick(await body())
  // 서버와 같은 상한으로 글은 2000자, 글자 크기는 400까지 넣는다
  // 서버 상한을 넘는 입력은 받지 않는다
  typeText('a'.repeat(2001))
  expect(screen.getByRole('textbox', { name: '텍스트 편집' }).textContent).not.toHaveLength(2001)
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: /글자 크기/ }).max).toBe('400')
  typeText('화면에서 고친 본문')
  expect(screen.getByText('수정됨')).toBeTruthy()

  await waitFor(() => expect(serverText()).toBe('화면에서 고친 본문'))
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('자동 저장됨'))
  expect(screen.queryByText('수정됨')).toBeNull()
})

test('키보드로 요소를 고르고 방향키로 옮기면 위치를 저장한다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  const position = () =>
    server.getDocument().slides.flatMap((slide) => slide.elements).find((element) => element.id === bodyId)!.geometry
  const before = { ...position() }

  const target = await body()
  fireEvent.keyDown(target, { key: ' ' })
  expect(target.getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByRole('heading', { name: '텍스트' })).toBeTruthy()
  fireEvent.keyDown(target, { key: 'ArrowRight', shiftKey: true })
  fireEvent.keyDown(target, { key: 'ArrowDown' })

  await waitFor(() => expect(position()).toMatchObject({ x: before.x + 10, y: before.y + 1 }))

  // Enter는 글 수정을 열고 Esc는 닫는다
  fireEvent.keyDown(await body(), { key: 'Enter' })
  const editor = screen.getByRole('textbox', { name: '텍스트 편집' })
  fireEvent.blur(editor)
  expect(screen.queryByRole('textbox', { name: '텍스트 편집' })).toBeNull()
})

test('위치는 입력하는 대로 반영하고 다른 요소를 고르거나 연결이 끊겨도 입력한 값을 저장한다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA), 300))
  const geometry = () =>
    server.getDocument().slides.flatMap((slide) => slide.elements).find((element) => element.id === bodyId)!.geometry

  fireEvent.keyDown(await body(), { key: ' ' })
  const [x, y] = [/^X/, /^Y/].map((name) => screen.getByRole('spinbutton', { name }))
  // 지우는 중인 빈 값은 반영하지 않는다
  fireEvent.change(x, { target: { value: '' } })
  fireEvent.change(x, { target: { value: '321' } })
  await waitFor(() => expect(geometry().x).toBe(321))

  // 입력란을 벗어나지 않고 다른 요소를 고른다
  fireEvent.change(y, { target: { value: '222' } })
  const other = screen.getAllByRole('button', { pressed: false }).find((button) => button.hasAttribute('data-element'))!
  fireEvent.keyDown(other, { key: ' ' })
  await waitFor(() => expect(geometry().y).toBe(222))

  // 입력한 직후 연결이 끊겨도 다시 연결되면 저장한다
  fireEvent.keyDown(await body(), { key: ' ' })
  fireEvent.change(screen.getByRole('spinbutton', { name: /^X/ }), { target: { value: '654' } })
  server.setOffline(true)
  await screen.findByRole('alert')
  expect(geometry().x).toBe(321)
  server.setOffline(false)
  fireEvent.click(screen.getByRole('button', { name: '다시 연결' }))
  await waitFor(() => expect(geometry().x).toBe(654))
})

test('다른 팀원이 먼저 고친 요소는 덮어쓰지 않고 두 내용을 보여 준 뒤 고른 대로 이어 간다', async () => {
  const { server, serverText, saveAsTeammate } = setup()
  // 저장을 기다리는 동안 다른 팀원의 저장이 먼저 도착한다
  mount(open(server.fetchAs(userA), 60000))

  fireEvent.doubleClick(await body())
  typeText('내가 쓰던 본문')
  await saveAsTeammate('팀원이 먼저 저장한 본문')

  const dialog = await screen.findByRole('dialog', { name: '같은 요소가 수정됐어요' })
  expect(dialog.textContent).toContain('서버의 최신 내용: 팀원이 먼저 저장한 본문')
  expect(dialog.textContent).toContain('내가 입력한 내용: 내가 쓰던 본문')
  expect(serverText()).toBe('팀원이 먼저 저장한 본문')
  // 해결하기 전에는 그 요소를 다시 고칠 수 없다
  fireEvent.doubleClick(screen.getByRole('button', { name: /^텍스트 내가 쓰던 본문/ }))
  expect(screen.queryByRole('textbox', { name: '텍스트 편집' })).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: '최신 내용으로 계속' }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '같은 요소가 수정됐어요' })).toBeNull())
  expect(screen.getByRole('button', { name: /^텍스트 팀원이 먼저 저장한 본문/ })).toBeTruthy()
  expect(screen.getByRole('status').textContent).toBe('자동 저장됨')
})

test('연결이 끊기면 안내하고 편집을 막으며 다시 연결하면 이어서 편집한다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  await body()

  server.setOffline(true)
  const banner = await screen.findByRole('alert')
  expect(banner.textContent).toContain('연결이 끊겼어요')
  expect(screen.getByText(/연결이 복구되면 편집할 수 있어요/)).toBeTruthy()
  fireEvent.doubleClick(await body())
  expect(screen.queryByRole('textbox', { name: '텍스트 편집' })).toBeNull()

  server.setOffline(false)
  fireEvent.click(screen.getByRole('button', { name: '다시 연결' }))
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  fireEvent.doubleClick(await body())
  expect(screen.getByRole('textbox', { name: '텍스트 편집' })).toBeTruthy()
})

test('편집 화면을 떠나면 남은 입력을 바로 보내고 막지 않는다', async () => {
  const { server, serverText } = setup()
  const router = mount(open(server.fetchAs(userA), 60000))

  fireEvent.doubleClick(await body())
  typeText('떠나기 직전의 본문')
  await router.navigate('/')

  expect(await screen.findByText('다른 화면')).toBeTruthy()
  await waitFor(() => expect(serverText()).toBe('떠나기 직전의 본문'))
})

test('보내지 못한 입력이 있으면 편집 화면을 떠나기 전에 확인을 받는다', async () => {
  const { server } = setup()
  const router = mount(open(server.fetchAs(userA), 60000))

  fireEvent.doubleClick(await body())
  typeText('아직 보내지 않은 본문')

  // 같은 편집 화면 안의 슬라이드 이동은 막지 않는다
  await router.navigate(`/projects/${projectId}/slides/${exampleSnapshot.presentation!.slides[0].id}`)
  expect(screen.queryByRole('dialog', { name: '저장하지 않은 변경이 있어요' })).toBeNull()

  server.setOffline(true)
  await screen.findByRole('alert')
  void router.navigate('/')
  expect(await screen.findByRole('dialog', { name: '저장하지 않은 변경이 있어요' })).toBeTruthy()
  expect(screen.queryByText('다른 화면')).toBeNull()
})

test('기본 주소의 첫 페이지를 알리고 팀원 이름을 해당 페이지 아래에 표시한다', async () => {
  const { server } = setup()
  const session = open(server.fetchAs(userA))
  const onViewSlide = vi.fn()
  function Page() {
    const { slideId: id } = useParams()
    return <SlideEditor projectId={projectId} projectName="팀 과제" session={session} slideId={id} onViewSlide={onViewSlide}
      slideViewers={[{ userId: userB, name: '팀원 하나', color: '#1971c2', slideId }]} />
  }
  const router = createMemoryRouter([{ path: '/projects/:projectId/slides/:slideId?', element: <Page /> }],
    { initialEntries: [`/projects/${projectId}/slides`] })
  render(<RouterProvider router={router} />)
  const badge = await screen.findByLabelText('팀원 하나, 2페이지 보는 중')
  expect(badge.parentElement?.querySelector('a')?.getAttribute('href')).toBe(`/projects/${projectId}/slides/${slideId}`)
  expect(onViewSlide).toHaveBeenLastCalledWith(exampleSnapshot.presentation!.slideIds[0])
  fireEvent.click(badge.parentElement!.querySelector('a')!)
  await waitFor(() => expect(onViewSlide).toHaveBeenLastCalledWith(slideId))
})

test('아직 문서가 없으면 안내하고 개발 서버에서는 예제 문서를 만들 수 있다', async () => {
  const fetchImpl: typeof fetch = (input) =>
    Promise.resolve(
      String(input).includes('/sync-snapshot')
        ? Response.json({ ...exampleSnapshot, presentation: null })
        : new Response(new ReadableStream()),
    )
  const create = vi.fn(() => Promise.resolve())
  mount(open(fetchImpl), create)

  expect(await screen.findByRole('heading', { name: '아직 만든 PPT가 없어요' })).toBeTruthy()
  expect(screen.getByRole('link', { name: '발표 구성으로 이동' }).getAttribute('href')).toBe(`/projects/${projectId}/outline`)
  fireEvent.click(screen.getByRole('button', { name: '개발용 예제 문서 만들기' }))
  expect(create).toHaveBeenCalledOnce()
})

test('프로젝트에 접근할 수 없게 되면 편집 화면 대신 안내를 보여 준다', async () => {
  const denied: typeof fetch = () =>
    Promise.resolve(
      Response.json(
        { error: { code: 'ACCESS_DENIED', message: '프로젝트 접근 권한이 없어요.', retryable: false }, requestId: 'req_denied' },
        { status: 403 },
      ),
    )
  mount(open(denied))

  expect((await screen.findByRole('alert')).textContent).toContain('이 프로젝트에 더 이상 접근할 수 없어요')
  expect(screen.getByRole('link', { name: '프로젝트 목록으로' })).toBeTruthy()
})

test('슬라이드 목록과 요소 편집 패널 폭을 방향키로 조절하고 범위 안에서 기억한다', async () => {
  localStorage.removeItem('teamplespace.slideListWidth')
  const { server } = setup()
  mount(open(server.fetchAs(userA)))

  const handle = await screen.findByRole('separator', { name: '슬라이드 목록 폭' })
  expect(handle.getAttribute('aria-valuenow')).toBe('144')
  fireEvent.keyDown(handle, { key: 'ArrowRight' })
  expect(handle.getAttribute('aria-valuenow')).toBe('160')
  for (let i = 0; i < 20; i++) fireEvent.keyDown(handle, { key: 'ArrowLeft' })
  expect(handle.getAttribute('aria-valuenow')).toBe('120')
  expect(localStorage.getItem('teamplespace.slideListWidth')).toBe('120')

  // 오른쪽 패널은 왼쪽 방향키로 넓어진다
  localStorage.removeItem('teamplespace.inspectorWidth')
  const panel = screen.getByRole('separator', { name: '요소 편집 패널 폭' })
  expect(panel.getAttribute('aria-valuenow')).toBe('240')
  fireEvent.keyDown(panel, { key: 'ArrowLeft' })
  expect(panel.getAttribute('aria-valuenow')).toBe('256')
  for (let i = 0; i < 20; i++) fireEvent.keyDown(panel, { key: 'ArrowLeft' })
  expect(localStorage.getItem('teamplespace.inspectorWidth')).toBe('420')
})

test('단축키로 요소를 지우고 되돌리고 복제한다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  const live = () => server.getDocument().slides.find((slide) => slide.id === slideId)!.elements

  const target = await body()
  fireEvent.keyDown(target, { key: ' ' })
  fireEvent.keyDown(target, { key: 'Delete' })
  await waitFor(() => expect(live().some((element) => element.id === bodyId)).toBe(false))
  await waitFor(() => expect(screen.queryByRole('button', { name: /^텍스트 조사 결과 요약/ })).toBeNull())
  await waitFor(() => expect(document.activeElement?.hasAttribute('data-element')).toBe(true))

  fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true })
  const restored = await body()
  expect(screen.getByText('되돌렸어요')).toBeTruthy()

  const count = live().length
  fireEvent.keyDown(restored, { key: ' ' })
  fireEvent.keyDown(restored, { key: 'd', code: 'KeyD', metaKey: true })
  await waitFor(() => expect(live()).toHaveLength(count + 1))
  const copy = live().at(-1)!
  expect(copy.geometry.x).toBe(live().find((element) => element.id !== copy.id && element.type === 'text' && element.content.text === '조사 결과 요약')!.geometry.x + 20)
})

test('글을 고치는 중에는 단축키가 입력을 가로채지 않는다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))

  fireEvent.doubleClick(await body())
  const editor = screen.getByRole('textbox', { name: '텍스트 편집' })
  // 되돌리기는 입력창이 직접 받아 요소 조작으로 넘기지 않는다
  fireEvent.keyDown(editor, { key: 'z', code: 'KeyZ', ctrlKey: true })
  for (const init of [{ key: 'Backspace' }, { key: 'Process', keyCode: 229 }]) {
    const event = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true })
    editor.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  }
  expect(server.getDocument().slides.find((slide) => slide.id === slideId)!.elements.some((element) => element.id === bodyId)).toBe(true)
})

test('물음표로 단축키 안내를 열고 Page Up으로 이전 슬라이드로 간다', async () => {
  const { server } = setup()
  const router = mount(open(server.fetchAs(userA)))
  await body()

  fireEvent.keyDown(document.body, { key: '?' })
  expect(await screen.findByRole('heading', { name: '단축키' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '닫기' }))

  fireEvent.keyDown(document.body, { key: 'PageUp' })
  const first = exampleSnapshot.presentation!.slides[0].id
  await waitFor(() => expect(router.state.location.pathname).toBe(`/projects/${projectId}/slides/${first}`))
})

test('Tab으로 옮겨 간 요소를 선택하고 Delete가 그 요소를 지운다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  const live = () => server.getDocument().slides.find((slide) => slide.id === slideId)!.elements.map((element) => element.id)

  const target = await body()
  fireEvent.keyDown(target, { key: ' ' })
  const elements = screen.getAllByRole('button').filter((button) => button.hasAttribute('data-element'))
  const next = elements.find((element) => element !== target)!
  fireEvent.focus(next)
  expect(next.getAttribute('aria-pressed')).toBe('true')
  fireEvent.keyDown(next, { key: 'Delete' })

  const nextId = next.getAttribute('data-element')!
  await waitFor(() => expect(live()).not.toContain(nextId))
  expect(live()).toContain(bodyId)
})

test('도형을 삽입하고 색상과 크기를 저장해 다시 열 수 있다', async () => {
  const { server } = setup()
  const session = open(server.fetchAs(userA))
  mount(session)
  await body()
  fireEvent.change(screen.getByRole('combobox', { name: '추가할 도형' }), { target: { value: 'ellipse' } })
  fireEvent.click(screen.getByRole('button', { name: '도형 추가' }))
  const width = await screen.findByRole('spinbutton', { name: /너비/ })
  const selected = screen.getByRole('button', { name: '도형 타원', pressed: true })
  const id = selected.getAttribute('data-element')!
  const getShape = () => server.getDocument().slides.flatMap((slide) => slide.elements).find((el) => el.id === id)!
  fireEvent.change(width, { target: { value: '0' } })
  fireEvent.blur(width)
  expect(getShape().geometry.width).toBe(200)
  fireEvent.change(width, { target: { value: '310' } })
  fireEvent.change(screen.getByRole('spinbutton', { name: /높이/ }), { target: { value: '80' } })
  fireEvent.change(screen.getByLabelText('채우기 색상'), { target: { value: '#345678' } })
  fireEvent.click(screen.getByLabelText('테두리 없음'))
  await waitFor(() => expect(getShape()).toMatchObject({
    content: { shape: 'ellipse' }, geometry: { width: 310, height: 80 }, style: { fill: '#345678', stroke: null },
  }))
  cleanup()
  session.stop()
  mount(open(server.fetchAs(userA)))
  const reopened = await screen.findAllByRole('button', { name: '도형 타원' })
  fireEvent.keyDown(reopened.find((button) => button.getAttribute('data-element') === id)!, { key: ' ' })
  expect((screen.getByLabelText('채우기 색상') as HTMLInputElement).value).toBe('#345678')
  expect((screen.getByRole('spinbutton', { name: /너비/ }) as HTMLInputElement).value).toBe('310')
})

test('표를 넣고 키보드로 셀을 옮기며 고친 것은 한 단계로 되돌리고 행 넣기와 열 경계 옮기기를 저장한다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  await body()
  fireEvent.change(screen.getByRole('combobox', { name: '표 행 수' }), { target: { value: '2' } })
  fireEvent.change(screen.getByRole('combobox', { name: '표 열 수' }), { target: { value: '2' } })
  fireEvent.click(screen.getByRole('button', { name: '표 추가' }))
  const selected = await screen.findByRole('button', { name: '표 2행 2열', pressed: true })
  const id = selected.getAttribute('data-element')!
  const table = () => server.getDocument().slides.flatMap((slide) => slide.elements).find((el) => el.id === id)! as unknown as
    { content: { cells: { text: string }[][]; columnWidths?: number[]; headerRow?: boolean } }
  await waitFor(() => expect(table().content).toMatchObject({ headerRow: true, cells: [[{ text: '' }, { text: '' }], [{ text: '' }, { text: '' }]] }))

  fireEvent.keyDown(selected, { key: 'Enter' })
  const first = screen.getByRole('textbox', { name: '표 1행 1열 셀 편집' })
  fireEvent.change(first, { target: { value: '이름' } })
  fireEvent.keyDown(first, { key: 'Tab' })
  const second = screen.getByRole('textbox', { name: '표 1행 2열 셀 편집' })
  // 입력창을 눌러도 편집과 선택이 그대로다
  fireEvent.pointerDown(second, { pointerId: 1, button: 0 })
  expect(screen.getByRole('textbox', { name: '표 1행 2열 셀 편집' })).toBe(second)
  fireEvent.change(second, { target: { value: '점수' } })
  fireEvent.change(second, { target: { value: 'a'.repeat(501) } })
  expect((second as HTMLTextAreaElement).value).toBe('점수')
  fireEvent.keyDown(second, { key: 'Escape' })
  await waitFor(() => expect(table().content.cells[0].map((cell) => cell.text)).toEqual(['이름', '점수']))
  undo()
  await waitFor(() => expect(table().content.cells[0].map((cell) => cell.text)).toEqual(['', '']))

  fireEvent.click(screen.getByRole('button', { name: '아래에 행 넣기' }))
  await waitFor(() => expect(table().content.cells).toHaveLength(3))
  fireEvent.keyDown(screen.getByRole('separator', { name: '1열과 2열 경계' }), { key: 'ArrowRight' })
  await waitFor(() => expect(table().content.columnWidths?.[0]).toBeGreaterThan(table().content.columnWidths![1]))
})

test('원 차트를 넣고 패널에서 제목과 값을 고치면 저장하고 편집 한 번씩 되돌린다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  await body()
  fireEvent.change(screen.getByRole('combobox', { name: '추가할 차트' }), { target: { value: 'pie' } })
  fireEvent.click(screen.getByRole('button', { name: '차트 추가' }))
  const selected = await screen.findByRole('button', { name: '차트', pressed: true })
  const id = selected.getAttribute('data-element')!
  const chart = () => server.getDocument().slides.flatMap((slide) => slide.elements).find((el) => el.id === id)!
  await waitFor(() => expect(chart()).toMatchObject({ type: 'chart', content: { kind: 'pie', categories: ['항목 1', '항목 2', '항목 3'] } }))
  expect(document.querySelector(`[data-element="${id}"]`)).toBeTruthy()
  expect(screen.getAllByRole('img', { name: '차트' }).length).toBeGreaterThan(0)

  const title = screen.getByRole('textbox', { name: '차트 제목' })
  fireEvent.change(title, { target: { value: '매출' } })
  fireEvent.blur(title)
  const value = screen.getByRole('textbox', { name: '항목 2 계열 1 값' })
  fireEvent.change(value, { target: { value: '-5' } })
  expect(screen.getByRole('group', { name: '차트' }).textContent).toContain('원 차트의 값은 0 이상이어야 해요')
  fireEvent.change(value, { target: { value: '45' } })
  fireEvent.blur(value)
  await waitFor(() => expect(chart()).toMatchObject({ content: { title: '매출', series: [{ values: [10, 45, 30] }] } }))
  undo()
  await waitFor(() => expect(chart()).toMatchObject({ content: { title: '매출', series: [{ values: [10, 20, 30] }] } }))
  undo()
  await waitFor(() => expect(chart().content).not.toHaveProperty('title'))
})

test('별과 선을 골라 넣고 꼭짓점 수와 끝 화살표, 선 모양을 바꾸면 저장하고 한 단계씩 되돌린다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  await body()
  const shapes = () => server.getDocument().slides.flatMap((slide) => slide.elements).filter((el) => el.type === 'shape' && !el.deletedAt)
  const add = async (kind: string, name: string) => {
    // 실제 브라우저처럼 누른 버튼으로 초점을 옮긴다
    const button = screen.getByRole('button', { name: '도형 추가' })
    fireEvent.change(screen.getByRole('combobox', { name: '추가할 도형' }), { target: { value: kind } })
    button.focus()
    fireEvent.click(button)
    const id = (await screen.findByRole('button', { name, pressed: true })).getAttribute('data-element')!
    return () => shapes().find((el) => el.id === id)
  }
  const star = await add('star', '도형 별')
  const points = screen.getByRole('spinbutton', { name: /꼭짓점/ })
  fireEvent.change(points, { target: { value: '7' } })
  fireEvent.blur(points)
  await waitFor(() => expect(star()).toMatchObject({ content: { shape: 'star', points: 7 }, geometry: { width: 160, height: 160 } }))
  // 계약이 정수라 소수는 반올림해 보낸다
  fireEvent.change(points, { target: { value: '8.6' } })
  fireEvent.blur(points)
  await waitFor(() => expect(star()!.content.points).toBe(9))
  const polygon = await add('polygon', '도형 다각형')
  const sides = screen.getByRole('spinbutton', { name: /변/ })
  fireEvent.change(sides, { target: { value: '6.5' } })
  fireEvent.blur(sides)
  await waitFor(() => expect(polygon()!.content.sides).toBe(7))

  const line = await add('line', '도형 선')
  // 선에는 채우기와 모서리 반경을 두지 않고 그라디언트도 보내지 않는다
  fireEvent.change(await screen.findByRole('combobox', { name: '끝 모양' }), { target: { value: 'arrow' } })
  expect(screen.queryByRole('group', { name: '채우기' })).toBeNull()
  expect(screen.queryByRole('spinbutton', { name: /모서리 반경/ })).toBeNull()
  fireEvent.change(screen.getByRole('combobox', { name: '선 모양' }), { target: { value: 'dot' } })
  await waitFor(() => expect(line()).toMatchObject({ content: { shape: 'line' }, style: { fill: null, lineEnd: 'arrow', strokeDash: 'dot' } }))
  expect(line()!.style).not.toHaveProperty('gradient')

  fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true })
  await waitFor(() => expect([line()!.style.lineEnd, line()!.style.strokeDash ?? 'solid']).toEqual(['arrow', 'solid']))
  fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true })
  await waitFor(() => expect(line()!.style.lineEnd ?? 'none').toBe('none'))
})

test('요소를 고르지 않았을 때 슬라이드 배경을 바꾸면 목록 견본도 같이 바뀌고 한 단계씩 되돌린다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  await body()
  const saved = () => server.getDocument().slides.find((slide) => slide.id === slideId)?.background
  const kind = screen.getByRole('combobox', { name: '배경 종류' })
  fireEvent.change(kind, { target: { value: 'color' } })
  const code = screen.getByRole('textbox', { name: '배경 색상 코드' })
  fireEvent.change(code, { target: { value: '#1C1C1A' } })
  fireEvent.blur(code)
  await waitFor(() => expect(saved()).toEqual({ type: 'color', color: '#1C1C1A' }))
  // 편집 화면과 목록 견본이 같은 그리기를 쓴다
  const swatch = screen.getByRole('link', { current: 'page' }).querySelector('[data-background="color"]') as HTMLElement
  expect(swatch.style.background).toBe('rgb(28, 28, 26)')
  expect(document.querySelectorAll('[data-background="color"]')).toHaveLength(2)

  fireEvent.change(kind, { target: { value: 'gradient' } })
  // 한 글자씩 입력해도 칸을 떠날 때 한 단계로 남는다
  const angle = screen.getByRole('spinbutton', { name: /배경 그라디언트 각도/ })
  fireEvent.change(angle, { target: { value: '4' } })
  fireEvent.change(angle, { target: { value: '45' } })
  fireEvent.blur(angle)
  await waitFor(() => expect(saved()).toEqual({ type: 'gradient', startColor: '#1C1C1A', endColor: '#42618B', angle: 45 }))

  fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true })
  await waitFor(() => expect(saved()).toMatchObject({ type: 'gradient', angle: 90 }))
  fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true })
  await waitFor(() => expect(saved()).toEqual({ type: 'color', color: '#1C1C1A' }))

  // 이미지는 프로젝트 이미지 창에서 고른다
  fireEvent.change(kind, { target: { value: 'image' } })
  expect(await screen.findByRole('dialog', { name: '배경 이미지' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '배경으로 쓰기' })).toBeTruthy()
})

test('배경을 저장하지 못하면 알리고 다시 시도로 저장한다', async () => {
  const { server } = setup()
  const inner = server.fetchAs(userA)
  let fail = true
  const fetchImpl: typeof fetch = (input, init = {}) => {
    if (fail && init.method === 'PATCH' && String(input).endsWith(`/slides/${slideId}`)) {
      fail = false
      return Promise.resolve(Response.json({ error: { code: 'INTERNAL_ERROR', message: '잠시 후 다시 시도해 주세요', retryable: true }, requestId: 'bg' }, { status: 500 }))
    }
    return inner(input, init)
  }
  mount(open(fetchImpl))
  await body()
  fireEvent.change(screen.getByRole('combobox', { name: '배경 종류' }), { target: { value: 'color' } })
  const alert = await screen.findByText('배경을 저장하지 못했어요. 고른 배경은 남아 있어요')
  expect(server.getDocument().slides.find((slide) => slide.id === slideId)?.background).toBeUndefined()
  fireEvent.click(within(alert.parentElement!).getByRole('button', { name: '다시 시도' }))
  await waitFor(() => expect(server.getDocument().slides.find((slide) => slide.id === slideId)?.background).toEqual({ type: 'color', color: '#FFFFFF' }))
  expect(screen.queryByText('배경을 저장하지 못했어요. 고른 배경은 남아 있어요')).toBeNull()
})

test('빈 슬라이드에 사각형을 추가하고 서식 수정과 삽입을 차례로 되돌린다', async () => {
  const snapshot = structuredClone(exampleSnapshot)
  const blank = snapshot.presentation!.slides.find((entry) => entry.id === slideId)!
  blank.elements = []
  blank.elementIds = []
  const server = createMockServer(snapshot)
  const elements = () => server.getDocument().slides.find((entry) => entry.id === slideId)!.elements
  mount(open(server.fetchAs(userA)))

  fireEvent.click(await screen.findByRole('button', { name: '도형 추가' }))
  await screen.findByRole('button', { name: '도형 사각형', pressed: true })
  const original = structuredClone(elements()[0])
  fireEvent.change(screen.getByLabelText('채우기 색상'), { target: { value: '#cc9966' } })
  await waitFor(() => expect(elements()[0].style).toMatchObject({ fill: '#cc9966' }))
  function undo() {
    fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true })
  }
  undo()
  await waitFor(() => expect(elements()[0].style).toEqual(original.style))
  undo()
  await waitFor(() => expect(elements()).toHaveLength(0))
  fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true, shiftKey: true })
  await waitFor(() => expect(elements()).toHaveLength(1))
  expect(elements()[0]).toMatchObject({ content: original.content, geometry: original.geometry, style: original.style })
})

test('박스 그라디언트와 반경을 저장하고 다시 열어 단색과 투명 채우기로 전환한다', async () => {
  const { server } = setup()
  const session = open(server.fetchAs(userA))
  mount(session)
  fireEvent.click(await screen.findByRole('button', { name: '도형 추가' }))
  const hit = await screen.findByRole('button', { name: '도형 사각형', pressed: true })
  const id = hit.getAttribute('data-element')
  const saved = () => server.getDocument().slides.flatMap((entry) => entry.elements).find((el) => el.id === id)!.style
  fireEvent.change(screen.getByLabelText('채우기 방식'), { target: { value: 'gradient' } })
  fireEvent.change(screen.getByLabelText('시작 색상 코드'), { target: { value: 'FF8040' } })
  fireEvent.change(screen.getByLabelText('끝 색상 코드'), { target: { value: '#003366' } })
  const angle = screen.getByRole('spinbutton', { name: /그라디언트 각도/ })
  fireEvent.change(angle, { target: { value: '370' } })
  fireEvent.blur(angle)
  expect((angle as HTMLInputElement).value).toBe('90')
  fireEvent.change(angle, { target: { value: '45' } })
  fireEvent.change(screen.getByRole('spinbutton', { name: /모서리 반경/ }), { target: { value: '26' } })
  await waitFor(() => expect(saved()).toMatchObject({ fill: '#FF8040', cornerRadius: 26,
    gradient: { startColor: '#FF8040', endColor: '#003366', angle: 45 } }))

  cleanup()
  session.stop()
  mount(open(server.fetchAs(userA)))
  const hits = await screen.findAllByRole('button', { name: '도형 사각형' })
  fireEvent.focus(hits.find((element) => element.getAttribute('data-element') === id)!)
  expect((screen.getByLabelText('끝 색상 코드') as HTMLInputElement).value).toBe('#003366')
  const gradient = document.querySelector('linearGradient')!
  expect(gradient.getAttribute('gradientUnits')).toBe('userSpaceOnUse')
  expect(Number(gradient.getAttribute('x2'))).toBeGreaterThan(Number(gradient.getAttribute('x1')))
  expect(Number(gradient.getAttribute('y2'))).toBeLessThan(Number(gradient.getAttribute('y1')))
  const rectangle = document.querySelector(`rect[fill="url(#${gradient.id})"]`)
  // 저장한 반경은 바깥 가장자리 기준이라 외곽선은 굵기 2의 절반만큼 작은 반경으로 긋는다
  expect(rectangle?.getAttribute('rx')).toBe('25')

  fireEvent.change(screen.getByLabelText('채우기 방식'), { target: { value: 'solid' } })
  await waitFor(() => expect(saved()).not.toHaveProperty('gradient'))
  expect(saved()).toMatchObject({ fill: '#FF8040', cornerRadius: 26 })
  fireEvent.change(screen.getByLabelText('채우기 방식'), { target: { value: 'none' } })
  await waitFor(() => expect(saved()).toMatchObject({ fill: null, cornerRadius: 26 }))
})

// 프로젝트 이미지 목록은 대역으로 주고 요소 추가와 삭제는 모킹 서버에 보낸다
// 서식 막대와 요소 메뉴
const fontId = 'd0429274-32ac-4c66-9447-186e94406e0d'
const styleOf = (server: ReturnType<typeof setup>['server'], id = bodyId) =>
  (server.getDocument().slides.flatMap((slide) => slide.elements).find((element) => element.id === id) as Extract<Element, { type: 'text' }>).style
const undo = () => fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true })

test('글상자를 고르면 서식 막대에서 글꼴, 굵기, 정렬, 줄 간격을 바꾸고 하나씩 되돌린다', async () => {
  const { server } = setup()
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const path = String(input)
    if (path === '/v1/templates') return Response.json({ items: [], allowedFonts: ['Pretendard', 'Noto Sans KR'], projectFontsEnabled: true })
    if (path === `/v1/projects/${projectId}/design-fonts`) return Response.json({ items: [{
      id: fontId, fileName: '팀 폰트.ttf', format: 'ttf', sizeBytes: 4, contentUrl: `/v1/projects/${projectId}/design-fonts/${fontId}/content` }] })
    return new Response(null, { status: 404 })
  })
  mount(open(server.fetchAs(userA)))
  fireEvent.keyDown(await body(), { key: ' ' })
  const format = screen.getByRole('group', { name: '서식' })
  // 디자인 설정과 같은 기본 글꼴과 프로젝트 글꼴을 고른다
  await within(format).findByRole('option', { name: '팀 폰트' })
  expect(within(format).getAllByRole('option').map((option) => option.textContent).slice(0, 3)).toEqual(['Pretendard', 'Noto Sans KR', '팀 폰트'])
  fireEvent.change(within(format).getByRole('combobox', { name: '글꼴' }), { target: { value: `ProjectFont-${fontId}` } })
  fireEvent.change(within(format).getByRole('combobox', { name: '굵기' }), { target: { value: '400' } })
  fireEvent.click(within(format).getByRole('button', { name: '가운데' }))
  fireEvent.change(within(format).getByRole('combobox', { name: '줄 간격' }), { target: { value: '2' } })
  await waitFor(() => expect(styleOf(server)).toMatchObject({ fontFamily: `ProjectFont-${fontId}`, fontWeight: 400, align: 'center', lineHeight: 2 }))
  expect(within(format).getByRole('button', { name: '가운데' }).getAttribute('aria-pressed')).toBe('true')
  // 정보 영역에는 겹치는 서식을 두지 않는다
  const inspector = screen.getByRole('complementary', { name: '요소 정보' })
  expect(within(inspector).queryByRole('spinbutton', { name: /글자 크기/ })).toBeNull()
  expect(within(inspector).getByRole('spinbutton', { name: /^X/ })).toBeTruthy()

  // 고른 값마다 되돌리기 한 단계다
  undo()
  await waitFor(() => expect(styleOf(server)).toMatchObject({ align: 'center', lineHeight: 1.2 }))
  undo()
  await waitFor(() => expect(styleOf(server)).toMatchObject({ fontWeight: 400, align: 'left' }))
  undo()
  await waitFor(() => expect(styleOf(server)).toMatchObject({ fontFamily: `ProjectFont-${fontId}`, fontWeight: 700 }))
  undo()
  await waitFor(() => expect(styleOf(server).fontFamily).toBe('Pretendard'))
})

test('글상자에 기울임, 목록, 세로 정렬, 자간을 주면 줄마다 표식을 그리고 하나씩 되돌린다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  fireEvent.keyDown(await body(), { key: ' ' })
  const format = screen.getByRole('group', { name: '서식' })
  fireEvent.click(within(format).getByRole('button', { name: '기울임' }))
  fireEvent.change(within(format).getByRole('combobox', { name: '목록' }), { target: { value: 'bullet' } })
  fireEvent.change(within(format).getByRole('combobox', { name: '세로 정렬' }), { target: { value: 'middle' } })
  fireEvent.change(within(format).getByRole('combobox', { name: '자간' }), { target: { value: '0.1' } })
  await waitFor(() => expect(styleOf(server)).toMatchObject({ italic: true, list: 'bullet', verticalAlign: 'middle', letterSpacing: 0.1 }))
  expect(within(format).getByRole('button', { name: '기울임' }).getAttribute('aria-pressed')).toBe('true')
  // 높이를 재는 숨은 칸은 빼고 슬라이드에 그린 표식만 센다
  const markers = () => screen.queryAllByText('\u2022').filter((node) => !node.closest('[aria-hidden="true"]'))
  expect(markers().length).toBeGreaterThan(0)

  undo()
  await waitFor(() => expect(styleOf(server).letterSpacing).toBeUndefined())
  expect(styleOf(server).verticalAlign).toBe('middle')
  undo()
  await waitFor(() => expect(styleOf(server).verticalAlign).toBeUndefined())
  undo()
  await waitFor(() => expect(styleOf(server).list).toBeUndefined())
  await waitFor(() => expect(markers()).toHaveLength(0))
  undo()
  await waitFor(() => expect(styleOf(server).italic).toBeUndefined())
})

test('선택을 바꾸면 서식 막대가 요소 종류에 맞게 바뀐다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  const format = () => screen.getByRole('group', { name: '서식' })
  fireEvent.keyDown(await body(), { key: ' ' })
  expect(within(format()).getByRole('combobox', { name: '글꼴' })).toBeTruthy()
  fireEvent.keyDown(screen.getAllByRole('button', { name: '도형 사각형' }).at(-1)!, { key: ' ' })
  expect(within(format()).queryByRole('combobox', { name: '글꼴' })).toBeNull()
  expect(within(format()).getByRole('combobox', { name: '채우기 방식' })).toBeTruthy()
  expect(within(format()).getByRole('spinbutton', { name: /모서리 반경/ })).toBeTruthy()
  fireEvent.keyDown(screen.getAllByRole('button', { name: /^이미지/ }).find((button) => button.dataset.element)!, { key: ' ' })
  expect(within(format()).getByRole('button', { name: '이미지 바꾸기' })).toBeTruthy()
  expect(within(format()).getByRole('textbox', { name: '대체 텍스트' })).toBeTruthy()
  fireEvent.keyDown(document.body, { key: 'Escape' })
  await waitFor(() => expect(within(format()).queryAllByRole('button')).toEqual([]))
  expect(format().textContent).toBe('요소를 고르면 여기에서 서식을 바꿀 수 있어요')
})

test('잠근 요소는 눌러도 고르지 않고 서식이 막히며 요소 정보에서 풀면 되돌리기 한 단계로 다시 잠긴다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  const target = await body()
  target.focus()
  fireEvent.pointerDown(target, { button: 2 })
  fireEvent.contextMenu(target)
  await screen.findByRole('menu', { name: '요소 메뉴' })
  fireEvent.click(screen.getByRole('menuitem', { name: /^잠그기/ }))
  await waitFor(() => expect(styleOf(server).locked).toBe(true))
  const format = screen.getByRole('group', { name: '서식' })
  expect(within(format).getByRole('combobox', { name: '글꼴' })).toHaveProperty('disabled', true)

  // 왼쪽으로 누르면 고르지 않고 선택이 풀린다
  fireEvent.keyDown(document.body, { key: 'Escape' })
  fireEvent.pointerDown(target, { button: 0 })
  fireEvent.pointerUp(target, { button: 0 })
  await waitFor(() => expect(within(format).queryAllByRole('combobox')).toEqual([]))

  // 키보드로 골라 요소 정보에서 푼다
  fireEvent.keyDown(target, { key: ' ' })
  const lock = await screen.findByRole('checkbox', { name: '잠그기' })
  expect(lock).toHaveProperty('checked', true)
  fireEvent.click(lock)
  await waitFor(() => expect(styleOf(server).locked).toBe(false))
  undo()
  await waitFor(() => expect(styleOf(server).locked).toBe(true))
})

test('고른 요소를 단축키로 묶으면 하나만 골라도 묶음째 골라지고 풀기와 되돌리기가 한 단계씩이다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  const target = await body()
  const live = () => server.getDocument().slides.find((slide) => slide.id === slideId)!.elements.filter((element) => !element.deletedAt)
  const groupIds = () => new Set(live().map((element) => (element.style as { groupId?: string }).groupId))
  const count = live().length
  fireEvent.keyDown(document.body, { key: 'a', code: 'KeyA', ctrlKey: true })
  fireEvent.keyDown(document.body, { key: 'g', code: 'KeyG', ctrlKey: true })
  await waitFor(() => expect([...groupIds()]).toEqual([expect.any(String)]))

  fireEvent.keyDown(document.body, { key: 'Escape' })
  target.focus()
  fireEvent.keyDown(target, { key: ' ' })
  expect(await screen.findByRole('heading', { name: `요소 ${count}개 선택` })).toBeTruthy()

  fireEvent.keyDown(document.body, { key: 'g', code: 'KeyG', ctrlKey: true, shiftKey: true })
  await waitFor(() => expect([...groupIds()]).toEqual([undefined]))
  undo()
  await waitFor(() => expect([...groupIds()]).toEqual([expect.any(String)]))
  undo()
  await waitFor(() => expect([...groupIds()]).toEqual([undefined]))
})

test('묶음 안 글상자를 다 고치면 묶음을 다시 고르고 다른 요소에서 Tab으로 묶음에 와 Shift Enter로 더한다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  const target = await body()
  const hit = (id: string) => document.querySelector<HTMLElement>(`[data-element="${id}"]`)!
  const live = server.getDocument().slides.find((slide) => slide.id === slideId)!.elements.filter((element) => !element.deletedAt)
  const [other, single] = live.filter((element) => element.id !== bodyId && element.type !== 'unknown').map((element) => element.id)
  // 본문과 다른 요소 하나를 묶는다
  target.focus()
  fireEvent.keyDown(target, { key: ' ' })
  hit(other).focus()
  fireEvent.keyDown(hit(other), { key: 'Enter', shiftKey: true })
  fireEvent.keyDown(document.body, { key: 'g', code: 'KeyG', ctrlKey: true })
  await waitFor(() => expect(styleOf(server).groupId).toBeTruthy())

  // 본문만 열어 고치고 Esc로 끝내면 묶음 둘을 다시 고른다
  fireEvent.keyDown(target, { key: 'Enter' })
  const editor = await screen.findByRole('textbox', { name: '텍스트 편집' })
  fireEvent.keyDown(editor, { key: 'Escape' })
  expect(await screen.findByRole('heading', { name: '요소 2개 선택' })).toBeTruthy()

  // 묶이지 않은 요소를 고른 뒤 Tab으로 묶음에 와 Shift Enter로 더하면 셋이 된다
  fireEvent.keyDown(document.body, { key: 'Escape' })
  hit(single).focus()
  fireEvent.keyDown(hit(single), { key: ' ' })
  target.focus()
  fireEvent.keyDown(target, { key: 'Enter', shiftKey: true })
  expect(await screen.findByRole('heading', { name: '요소 3개 선택' })).toBeTruthy()
})

test('요소를 우클릭하거나 메뉴 키로 메뉴를 열고 방향키로 오가며 닫으면 연 곳으로 돌아간다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  const count = () => server.getDocument().slides.find((slide) => slide.id === slideId)!.elements.filter((element) => !element.deletedAt).length
  const before = count()
  const target = await body()
  target.focus()
  fireEvent.pointerDown(target, { button: 2 })
  fireEvent.contextMenu(target)
  const menu = await screen.findByRole('menu', { name: '요소 메뉴' })
  expect(document.activeElement?.textContent).toMatch(/^잘라내기/)
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
  expect(document.activeElement?.textContent).toMatch(/^복사/)
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })
  expect(document.activeElement?.textContent).toMatch(/^잠그기/)
  // Esc는 메뉴만 닫고 선택은 그대로 둔다
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()
  expect(document.activeElement).toBe(target)
  expect(target.getAttribute('aria-pressed')).toBe('true')
  expect(menu.isConnected).toBe(false)

  // Shift F10으로 열어 복사하고 다시 열어 붙여넣는다
  fireEvent.keyDown(target, { key: 'F10', shiftKey: true })
  fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /^복사/ }))
  expect(await screen.findByText('복사했어요')).toBeTruthy()
  fireEvent.keyDown(target, { key: 'ContextMenu' })
  fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /^붙여넣기/ }))
  await waitFor(() => expect(count()).toBe(before + 1))

  // 더 보기로 연 메뉴는 Esc로 닫으면 더 보기로 돌아간다
  const more = screen.getByRole('button', { name: '더 보기' })
  fireEvent.click(more)
  expect(more.getAttribute('aria-expanded')).toBe('true')
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(document.activeElement).toBe(more)
  expect(more.getAttribute('aria-expanded')).toBe('false')

  // 빈 곳을 우클릭하면 선택을 풀고 붙여넣기만 쓸 수 있다
  const stage = document.querySelector('[data-element]')!.closest('[class*="stageArea"]')!.firstElementChild!
  fireEvent.pointerDown(stage, { button: 2 })
  fireEvent.contextMenu(stage)
  const empty = await screen.findByRole('menu')
  expect(within(empty).getAllByRole('menuitem').filter((item) => !(item as HTMLButtonElement).disabled).map((item) => item.textContent)).toEqual([expect.stringMatching(/^붙여넣기/)])
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })

  // 무대 바깥 여백을 우클릭해도 선택을 푼다
  fireEvent.keyDown(target, { key: ' ' })
  expect(target.getAttribute('aria-pressed')).toBe('true')
  fireEvent.contextMenu(stage.parentElement!)
  const margin = await screen.findByRole('menu')
  expect(within(margin).getAllByRole('menuitem').filter((item) => !(item as HTMLButtonElement).disabled).map((item) => item.textContent)).toEqual([expect.stringMatching(/^붙여넣기/)])
  expect(target.getAttribute('aria-pressed')).toBe('false')
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })

  // 여러 요소 중 하나나 손잡이를 우클릭해도 선택이 그대로다
  fireEvent.keyDown(target, { key: ' ' })
  const other = screen.getAllByRole('button', { pressed: false }).find((button) => button.dataset.element)!
  fireEvent.keyDown(other, { key: 'Enter', shiftKey: true })
  for (const spot of [other, document.querySelector<HTMLElement>('[data-transform] button')!]) {
    fireEvent.pointerDown(spot, { button: 2 })
    fireEvent.contextMenu(spot)
    await screen.findByRole('menu')
    expect([target, other].map((button) => button.getAttribute('aria-pressed'))).toEqual(['true', 'true'])
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  }

  // 연결이 끊긴 동안에는 복사만 쓸 수 있고 서식도 바꿀 수 없다
  fireEvent.keyDown(target, { key: ' ' })
  server.setOffline(true)
  await screen.findByRole('alert')
  expect((within(screen.getByRole('group', { name: '서식' })).getByRole('combobox', { name: '글꼴' }) as HTMLSelectElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '더 보기' }))
  const offline = await screen.findByRole('menu')
  expect(within(offline).getAllByRole('menuitem').filter((item) => !(item as HTMLButtonElement).disabled).map((item) => item.textContent)).toEqual([expect.stringMatching(/^복사/)])
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })

  // 쓸 수 있는 항목이 없어도 메뉴로 포커스를 옮겨 Esc로 닫는다
  fireEvent.pointerDown(stage, { button: 2 })
  fireEvent.contextMenu(stage)
  const none = await screen.findByRole('menu')
  expect(within(none).getAllByRole('menuitem').every((item) => (item as HTMLButtonElement).disabled)).toBe(true)
  expect(document.activeElement).toBe(none)
  fireEvent.keyDown(none, { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()
})

const imageUrl = (id: string) => `/v1/projects/${projectId}/images/${id}`
const projectImages = ['f3', 'f2'].map((id) => ({
  fileObjectId: `0193a000-0000-7000-8000-0000000000${id}`, url: imageUrl(`0193a000-0000-7000-8000-0000000000${id}`),
  fileName: id === 'f3' ? '설문 결과.png' : '팀 사진.jpg', mimeType: 'image/png', sizeBytes: 1000, createdAt: '2026-12-12T09:00:00Z', materialId: null,
}))

test('이미지를 키보드로 자르고 다시 들어가 영역을 옮겨 적용하면 저장하고 한 단계씩 되돌리며 취소와 자르기 지우기를 받는다', async () => {
  vi.spyOn(materialsApi, 'images').mockResolvedValue({ items: projectImages, nextCursor: null })
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  await body()
  fireEvent.click(screen.getByRole('button', { name: '이미지 추가' }))
  fireEvent.click(await screen.findByRole('button', { name: '팀 사진.jpg' }))
  fireEvent.click(await screen.findByRole('button', { name: '슬라이드에 넣기' }))
  await screen.findByText('이미지를 추가했어요')
  const image = () => server.getDocument().slides.flatMap((slide) => slide.elements)
    .find((el) => el.type === 'image' && el.content.fileObjectId === projectImages[1].fileObjectId)!
  const startCrop = async () => {
    // 적용이나 취소 뒤 초점이 요소로 돌아오는 프레임이 지난 다음에 다시 들어간다
    await waitFor(() => expect(document.activeElement?.hasAttribute('data-element')).toBe(true))
    await new Promise((resolve) => setTimeout(resolve, 60))
    fireEvent.click(screen.getByRole('button', { name: '자르기' }))
    const frame = await screen.findByRole('group', { name: /자르기 영역/ })
    await waitFor(() => expect(document.activeElement).toBe(frame))
    return frame
  }
  expect(image().geometry).toMatchObject({ x: 352, y: 144, width: 576, height: 432 })

  // 오른쪽 아래 손잡이를 키보드로 줄이고 Enter로 적용한다. 그림은 제자리에 남아 상자만 줄어든다
  await startCrop()
  const handle = screen.getByRole('button', { name: '오른쪽 아래 자르기 조절' })
  handle.focus()
  fireEvent.keyDown(handle, { key: 'ArrowLeft', shiftKey: true })
  fireEvent.keyDown(handle, { key: 'ArrowUp', shiftKey: true })
  fireEvent.keyDown(handle, { key: 'Enter' })
  await waitFor(() => expect(image().geometry).toMatchObject({ x: 352, y: 144, width: 566, height: 422 }))
  expect((image().content as { crop?: { x: number; y: number; width: number; height: number } }).crop).toEqual({ x: 0, y: 0, width: 0.982639, height: 0.976852 })

  // 다시 들어가면 원본 전체와 지금 영역이 보이고 영역을 옮길 수 있다
  const frame = await startCrop()
  expect(document.querySelectorAll('[data-crop-frame] img, [data-transform="crop"] img')).toHaveLength(2)
  fireEvent.keyDown(frame, { key: 'ArrowRight', shiftKey: true })
  fireEvent.keyDown(frame, { key: 'Enter' })
  await waitFor(() => expect(image().geometry).toMatchObject({ x: 362, width: 566, height: 422 }))
  expect((image().content as { crop: { x: number } }).crop.x).toBeCloseTo(0.017361, 6)

  // 취소는 바꾸기 전으로 돌아간다
  const cancelled = await startCrop()
  fireEvent.keyDown(cancelled, { key: 'ArrowLeft', shiftKey: true })
  fireEvent.keyDown(cancelled, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('group', { name: /자르기 영역/ })).toBeNull())
  expect(image().geometry).toMatchObject({ x: 362, width: 566 })

  // 되돌리기는 자르기 한 번씩이다
  fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true })
  await waitFor(() => expect(image().geometry).toMatchObject({ x: 352, width: 566, height: 422 }))

  // 자르기 지우기는 원본 전체로 돌린다
  fireEvent.click(await screen.findByRole('button', { name: '자르기 지우기' }))
  await waitFor(() => expect(image().geometry).toMatchObject({ x: 352, y: 144, width: 576, height: 432 }))
  expect(image().content).not.toHaveProperty('crop')
  expect(screen.queryByRole('button', { name: '자르기 지우기' })).toBeNull()

  // 좌우로 뒤집으면 화면의 오른쪽 손잡이가 원본의 왼쪽 가장자리다. 화면에서 왼쪽 위치는 그대로 두고 오른쪽을 줄인다
  fireEvent.click(screen.getByRole('button', { name: '좌우 뒤집기' }))
  await waitFor(() => expect(image().style).toMatchObject({ flipX: true }))
  await startCrop()
  const mirrored = screen.getByRole('button', { name: '오른쪽 아래 자르기 조절' })
  mirrored.focus()
  fireEvent.keyDown(mirrored, { key: 'ArrowLeft', shiftKey: true })
  fireEvent.keyDown(mirrored, { key: 'Enter' })
  await waitFor(() => expect(image().geometry).toMatchObject({ x: 352, y: 144, width: 566, height: 432 }))
  expect((image().content as { crop: { x: number; width: number } }).crop.x).toBeCloseTo(0.017361, 6)
  expect((image().content as { crop: { x: number; width: number } }).crop.width).toBeCloseTo(0.982639, 6)
})

test('프로젝트 이미지를 골라 넣고 대체 텍스트와 비율을 지킨 크기를 저장한 뒤 바꾸고 지운다', async () => {
  vi.spyOn(materialsApi, 'images').mockResolvedValue({ items: projectImages, nextCursor: null })
  const { server } = setup()
  const posted: unknown[] = []
  const inner = server.fetchAs(userA)
  const session = open(async (input, init = {}) => {
    if (init.method === 'POST' && String(input).includes('/elements')) posted.push(JSON.parse(String(init.body)))
    return inner(input, init)
  })
  mount(session)
  await body()
  const images = () => server.getDocument().slides.flatMap((slide) => slide.elements).filter((el) => el.type === 'image')
  const before = images().length

  fireEvent.click(screen.getByRole('button', { name: '이미지 추가' }))
  const insertButton = await screen.findByRole('button', { name: '슬라이드에 넣기' })
  expect(insertButton.hasAttribute('disabled')).toBe(true)
  fireEvent.click(await screen.findByRole('button', { name: '팀 사진.jpg' }))
  expect(screen.getByRole('button', { name: '팀 사진.jpg', pressed: true })).toBeTruthy()
  fireEvent.click(insertButton)
  expect(await screen.findByText('이미지를 추가했어요')).toBeTruthy()
  expect(screen.queryByRole('dialog')).toBeNull()
  // 크기를 읽지 못하면 4:3으로 보고 높이 60% 안에 맞춘다. 받기 주소와 근거 자료는 서버가 정한다
  expect(posted.at(-1)).toMatchObject({ element: { type: 'image', content: { fileObjectId: projectImages[1].fileObjectId, alt: '팀 사진' } } })
  const added = images().find((el) => el.content.fileObjectId === projectImages[1].fileObjectId)!
  expect(added.geometry).toMatchObject({ x: 352, y: 144, width: 576, height: 432 })
  expect(added.content).toMatchObject({ url: projectImages[1].url, materialId: null })
  expect(screen.getByRole('button', { name: '이미지 팀 사진', pressed: true })).toBeTruthy()

  const alt = screen.getByRole('textbox', { name: '대체 텍스트' })
  fireEvent.change(alt, { target: { value: '' } })
  expect(screen.getByText('대체 텍스트가 비어 있어요')).toBeTruthy()
  // 고치는 동안에도 이미지를 계속 그린다
  expect(document.querySelector(`img[src="${projectImages[1].url}"]`)).toBeTruthy()
  fireEvent.change(alt, { target: { value: '팀원 단체 사진' } })
  fireEvent.blur(alt)
  fireEvent.change(screen.getByRole('spinbutton', { name: /너비/ }), { target: { value: '300' } })
  await waitFor(() => expect(images().find((el) => el.id === added.id)).toMatchObject({
    content: { alt: '팀원 단체 사진' }, geometry: { width: 300, height: 225 },
  }))

  // 같은 자리와 크기, 겹침 순서로 새 이미지를 놓은 뒤 원래 이미지를 지운다
  fireEvent.click(screen.getByRole('button', { name: '이미지 바꾸기' }))
  expect(await screen.findByRole('heading', { name: '이미지 바꾸기' })).toBeTruthy()
  fireEvent.click(await screen.findByRole('button', { name: '설문 결과.png' }))
  fireEvent.click(screen.getByRole('button', { name: '바꾸기' }))
  expect(await screen.findByText('이미지를 바꿨어요')).toBeTruthy()
  const placedGeometry = images().find((el) => el.id === added.id)?.geometry
  await waitFor(() => expect(images().some((el) => el.id === added.id)).toBe(false))
  const replaced = images().find((el) => el.content.fileObjectId === projectImages[0].fileObjectId)!
  expect(replaced.geometry).toMatchObject({ x: 352, y: 144, width: 300, height: 225, z: placedGeometry?.z ?? replaced.geometry.z })
  expect(replaced.content.alt).toBe('설문 결과')

  fireEvent.keyDown(screen.getByRole('button', { name: '이미지 설문 결과', pressed: true }), { key: 'Delete' })
  await waitFor(() => expect(images()).toHaveLength(before))
})

test('근거 자료에서 넣은 이미지는 자료를 잇고 지운 자료와 받지 못한 이미지를 알린다', async () => {
  const snapshot = structuredClone(exampleSnapshot)
  const slide = snapshot.presentation!.slides.find((entry) => entry.id === slideId)!
  const image = slide.elements.find((el) => el.type === 'image')!
  if (image.type === 'image') image.content.materialId = '0193a000-0000-7000-8000-0000000000b1'
  const get = vi.spyOn(materialsApi, 'get').mockResolvedValueOnce({ title: '대학생 협업 실태 조사 보고서' } as Awaited<ReturnType<typeof materialsApi.get>>)
  const server = createMockServer(snapshot)
  mount(open(server.fetchAs(userA)))
  const view = await screen.findByRole('button', { name: /^이미지 협업 단계별/ })
  fireEvent.keyDown(view, { key: ' ' })
  const link = await screen.findByRole('link', { name: '대학생 협업 실태 조사 보고서' })
  expect(link.getAttribute('href')).toBe(`/projects/${projectId}/materials?material=0193a000-0000-7000-8000-0000000000b1`)
  expect(get).toHaveBeenCalledWith('0193a000-0000-7000-8000-0000000000b1', expect.any(AbortSignal))

  // 받지 못한 이미지는 같은 자리에 안내를 그린다
  fireEvent.error(document.querySelector('img[alt="협업 단계별 소요 시간 막대 그래프"]')!)
  expect(await screen.findByText('이미지를 불러오지 못했어요')).toBeTruthy()

  cleanup()
  get.mockRejectedValueOnce(new ApiError(410, { error: { code: 'MATERIAL_DELETED', message: '삭제된 자료예요', retryable: false }, requestId: 'r1' }))
  mount(open(server.fetchAs(userA)))
  fireEvent.keyDown(await screen.findByRole('button', { name: /^이미지 협업 단계별/ }), { key: ' ' })
  expect(await screen.findByText('삭제된 자료')).toBeTruthy()
})

test('저장 단축키는 서버가 저장을 확인한 뒤에 저장했어요를 알린다', async () => {
  const { server, serverText } = setup()
  let release = () => {}
  const gate = new Promise<void>((resolve) => { release = resolve })
  const inner = server.fetchAs(userA)
  // 요소 저장 응답만 늦춘다
  const slow: typeof fetch = (input, init) => init?.method === 'PATCH' ? gate.then(() => inner(input, init)) : inner(input, init)
  mount(open(slow))
  fireEvent.doubleClick(await body())
  typeText('바로 저장한 본문')
  fireEvent.keyDown(document.body, { key: 's', code: 'KeyS', ctrlKey: true })
  expect(await screen.findByText('저장하고 있어요')).toBeTruthy()
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(screen.queryByText('저장했어요')).toBeNull()
  release()
  expect(await screen.findByText('저장했어요')).toBeTruthy()
  expect(serverText()).toBe('바로 저장한 본문')
})

test('글을 입력하는 중에도 저장 단축키를 받고 실패 안내는 다시 저장되면 지운다', async () => {
  const { server, serverText } = setup()
  let failing = true
  const inner = server.fetchAs(userA)
  const flaky: typeof fetch = (input, init) => failing && init?.method === 'PATCH'
    ? Promise.resolve(Response.json({ error: { code: 'INTERNAL_ERROR', message: '서버 오류', retryable: false }, requestId: 'r1' }, { status: 500 }))
    : inner(input, init)
  mount(open(flaky))
  fireEvent.doubleClick(await body())
  const editor = screen.getByRole('textbox', { name: '텍스트 편집' })
  typeText('입력 중 저장')
  // 입력창에서 누른 저장도 받아 브라우저의 페이지 저장을 막는다
  expect(fireEvent.keyDown(editor, { key: 's', code: 'KeyS', metaKey: true })).toBe(false)
  expect(await screen.findByText('저장하지 못한 입력이 있어요')).toBeTruthy()

  failing = false
  fireEvent.click((await screen.findAllByRole('button', { name: '다시 시도' }))[0])
  await waitFor(() => expect(serverText()).toBe('입력 중 저장'))
  await waitFor(() => expect(screen.queryByText('저장하지 못한 입력이 있어요')).toBeNull())
})

test.each([
  [403, 'FORBIDDEN', '이 프로젝트에 더 이상 접근할 수 없어요'],
  [401, 'UNAUTHENTICATED', '로그인이 만료됐어요. 다시 로그인해 주세요'],
])('저장이 %i로 거절되면 다시 시도를 권하지 않고 이유를 알린다', async (status, code, title) => {
  const { server } = setup()
  const inner = server.fetchAs(userA)
  const denied: typeof fetch = (input, init) => init?.method === 'PATCH'
    ? Promise.resolve(Response.json({ error: { code, message: code, retryable: false }, requestId: 'r' }, { status }))
    : inner(input, init)
  mount(open(denied))
  fireEvent.doubleClick(await body())
  typeText('거절될 본문')
  expect(await screen.findByText(title)).toBeTruthy()
  expect(screen.queryByRole('button', { name: '다시 시도' })).toBeNull()
  expect(screen.queryByText('저장하지 못했어요. 입력한 내용은 남아 있어요')).toBeNull()
})

test('토큰을 새로 받아도 CSRF로 거절되면 접근 거절로 보지 않고 다시 시도할 수 있다', async () => {
  const { server } = setup()
  const inner = server.fetchAs(userA)
  let csrf = true
  const flaky: typeof fetch = (input, init) => init?.method === 'PATCH' && csrf
    ? Promise.resolve(Response.json({ error: { code: 'CSRF_INVALID', message: 'CSRF', retryable: false }, requestId: 'r' }, { status: 403 }))
    : inner(input, init)
  mount(open(flaky))
  fireEvent.doubleClick(await body())
  typeText('다시 보낼 본문')
  expect(await screen.findByText('저장하지 못했어요. 입력한 내용은 남아 있어요')).toBeTruthy()
  expect(screen.queryByText('이 프로젝트에 더 이상 접근할 수 없어요')).toBeNull()
  csrf = false
  for (const button of screen.getAllByRole('button', { name: '다시 시도' })) fireEvent.click(button)
  await waitFor(() => expect(screen.queryByText('저장하지 못했어요. 입력한 내용은 남아 있어요')).toBeNull())
})

test('단계 번호나 따옴표처럼 숫자와 기호만 있는 글상자는 슬라이드 제목으로 쓰지 않는다', () => {
  const slide = exampleSnapshot.presentation!.slides[0]
  const text = slide.elements.find((element) => element.type === 'text')!
  const box = (id: string, value: string, fontSize: number) => ({ ...text, id, deletedAt: undefined, content: { ...text.content, text: value }, style: { ...text.style, fontSize } })
  const named = (...elements: ReturnType<typeof box>[]) => slideName({ ...slide, elements }, 2)
  expect(named(box('step', '01', 96), box('title', '자료 조사 순서', 40), box('body', '첫 단계', 20))).toBe('자료 조사 순서')
  expect(named(box('quote', '“', 120), box('title', '“함께 만든 발표”', 36))).toBe('“함께 만든 발표”')
  // 후보가 없으면 슬라이드 번호 이름을 쓴다
  expect(named(box('step', '02.', 96), box('mark', '- -', 40))).toBe('슬라이드 3')
  expect(named()).toBe('슬라이드 3')
})

test('배율을 버튼, 단축키, Ctrl 휠로 바꾸고 맞춤으로 돌아온다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  const target = await body()
  const zoom = screen.getByRole('group', { name: '배율' })
  const shown = () => zoom.querySelector('span')!.textContent
  const fit = screen.getByRole('button', { name: '맞춤' })
  expect(fit.getAttribute('aria-pressed')).toBe('true')

  // 맞춤 배율에서 확대하면 맞춤보다 큰 가까운 단계로 간다
  fireEvent.click(screen.getByRole('button', { name: '확대' }))
  const first = shown()
  fireEvent.click(screen.getByRole('button', { name: '확대' }))
  expect(shown()).not.toBe(first)
  expect(fit.getAttribute('aria-pressed')).toBe('false')
  fireEvent.click(screen.getByRole('button', { name: '축소' }))
  expect(shown()).toBe(first)

  // 요소에 포커스가 있어도 단축키로 바꾸고 브라우저 페이지 확대는 막는다
  target.focus()
  const plus = fireEvent.keyDown(target, { key: '=', code: 'Equal', ctrlKey: true })
  expect(plus).toBe(false)
  expect(screen.getByText(/^배율 \d+%$/)).toBeTruthy()
  fireEvent.keyDown(target, { key: '0', code: 'Digit0', ctrlKey: true })
  expect(fit.getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByText('화면에 맞췄어요')).toBeTruthy()

  // 글상자를 고치는 중에도 배율 단축키는 편집 화면이 받는다
  fireEvent.doubleClick(target)
  const editor = screen.getByRole('textbox', { name: '텍스트 편집' })
  expect(fireEvent.keyDown(editor, { key: '=', code: 'Equal', metaKey: true })).toBe(false)
  expect(fit.getAttribute('aria-pressed')).toBe('false')
  fireEvent.keyDown(editor, { key: '0', code: 'Digit0', metaKey: true })
  expect(fit.getAttribute('aria-pressed')).toBe('true')
  // 다른 키는 그대로 입력창에 남는다
  expect(fireEvent.keyDown(editor, { key: 'a', code: 'KeyA' })).toBe(true)
  expect(screen.getByRole('textbox', { name: '텍스트 편집' })).toBe(editor)
  fireEvent.keyDown(editor, { key: 'Escape' })

  // Ctrl 휠은 가리킨 곳을 기준으로 확대하고 페이지 확대는 막는다
  const area = target.closest('section')!.querySelector<HTMLElement>('[class*=stageArea]')!
  const wheel = fireEvent.wheel(area, { deltaY: -100, ctrlKey: true, clientX: 10, clientY: 10 })
  expect(wheel).toBe(false)
  expect(fit.getAttribute('aria-pressed')).toBe('false')
  // 잇단 휠은 멈춘 뒤 마지막 배율 하나만 알린다
  fireEvent.wheel(area, { deltaY: -100, ctrlKey: true, clientX: 10, clientY: 10 })
  expect(screen.queryByText(`배율 ${shown()}`)).toBeNull()
  expect(await screen.findByText(`배율 ${shown()}`)).toBeTruthy()
  // Ctrl 없이 굴리면 배율을 바꾸지 않고 그대로 스크롤한다
  const before = shown()
  expect(fireEvent.wheel(area, { deltaY: -100 })).toBe(true)
  expect(shown()).toBe(before)
})

test('작은 Ctrl 휠을 이어 굴려도 가리킨 자리가 밀리지 않고 버튼으로 바꾸면 기다리던 휠 알림을 버린다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  const target = await body()
  const area = target.closest('section')!.querySelector<HTMLElement>('[class*=stageArea]')!
  const frame = area.firstElementChild as HTMLElement
  // jsdom에는 배치가 없어 스크롤을 정수 픽셀로 반올림하는 브라우저처럼 흉내 낸다
  let scroll = 0
  frame.getBoundingClientRect = () => ({ left: -scroll, top: 0, width: 0, height: 0 }) as DOMRect
  area.scrollBy = ((x: number) => { scroll = Math.round(scroll + x) }) as typeof area.scrollBy
  const scale = () => parseFloat(area.querySelector<HTMLElement>('div[style*="width"]')!.style.width) / exampleSnapshot.presentation!.canvas.width
  // 배율 100%에서 시작한다
  while (scale() < 1) fireEvent.click(screen.getByRole('button', { name: '확대' }))
  const start = (500 + scroll) / scale()
  for (let step = 0; step < 40; step++) fireEvent.wheel(area, { deltaY: -6, ctrlKey: true, clientX: 500, clientY: 10 })
  expect(scale()).toBeGreaterThan(1.4)
  // 가리킨 문서 좌표가 화면에서 1px 안쪽으로 남는다
  expect(Math.abs((500 + scroll) - start * scale())).toBeLessThanOrEqual(1)

  // 휠 알림을 기다리는 동안 맞춤을 누르면 맞춤 알림만 남는다
  fireEvent.click(screen.getByRole('button', { name: '맞춤' }))
  expect(screen.getByText('화면에 맞췄어요')).toBeTruthy()
  await new Promise((resolve) => setTimeout(resolve, 400))
  expect(screen.getByText('화면에 맞췄어요')).toBeTruthy()
  expect(screen.queryByText(/^배율 \d+%$/)).toBeNull()
})

// 고른 요소 버튼. 배율 맞춤 버튼도 눌린 상태라 요소 버튼만 센다
const chosen = () => screen.queryAllByRole('button', { pressed: true }).filter((button) => button.dataset.element)

test('전체 선택으로 고른 요소를 함께 옮기고 지운 뒤 되돌리기 한 번에 한 동작씩 돌아온다', async () => {
  const { server } = setup()
  const session = open(server.fetchAs(userA))
  mount(session)
  const live = () => server.getDocument().slides.find((slide) => slide.id === slideId)!.elements.filter((element) => !element.deletedAt)
  const xs = () => live().map((element) => element.geometry.x).sort((a, b) => a - b)
  const settled = () => waitFor(() => expect(Object.values(session.getState().elements)
    .every((element) => element.status === 'saved' || element.status === 'clean')).toBe(true))
  const target = await body()
  const count = live().length
  const original = xs()

  fireEvent.keyDown(document.body, { key: 'a', code: 'KeyA', ctrlKey: true })
  expect(await screen.findByRole('heading', { name: `요소 ${count}개 선택` })).toBeTruthy()
  expect(screen.getByText(`요소 ${count}개를 선택했어요`)).toBeTruthy()
  expect(chosen()).toHaveLength(count)

  fireEvent.keyDown(target, { key: 'ArrowRight', shiftKey: true })
  await waitFor(() => expect(xs()).toEqual(original.map((x) => x + 10)))
  await settled()

  fireEvent.keyDown(document.body, { key: 'Delete' })
  await waitFor(() => expect(live()).toHaveLength(0))
  expect(await screen.findByText(`요소 ${count}개를 삭제했어요. Ctrl + Z로 되돌릴 수 있어요`)).toBeTruthy()

  fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true })
  await waitFor(() => expect(xs()).toEqual(original.map((x) => x + 10)))
  await settled()
  fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true })
  await waitFor(() => expect(xs()).toEqual(original))
})

test('고른 요소를 맞추고 앞뒤 순서를 바꾸면 고르지 않은 요소까지 되돌리기 한 번에 돌아온다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  const geometry = (id: string) => server.getDocument().slides.find((slide) => slide.id === slideId)!.elements.find((element) => element.id === id)!.geometry
  const [title, body2, list] = ['e005', 'e006', 'e007'].map((end) => `0193a000-0000-7000-8000-00000000${end}`)
  const undo = () => fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true })
  const target = await body()

  // 서식 막대의 정렬로 두 요소의 오른쪽 끝을 맞춘다
  fireEvent.keyDown(target, { key: ' ' })
  const other = document.querySelector<HTMLElement>(`[data-element="${body2}"]`)!
  fireEvent.keyDown(other, { key: 'Enter', shiftKey: true })
  fireEvent.click(within(screen.getByRole('group', { name: '서식' })).getByRole('button', { name: '정렬' }))
  const aligns = await screen.findByRole('menu', { name: '고른 범위에 맞추기' })
  expect(within(aligns).getByRole('menuitem', { name: '가로 간격 같게' }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(within(aligns).getByRole('menuitem', { name: '오른쪽 맞춤' }))
  await waitFor(() => expect(geometry(body2).x).toBe(460))
  expect(geometry(title).x).toBe(80)
  undo()
  await waitFor(() => expect(geometry(body2).x).toBe(80))

  // 단축키로 맨 앞에 보내도 요소가 움직이지 않는다
  fireEvent.keyDown(other, { key: 'ArrowUp', code: 'ArrowUp', ctrlKey: true, shiftKey: true })
  await waitFor(() => expect([geometry(title).z, geometry(body2).z]).toEqual([8, 9]))
  expect(geometry(body2).y).toBe(136)
  undo()
  await waitFor(() => expect([geometry(title).z, geometry(body2).z]).toEqual([0, 1]))

  // 요소 메뉴에서 한 단계 앞으로 보내면 넘어선 요소도 함께 바뀌고 한 번에 돌아온다
  other.focus()
  fireEvent.keyDown(other, { key: 'F10', shiftKey: true })
  fireEvent.click(within(await screen.findByRole('menu', { name: '요소 메뉴' })).getByRole('menuitem', { name: '앞뒤 순서' }))
  const orders = await screen.findByRole('menu', { name: '앞뒤 순서' })
  expect(within(orders).getByRole('menuitem', { name: /^맨 뒤로/ }).hasAttribute('disabled')).toBe(true)
  expect(document.activeElement?.textContent).toMatch(/^맨 앞으로/)
  fireEvent.click(within(orders).getByRole('menuitem', { name: /^앞으로/ }))
  await waitFor(() => expect([title, body2, list].map((id) => geometry(id).z)).toEqual([1, 2, 0]))
  undo()
  await waitFor(() => expect([title, body2, list].map((id) => geometry(id).z)).toEqual([0, 1, 2]))
})

test('여러 요소를 고르면 요소 정보에서 복제하고 선택을 해제할 수 있다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  const live = () => server.getDocument().slides.find((slide) => slide.id === slideId)!.elements.filter((element) => !element.deletedAt)
  const target = await body()
  const count = live().length

  fireEvent.keyDown(target, { key: ' ' })
  const other = screen.getAllByRole('button', { pressed: false }).find((button) => button.dataset.element)!
  fireEvent.keyDown(other, { key: 'Enter', shiftKey: true })
  const panel = within(screen.getByRole('complementary', { name: '요소 정보' }))
  expect(panel.getByRole('heading', { name: '요소 2개 선택' })).toBeTruthy()

  fireEvent.click(panel.getByRole('button', { name: '복제' }))
  await waitFor(() => expect(live()).toHaveLength(count + 2))
  // 복제한 두 요소가 새로 선택된다
  await waitFor(() => expect(chosen().map((button) => button.dataset.element).sort())
    .toEqual(live().slice(-2).map((element) => element.id).sort()))

  fireEvent.click(panel.getByRole('button', { name: '선택 해제' }))
  expect(chosen()).toHaveLength(0)
  expect(panel.getByRole('heading', { name: '슬라이드 요소 편집' })).toBeTruthy()
  // 요소 밖에 포커스가 있어도 Esc로 선택을 푼다
  fireEvent.keyDown(document.body, { key: 'a', code: 'KeyA', metaKey: true })
  expect(chosen()).toHaveLength(count + 2)
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(chosen()).toHaveLength(0)
})

test('여러 요소를 옮기지 못한 안내는 선택이 바뀌거나 다시 연결되면 사라진다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  const target = await body()
  const notice = '연결이 끊겨 옮기지 못했어요'
  const block = async () => {
    fireEvent.keyDown(document.body, { key: 'a', code: 'KeyA', ctrlKey: true })
    await waitFor(() => expect(screen.queryAllByRole('button', { pressed: true }).length).toBeGreaterThan(1))
    fireEvent.keyDown(target, { key: 'ArrowRight' })
    expect(await screen.findByText(notice)).toBeTruthy()
  }
  server.setOffline(true)
  await screen.findByRole('alert')
  await block()
  // 선택을 풀면 안내도 지운다
  fireEvent.keyDown(target, { key: 'Escape' })
  expect(screen.queryByText(notice)).toBeNull()
  // 다시 연결되면 지운다
  await block()
  server.setOffline(false)
  fireEvent.click(screen.getByRole('button', { name: '다시 연결' }))
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  expect(screen.queryByText(notice)).toBeNull()
})

test('Tab으로 고른 요소에서 전체 선택해도 초점이 그 요소에 남고 Shift Enter가 그 요소를 뺀다', async () => {
  const { server } = setup()
  mount(open(server.fetchAs(userA)))
  await body()
  const all = screen.getAllByRole('button').filter((button) => button.dataset.element)
  const target = all[1]
  target.focus()
  fireEvent.keyDown(target, { key: 'a', code: 'KeyA', ctrlKey: true })
  await screen.findByRole('heading', { name: `요소 ${all.length}개 선택` })
  await new Promise((resolve) => requestAnimationFrame(resolve))
  expect(document.activeElement).toBe(target)
  fireEvent.keyDown(target, { key: 'Enter', shiftKey: true })
  expect(await screen.findByRole('heading', { name: `요소 ${all.length - 1}개 선택` })).toBeTruthy()
  expect(target.getAttribute('aria-pressed')).toBe('false')
  // 초점이 무대 밖이면 전처럼 첫 요소로 옮긴다
  fireEvent.keyDown(target, { key: 'Escape' })
  ;(document.activeElement as HTMLElement).blur()
  fireEvent.keyDown(document.body, { key: 'a', code: 'KeyA', ctrlKey: true })
  await waitFor(() => expect(document.activeElement).toBe(all[0]))
})

const slideLinks = () => screen.getAllByRole('link').filter((link) => link.getAttribute('href')?.includes('/slides/'))
const pathOf = (id: string) => `/projects/${projectId}/slides/${id}`

test('슬라이드를 추가하고 복제하면 바로 뒤에 넣어 그 슬라이드로 가고 버튼과 끌기로 순서를 바꾼다', async () => {
  const { server } = setup()
  const router = mount(open(server.fetchAs(userA)))
  await body()
  const [first] = exampleSnapshot.presentation!.slideIds

  fireEvent.click(screen.getByRole('button', { name: '슬라이드 추가' }))
  await waitFor(() => expect(slideLinks()).toHaveLength(3))
  const added = server.getDocument().slideIds[2]
  await waitFor(() => expect(router.state.location.pathname).toBe(pathOf(added)))
  await waitFor(() => expect(slideLinks()[2].getAttribute('aria-current')).toBe('page'))

  fireEvent.click(screen.getByRole('button', { name: '현재 슬라이드 복제' }))
  await waitFor(() => expect(slideLinks()).toHaveLength(4))
  const copy = server.getDocument().slideIds[3]
  await waitFor(() => expect(router.state.location.pathname).toBe(pathOf(copy)))

  // 맨 뒤 슬라이드는 더 뒤로 보낼 수 없고 앞으로는 옮길 수 있다
  await waitFor(() => expect(screen.getByRole('button', { name: '현재 슬라이드를 뒤로' }).getAttribute('aria-disabled')).toBe('true'))
  fireEvent.click(screen.getByRole('button', { name: '현재 슬라이드를 앞으로' }))
  await waitFor(() => expect(server.getDocument().slideIds).toEqual([first, slideId, copy, added]))
  expect((await screen.findByText('3번째로 옮겼어요')).getAttribute('role')).toBe('status')
  expect(router.state.location.pathname).toBe(pathOf(copy))

  // 끌어 놓은 자리로 옮긴다
  const items = () => slideLinks().map((link) => link.closest('li')!)
  const data = { setData() {}, effectAllowed: '' }
  fireEvent.dragStart(items()[3], { dataTransfer: data })
  fireEvent.dragOver(items()[0], { dataTransfer: data })
  fireEvent.drop(items()[0], { dataTransfer: data })
  await waitFor(() => expect(server.getDocument().slideIds).toEqual([added, first, slideId, copy]))
  await waitFor(() => expect(slideLinks().map((link) => link.getAttribute('href'))).toEqual([added, first, slideId, copy].map(pathOf)))
})

test('슬라이드를 지우기 전에 되돌릴 수 없다고 확인받고 지운 뒤 옆 슬라이드로 간다', async () => {
  const { server } = setup()
  const router = mount(open(server.fetchAs(userA)))
  await body()
  const [first] = exampleSnapshot.presentation!.slideIds

  fireEvent.click(screen.getByRole('button', { name: '현재 슬라이드 삭제' }))
  const dialog = await screen.findByRole('dialog', { name: '슬라이드를 지울까요?' })
  expect(dialog.textContent).toContain('되돌릴 수 없어요')
  fireEvent.click(within(dialog).getByRole('button', { name: '취소' }))
  expect(server.getDocument().slides).toHaveLength(2)

  fireEvent.click(screen.getByRole('button', { name: '현재 슬라이드 삭제' }))
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '삭제' }))
  await waitFor(() => expect(router.state.location.pathname).toBe(pathOf(first)))
  expect(server.getDocument().slideIds).toEqual([first])
  expect(screen.queryByText(/다른 팀원이 지워/)).toBeNull()
  // 마지막 남은 슬라이드는 지울 수 없다
  expect(screen.getByRole('button', { name: '현재 슬라이드 삭제' }).getAttribute('aria-disabled')).toBe('true')
})

test('삭제를 확인하는 사이 그 슬라이드를 다른 팀원이 지우면 창을 닫고 옆 슬라이드는 지우지 않는다', async () => {
  const { server } = setup()
  const router = mount(open(server.fetchAs(userA)))
  await body()
  const [first] = exampleSnapshot.presentation!.slideIds
  const teammate = open(server.fetchAs(userB))
  await waitFor(() => expect(teammate.getState().loaded).toBe(true))
  const added = await teammate.createSlide(slideId)
  await waitFor(() => expect(slideLinks()).toHaveLength(3))

  fireEvent.click(screen.getByRole('button', { name: '현재 슬라이드 삭제' }))
  const dialog = await screen.findByRole('dialog', { name: '슬라이드를 지울까요?' })
  expect(dialog.textContent).toContain('2번 슬라이드')
  await teammate.deleteSlide(slideId)

  await waitFor(() => expect(screen.queryByRole('dialog', { name: '슬라이드를 지울까요?' })).toBeNull())
  expect(await screen.findByText('지우려던 슬라이드를 다른 팀원이 먼저 지워 삭제를 멈췄어요')).toBeTruthy()
  await waitFor(() => expect(router.state.location.pathname).toBe(pathOf(added)))
  expect(server.getDocument().slideIds).toEqual([first, added])
})

test('보던 슬라이드를 다른 팀원이 지우면 옆 슬라이드로 옮기고 알린다', async () => {
  const { server } = setup()
  const router = mount(open(server.fetchAs(userA)))
  await body()
  const [first] = exampleSnapshot.presentation!.slideIds

  const teammate = open(server.fetchAs(userB))
  await waitFor(() => expect(teammate.getState().loaded).toBe(true))
  await teammate.deleteSlide(slideId)

  expect(await screen.findByText(/보던 슬라이드를 다른 팀원이 지워/)).toBeTruthy()
  await waitFor(() => expect(router.state.location.pathname).toBe(pathOf(first)))
  expect(slideLinks()).toHaveLength(1)
})

// 내려받기. 형식 목록은 서버의 기능 지원 정보에서 받는다
function mountWithExport(session: EditorSession, formats: ('pptx' | 'pdf')[] = ['pptx', 'pdf']) {
  function Page() {
    const { slideId: id } = useParams()
    return <SlideEditor projectId={projectId} projectName="팀 과제" session={session} slideId={id} exportFormats={formats} />
  }
  const router = createMemoryRouter([{ path: '/projects/:projectId/slides/:slideId?', element: <Page /> }],
    { initialEntries: [`/projects/${projectId}/slides/${slideId}`] })
  render(<RouterProvider router={router} />)
}

function catchDownloads() {
  const names: string[] = []
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} }))
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download) })
  return names
}

const exportError = (status: number, code: string, fieldErrors: object[] = [], headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: { code, message: '거절', retryable: false, fieldErrors }, requestId: 'req_export' }), { status, headers })

test('내려받기는 고친 내용을 먼저 저장하고 고른 형식의 파일을 서버가 준 이름으로 받는다', async () => {
  const { server, serverText } = setup()
  const names = catchDownloads()
  const order: string[] = []
  const inner = server.fetchAs(userA)
  mountWithExport(open((input, init) => {
    const url = String(input)
    if (init?.method === 'PATCH') order.push('save')
    if (url.includes('/export')) order.push(url.slice(url.indexOf('/presentations')))
    return inner(input, init)
  }, 60000))

  fireEvent.doubleClick(await body())
  typeText('내보내기 직전 본문')
  fireEvent.click(screen.getByRole('button', { name: '내려받기' }))
  const dialog = await screen.findByRole('dialog', { name: '발표 자료 내려받기' })
  expect(within(dialog).getByRole('list', { name: '알아 둘 점' }).textContent).toContain('PowerPoint에 없는 글꼴')
  fireEvent.click(within(dialog).getByRole('radio', { name: 'PDF (.pdf)' }))
  expect(within(dialog).getByRole('list', { name: '알아 둘 점' }).textContent).toContain('Pretendard에 없는 글자는 파일에서 빠져요')
  fireEvent.click(within(dialog).getByRole('button', { name: '내려받기' }))

  await waitFor(() => expect(names).toEqual(['팀 과제.pdf']))
  expect(serverText()).toBe('내보내기 직전 본문')
  expect(order[0]).toBe('save')
  expect(order.at(-1)).toBe(`/presentations/${exampleSnapshot.presentation!.id}/export?format=pdf`)
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '발표 자료 내려받기' })).toBeNull())
})

test('내려받기 실패는 종류별로 알리고 서버가 바쁘면 알려 준 시간 뒤에 다시 시도한다', async () => {
  const { server } = setup()
  const names = catchDownloads()
  const inner = server.fetchAs(userA)
  let asked = 0
  const answers: (() => Promise<Response>)[] = [
    async () => exportError(422, 'VALIDATION_FAILED', [{ field: 'images', code: 'TOO_LARGE', message: '큼' }]),
    async () => exportError(422, 'VALIDATION_FAILED', [{ field: 'presentation', code: 'TOO_LARGE', message: '큼' }]),
    async () => exportError(404, 'NOT_FOUND'),
    async () => { throw new TypeError('연결 실패') },
    async () => exportError(429, 'RATE_LIMITED', [], { 'Retry-After': '1' }),
  ]
  mountWithExport(open((input, init) => {
    if (String(input).includes('/export')) asked += 1
    const answer = String(input).includes('/export') ? answers.shift() : undefined
    return answer ? answer() : inner(input, init)
  }), ['pptx'])
  await body()

  fireEvent.click(screen.getByRole('button', { name: '내려받기' }))
  const dialog = await screen.findByRole('dialog', { name: '발표 자료 내려받기' })
  // 형식이 하나면 고르는 칸 없이 바로 받는다
  expect(within(dialog).queryByRole('radio')).toBeNull()
  const action = () => within(dialog).getAllByRole('button').at(-1)!
  const expectAlert = async (text: string) => {
    fireEvent.click(action())
    expect((await within(dialog).findByRole('alert')).textContent).toContain(text)
  }
  await expectAlert('이미지 크기 합이 100MB')
  await expectAlert('글 줄이 너무 많아')
  await expectAlert('권한이 없거나 발표를 찾을 수 없어요')
  await expectAlert('서버에 연결할 수 없어요')
  await expectAlert('요청이 많아요')
  expect(action().textContent).toBe('1초 뒤 다시 시도')
  expect(action().getAttribute('aria-disabled')).toBe('true')
  // 창을 닫았다 열어도 대기 시간이 남아 있으면 보내지 않는다
  fireEvent.click(within(dialog).getByRole('button', { name: '취소' }))
  fireEvent.click(screen.getByRole('button', { name: '내려받기' }))
  const again = await screen.findByRole('dialog', { name: '발표 자료 내려받기' })
  const button = () => within(again).getAllByRole('button').at(-1)!
  expect(button().textContent).toBe('1초 뒤 다시 시도')
  fireEvent.click(button())
  expect(asked).toBe(5)
  await waitFor(() => expect(button().textContent).toBe('내려받기'), { timeout: 2000 })
  fireEvent.click(button())
  await waitFor(() => expect(names).toEqual(['팀 과제.pptx']))
  expect(asked).toBe(6)
})

test('만드는 중에 취소하면 요청을 끊고 다시 내보낼 수 있다', async () => {
  const { server } = setup()
  const names = catchDownloads()
  const inner = server.fetchAs(userA)
  const signals: AbortSignal[] = []
  let hang = true
  mountWithExport(open((input, init) => {
    if (String(input).includes('/export') && hang) {
      signals.push(init!.signal!)
      return new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)))
    }
    return inner(input, init)
  }), ['pptx'])
  await body()

  fireEvent.click(screen.getByRole('button', { name: '내려받기' }))
  let dialog = await screen.findByRole('dialog', { name: '발표 자료 내려받기' })
  fireEvent.click(within(dialog).getByRole('button', { name: '내려받기' }))
  expect((await within(dialog).findByRole('status')).textContent).toContain('파일을 만들고 있어요')
  fireEvent.click(within(dialog).getByRole('button', { name: '취소' }))
  await waitFor(() => expect(signals[0]?.aborted).toBe(true))
  expect(screen.queryByRole('dialog', { name: '발표 자료 내려받기' })).toBeNull()

  hang = false
  fireEvent.click(screen.getByRole('button', { name: '내려받기' }))
  dialog = await screen.findByRole('dialog', { name: '발표 자료 내려받기' })
  fireEvent.click(within(dialog).getByRole('button', { name: '내려받기' }))
  await waitFor(() => expect(names).toEqual(['팀 과제.pptx']))
})

test('저장하지 못한 수정이 있으면 내보내지 않고 알린다', async () => {
  const { server } = setup()
  const inner = server.fetchAs(userA)
  const exports: string[] = []
  mountWithExport(open((input, init) => {
    if (String(input).includes('/export')) exports.push(String(input))
    if (init?.method === 'PATCH') return Promise.resolve(exportError(500, 'INTERNAL_ERROR'))
    return inner(input, init)
  }), ['pptx'])

  fireEvent.doubleClick(await body())
  typeText('저장되지 않을 본문')
  fireEvent.click(screen.getByRole('button', { name: '내려받기' }))
  const dialog = await screen.findByRole('dialog', { name: '발표 자료 내려받기' })
  fireEvent.click(within(dialog).getByRole('button', { name: '내려받기' }))
  expect((await within(dialog).findByRole('alert')).textContent).toContain('저장하지 못했거나 다른 팀원과 겹친 수정이 있어요')
  expect(exports).toEqual([])
})

test('표시하지 못하는 요소는 자리만 보이고 옮기기와 삭제만 되며 지운 것을 되돌리면 원래 내용으로 다시 만든다', async () => {
  const { server } = setup(seeded())
  const sent: { method: string; body: { patch?: object; element?: { type: string; content: unknown } } }[] = []
  const inner = server.fetchAs(userA)
  const session = open((input, init = {}) => {
    if (init.body) sent.push({ method: init.method ?? 'GET', body: JSON.parse(String(init.body)) })
    return inner(input, init)
  })
  mount(session)
  const live = () => server.getDocument().slides.find((candidate) => candidate.id === slideId)!.elements
  const stored = () => live().find((element) => element.id === table.id) as unknown as typeof table | undefined

  const placeholder = await screen.findByRole('button', { name: '표시하지 못하는 요소 표' })
  expect(screen.getByText('아직 표시하지 못하는 요소예요')).toBeTruthy()

  // 팀원이 더한 차트도 스냅샷을 다시 읽지 않고 바로 그린다
  await createApiClient(server.fetchAs(userB)).request(`/slides/${slideId}/elements`, elementSaveResultSchema, {
    method: 'POST',
    idempotencyKey: crypto.randomUUID(),
    body: { generation: 1, clientMutationId: crypto.randomUUID(), element: { id: crypto.randomUUID(), type: 'chart', geometry: chart.geometry, content: chart.content, style: chart.style } },
  })
  await waitFor(() => expect(screen.getAllByRole('img', { name: chart.content.title }).length).toBeGreaterThan(0))
  expect(screen.getAllByText('아직 표시하지 못하는 요소예요')).toHaveLength(1)
  expect(session.getState().stats.snapshots).toBe(1)

  fireEvent.keyDown(placeholder, { key: ' ' })
  expect(screen.getByRole('heading', { name: '표시하지 못하는 요소' })).toBeTruthy()
  const inspector = screen.getByRole('complementary', { name: '요소 정보' })
  expect(inspector.textContent).toContain('아직 표시하지 못하는 요소예요')
  expect(within(inspector).getByRole('listitem').textContent).toBe('표')
  fireEvent.keyDown(placeholder, { key: 'ArrowRight' })
  await waitFor(() => expect(stored()!.geometry.x).toBeGreaterThan(table.geometry.x))
  expect(stored()).toMatchObject({ type: 'table', content: table.content, style: table.style })
  const patches = sent.filter((request) => request.method === 'PATCH' && request.body.patch)
  expect(patches.length).toBeGreaterThan(0)
  for (const request of patches) expect(Object.keys(request.body.patch!)).toEqual(['geometry'])

  for (const code of ['KeyD', 'KeyC']) {
    fireEvent.keyDown(placeholder, { key: code.at(-1)!.toLowerCase(), code, metaKey: true })
    expect(screen.getByText('표시하지 못하는 요소는 복사하거나 복제할 수 없어요')).toBeTruthy()
  }
  expect(sent.filter((request) => request.method === 'POST' && request.body.element)).toHaveLength(0)

  // 요소 정보의 삭제 버튼으로 지운다
  fireEvent.click(within(screen.getByRole('complementary', { name: '요소 정보' })).getByRole('button', { name: '삭제' }))
  await waitFor(() => expect(stored()).toBeUndefined())
  fireEvent.keyDown(document.body, { key: 'z', code: 'KeyZ', ctrlKey: true })
  await waitFor(() => expect(live().filter((element) => (element.type as string) === 'table')).toHaveLength(1))
  expect(live().find((element) => (element.type as string) === 'table')).toMatchObject({ content: table.content, style: table.style })
  expect(sent.find((request) => request.method === 'POST' && request.body.element)!.body.element!.type).toBe('table')
})

test('한글 조합이 끝나면 마지막 조합 입력과 글이 같아도 저장하고 상한을 넘긴 조합은 되돌린다', async () => {
  const { server, serverText } = setup()
  mount(open(server.fetchAs(userA)))
  fireEvent.doubleClick(await body())
  const editor = screen.getByRole('textbox', { name: '텍스트 편집' })
  const before = serverText()
  fireEvent.compositionStart(editor)
  typeText('조합한 본문')
  fireEvent.compositionEnd(editor)
  await waitFor(() => expect(serverText()).toBe('조합한 본문'))
  expect(screen.getByRole('textbox', { name: '텍스트 편집' })).toBe(editor)

  fireEvent.compositionStart(editor)
  typeText('a'.repeat(2001))
  fireEvent.compositionEnd(editor)
  await waitFor(() => expect(editor.textContent).toBe('조합한 본문'))
  expect(before).not.toBe('조합한 본문')
})

test('편집 중에 구간을 그대로 보이고 고른 글만 단축키로 굵게 한 뒤 입력창 안에서 되돌린다', async () => {
  const { server } = setup(seeded())
  mount(open(server.fetchAs(userA)))
  const ranges = () => server.getDocument().slides.flatMap((slide) => slide.elements).find((element) => element.id === bodyId)!.content.ranges

  fireEvent.doubleClick(await body())
  const editor = screen.getByRole('textbox', { name: '텍스트 편집' })
  expect([...editor.querySelectorAll('[data-format]')].map((span) => span.textContent)).toEqual(['조사', '결과 요'])
  // 셋째 글자부터 두 글자를 고른다
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text)
  const italic = nodes.find((node) => node.textContent === '결과 요')!
  const picked = document.createRange()
  picked.setStart(italic, 0)
  picked.setEnd(italic, 2)
  document.getSelection()!.removeAllRanges()
  document.getSelection()!.addRange(picked)

  fireEvent.keyDown(editor, { key: 'b', code: 'KeyB', ctrlKey: true })
  await waitFor(() => expect(ranges()).toEqual([
    { start: 0, end: 2, bold: true }, { start: 3, end: 5, italic: true, bold: true }, { start: 5, end: 7, italic: true },
  ]))
  expect(editor.querySelectorAll('[data-format]')).toHaveLength(3)
  fireEvent.keyDown(editor, { key: 'z', code: 'KeyZ', ctrlKey: true })
  await waitFor(() => expect(ranges()).toEqual([{ start: 0, end: 2, bold: true }, { start: 3, end: 7, italic: true }]))
})

test('글을 고치면 서식 구간을 새 길이에 맞춰 함께 보내고 이 화면이 모르는 스타일 키도 남긴다', async () => {
  const { server } = setup(seeded())
  mount(open(server.fetchAs(userA)))
  const saved = () => server.getDocument().slides.flatMap((slide) => slide.elements).find((element) => element.id === bodyId)!

  fireEvent.doubleClick(await body())
  typeText('조사 결')
  await waitFor(() => expect(saved().content).toEqual({ text: '조사 결', ranges: [{ start: 0, end: 2, bold: true }, { start: 3, end: 4, italic: true }] }))
  typeText('조사')
  await waitFor(() => expect(saved().content).toEqual({ text: '조사', ranges: [{ start: 0, end: 2, bold: true }] }))

  fireEvent.change(screen.getByRole('spinbutton', { name: /글자 크기/ }), { target: { value: '30' } })
  await waitFor(() => expect(saved().style).toMatchObject({ fontSize: 30, italic: true, letterSpacing: 0.1 }))
})

// 입력창의 글을 바꾸고 입력 이벤트를 보낸다
function typeText(value: string) {
  const editor = screen.getByRole('textbox', { name: '텍스트 편집' })
  editor.textContent = value
  fireEvent.input(editor)
}
