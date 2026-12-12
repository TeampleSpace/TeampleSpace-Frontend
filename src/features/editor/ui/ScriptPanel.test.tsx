// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider, useParams } from 'react-router'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import type { Script } from '../../../entities/presentation/script.ts'
import { scriptApi } from '../../../entities/presentation/script.ts'
import { exampleSnapshot } from '../../../mocks/example.ts'
import { createMockServer } from '../../../mocks/server.ts'
import { ApiError, createApiClient, TransportError, usageLimitEvent } from '../../../shared/api/client.ts'
import { createEditorSession } from '../session.ts'
import type { EditorSession } from '../session.ts'
import { SlideEditor } from './SlideEditor.tsx'

// 대본 조회와 작업 등록, 작업 조회는 이 파일의 대역이 받고 문서 편집은 모킹 서버가 한다
const projectId = exampleSnapshot.projectId
const presentation = exampleSnapshot.presentation!
const presentationId = presentation.id
const [first, second] = presentation.slides
const userA = exampleSnapshot.members[0].userId
const sessions: EditorSession[] = []

// gone은 작업 조회를 한 번 다시 시도할 수 없는 오류로 거절한 뒤 성공시킨다
type Outcome = 'succeeded' | 'failed' | 'running' | 'gone'

const made = (stale = false): Script => ({
  generation: 1,
  job: null,
  slides: [
    { slideId: first.id, keywords: ['팀 과제', '협업 도구', '발표 준비'], transition: '이제 조사 결과를 보겠습니다.', stale },
    { slideId: second.id, keywords: ['설문 결과', '핵심 정리', '출처 표기'], transition: null, stale: false },
  ],
})
const none: Script = {
  generation: null,
  job: null,
  slides: [first, second].map((slide) => ({ slideId: slide.id, keywords: [], transition: null, stale: true })),
}

function setup({ script, after = made(), outcomes = [], slideId = first.id, flag = true, failAfterJob = 0, limited = false }: {
  script: Script
  after?: Script
  outcomes?: Outcome[]
  slideId?: string
  flag?: boolean
  // 작업이 끝난 뒤 대본 읽기를 이 횟수만큼 실패시킨다
  failAfterJob?: number
  // 만들기 요청을 요금제 한도 초과로 거절한다
  limited?: boolean
}) {
  const server = createMockServer(exampleSnapshot)
  const fetchA = server.fetchAs(userA)
  const state = { current: script, gets: 0, failGets: 0, keys: [] as string[], canceled: [] as string[], gone: [] as string[] }
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'req_test' } })
  const job = (id: string, status: string, extra: object = {}) => ({
    id, projectId, type: 'presentation_script', status, progress: status === 'running' ? 40 : 0,
    targetType: 'presentation', targetId: presentationId,
    createdAt: '2026-12-12T00:00:00Z', updatedAt: new Date().toISOString(), ...extra,
  })
  const stub: typeof fetch = async (input, init = {}) => {
    const path = new URL(String(input), 'http://mock.local').pathname
    if (path === `/v1/presentations/${presentationId}/script`) {
      state.gets += 1
      if (state.failGets > 0) {
        state.failGets -= 1
        return reply(500, { error: { code: 'INTERNAL_ERROR', message: '서버 오류', retryable: false }, requestId: 'req_test' })
      }
      return reply(200, state.current)
    }
    if (path === `/v1/presentations/${presentationId}/script-jobs`) {
      state.keys.push(new Headers(init.headers).get('Idempotency-Key') ?? '')
      if (limited) return reply(403, { error: { code: 'USAGE_LIMIT_EXCEEDED', message: '요금제 한도를 넘었습니다.', retryable: false,
        metric: 'materialAi', limit: 30, used: 30, resetsAt: null, planKey: 'free' }, requestId: 'req_test' })
      return reply(202, job(`job-${state.keys.length}`, 'queued'))
    }
    const cancel = path.match(/^\/v1\/jobs\/(job-\d+)\/cancel$/)
    if (cancel) {
      state.canceled.push(cancel[1])
      return reply(200, job(cancel[1], 'queued', { cancelRequestedAt: new Date().toISOString() }))
    }
    const read = path.match(/^\/v1\/jobs\/job-(\d+)$/)
    if (read) {
      const id = `job-${read[1]}`
      if (state.canceled.includes(id)) return reply(200, job(id, 'canceled'))
      const outcome = outcomes[Number(read[1]) - 1]
      if (outcome === 'running') return reply(200, job(id, 'running'))
      if (outcome === 'gone' && !state.gone.includes(id)) {
        state.gone.push(id)
        return reply(404, { error: { code: 'NOT_FOUND', message: '작업을 찾을 수 없어요.', retryable: false }, requestId: 'req_test' })
      }
      if (outcome === 'failed') {
        return reply(200, job(id, 'failed', { error: { code: 'JOB_SCRIPT_PROVIDER_UNAVAILABLE', message: '대본 서비스를 사용할 수 없어요.' } }))
      }
      state.current = after
      state.failGets = failAfterJob
      return reply(200, job(id, 'succeeded', { progress: 100, finishedAt: new Date().toISOString() }))
    }
    return fetchA(input, init)
  }
  vi.stubGlobal('fetch', stub)
  const session = createEditorSession({ client: createApiClient(fetchA), fetchImpl: fetchA, projectId, saveDelayMs: 10 })
  sessions.push(session)
  session.start()
  // 슬라이드 목록을 눌러 옮기면 주소의 슬라이드를 편집한다
  function Route() {
    return <SlideEditor projectId={projectId} projectName="팀 과제" session={session} slideId={useParams().slideId} presentationScript={flag} />
  }
  const router = createMemoryRouter([{ path: '/projects/:projectId/slides/:slideId?', element: <Route /> }], { initialEntries: [`/projects/${projectId}/slides/${slideId}`] })
  render(<RouterProvider router={router} />)
  return { state, session }
}

const panel = () => within(screen.getByRole('region', { name: '발표 대본' }))
// 편집 화면을 다 불러온 뒤에 대본 영역을 찾는다
const ready = async () => within(await screen.findByRole('region', { name: '발표 대본' }))

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})

afterEach(() => {
  for (const session of sessions.splice(0)) session.stop()
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
})

test('대본이 없으면 만들기 안내를 보이고 연달아 눌러도 한 번만 만들어 키워드와 전환 멘트를 보여 준다', async () => {
  const { state } = setup({ script: none })
  await ready()
  expect(await screen.findByText('슬라이드마다 말할 키워드와 다음 장으로 넘어가는 멘트를 만들어요')).toBeTruthy()
  const make = panel().getByRole('button', { name: '대본 만들기' })
  fireEvent.click(make)
  fireEvent.click(make)

  expect(await screen.findByText('슬라이드 2장의 대본을 만들고 있어요')).toBeTruthy()
  expect(await panel().findByText('팀 과제', undefined, { timeout: 3000 })).toBeTruthy()
  expect(state.keys).toHaveLength(1)
  expect(panel().getAllByRole('listitem').map((item) => item.textContent)).toEqual(['팀 과제', '협업 도구', '발표 준비'])
  expect(panel().getByText('이제 조사 결과를 보겠습니다.')).toBeTruthy()
  expect(panel().getByText(/^오늘 \d\d:\d\d에 만듦$/)).toBeTruthy()
  expect(panel().getByRole('button', { name: '대본 다시 만들기' })).toBeTruthy()
})

test('만들기가 실패하면 이전 대본을 남기고 다시 시도하면 새 요청으로 만든다', async () => {
  const { state } = setup({ script: made(), outcomes: ['failed', 'succeeded'] })
  fireEvent.click(await (await ready()).findByRole('button', { name: '대본 다시 만들기' }))

  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toContain('발표 대본을 만들지 못했어요. 이전 대본은 그대로 있어요')
  expect(alert.textContent).toContain('대본 서비스를 사용할 수 없어요.')
  expect(panel().getByText('팀 과제')).toBeTruthy()
  fireEvent.click(within(alert).getByRole('button', { name: '다시 시도' }))

  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull(), { timeout: 3000 })
  // 사라진 알림 대신 제목 줄의 만들기 버튼에 포커스가 남는다
  expect(document.activeElement).toBe(panel().getAllByRole('button')[0])
  expect(state.keys).toHaveLength(2)
  expect(state.keys[1]).not.toBe(state.keys[0])
})

test('만들기가 한도 초과로 거절되면 한도 안내에 맡기고 실패 칸을 띄우지 않는다', async () => {
  const notified = vi.fn()
  window.addEventListener(usageLimitEvent, notified)
  const { state } = setup({ script: made(), limited: true })
  fireEvent.click(await (await ready()).findByRole('button', { name: '대본 다시 만들기' }))
  await waitFor(() => expect(notified).toHaveBeenCalledTimes(1))
  window.removeEventListener(usageLimitEvent, notified)
  expect(state.keys).toHaveLength(1)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(panel().getByText('팀 과제')).toBeTruthy()
})

test('만들기가 요청 제한에 걸리면 남은 시간을 알리고 이전 대본을 둔다', async () => {
  setup({ script: made() })
  vi.spyOn(scriptApi, 'create').mockRejectedValueOnce(new ApiError(429,
    { error: { code: 'RATE_LIMITED', message: '잠시 후 다시 시도해 주세요.', retryable: true }, requestId: 'req' }, 600))
  fireEvent.click(await (await ready()).findByRole('button', { name: '대본 다시 만들기' }))

  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toContain('발표 대본을 만들지 못했어요. 이전 대본은 그대로 있어요')
  expect(alert.textContent).toContain('요청이 많습니다. 약 10분 뒤 다시 시도해 주세요')
  expect(panel().getByText('팀 과제')).toBeTruthy()
})

test('응답을 못 받은 만들기 요청은 같은 키로 다시 보낸다', async () => {
  setup({ script: none })
  const create = vi.spyOn(scriptApi, 'create').mockRejectedValueOnce(new TransportError('network'))
  fireEvent.click(await (await ready()).findByRole('button', { name: '대본 만들기' }))

  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toContain('발표 대본을 만들지 못했어요')
  expect(alert.textContent).not.toContain('이전 대본')
  fireEvent.click(within(alert).getByRole('button', { name: '다시 시도' }))
  expect(await panel().findByText('팀 과제', undefined, { timeout: 3000 })).toBeTruthy()
  expect(create.mock.calls[1]).toEqual(create.mock.calls[0])
})

test('대본을 읽은 뒤 다시 읽기가 실패하면 이전 대본과 함께 알리고 다시 불러온다', async () => {
  setup({ script: made(), after: made(true), outcomes: ['succeeded'], failAfterJob: 1 })
  fireEvent.click(await (await ready()).findByRole('button', { name: '대본 다시 만들기' }))

  const alert = await screen.findByRole('alert', undefined, { timeout: 3000 })
  expect(alert.textContent).toContain('발표 대본을 다시 불러오지 못했어요. 보이는 대본은 이전 내용일 수 있어요')
  expect(panel().getByText('팀 과제')).toBeTruthy()
  expect(panel().queryByText('오래됨')).toBeNull()
  fireEvent.click(within(alert).getByRole('button', { name: '다시 불러오기' }))

  expect(await panel().findByText('오래됨')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
  // 사라진 알림 대신 제목 줄의 버튼에 포커스가 남는다
  expect(document.activeElement).toBe(panel().getAllByRole('button')[0])
})

test('작업 조회가 다시 시도할 수 없는 오류로 멈추면 다시 불러오기로 조회를 이어 간다', async () => {
  setup({ script: none, outcomes: ['gone'] })
  fireEvent.click(await (await ready()).findByRole('button', { name: '대본 만들기' }))

  const alert = await screen.findByRole('alert', undefined, { timeout: 3000 })
  expect(alert.textContent).toContain('발표 대본을 다시 불러오지 못했어요')
  expect(panel().getByText('슬라이드 2장의 대본을 만들고 있어요')).toBeTruthy()
  fireEvent.click(within(alert).getByRole('button', { name: '다시 불러오기' }))

  expect(await panel().findByText('팀 과제', undefined, { timeout: 3000 })).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(panel().getByRole('button', { name: '대본 다시 만들기' })).toBeTruthy()
})

test('오래된 슬라이드와 내용 없는 슬라이드를 구분해 보여 준다', async () => {
  setup({ script: { ...made(true), slides: [made(true).slides[0], { slideId: second.id, keywords: [], transition: null, stale: false }] } })
  expect(await (await ready()).findByText('대본을 만든 뒤 이 슬라이드가 바뀌었어요')).toBeTruthy()
  expect(panel().getByText('오래됨')).toBeTruthy()
  expect(panel().getByText('오래된 대본 1장')).toBeTruthy()
  expect(panel().getByText('팀 과제')).toBeTruthy()

  fireEvent.click(within(screen.getByRole('navigation', { name: '슬라이드 목록' })).getAllByRole('link')[1])
  expect(await (await ready()).findByText('슬라이드에 내용이 없어 키워드를 만들지 않았어요')).toBeTruthy()
  expect(panel().queryByText('오래됨')).toBeNull()
  expect(panel().getByText('오래된 대본 1장')).toBeTruthy()
})

test('대본을 만든 뒤 추가했거나 비어 있다가 글이 생긴 슬라이드는 다시 만들면 들어간다고 알린다', async () => {
  // 대본에 없는 슬라이드
  setup({ script: { ...made(), slides: [made().slides[0]] }, slideId: second.id })
  expect(await (await ready()).findByText('대본을 만든 뒤에 추가했거나 글이 생긴 슬라이드예요. 다시 만들면 이 슬라이드도 들어가요')).toBeTruthy()
  expect(panel().queryByRole('list')).toBeNull()
  cleanup()
  // 만들 때 비어 있다가 글이 생겨 키워드 없이 오래됨인 슬라이드
  setup({ script: { ...made(), slides: [made().slides[0], { slideId: second.id, keywords: [], transition: null, stale: true }] }, slideId: second.id })
  expect(await (await ready()).findByText('대본을 만든 뒤에 추가했거나 글이 생긴 슬라이드예요. 다시 만들면 이 슬라이드도 들어가요')).toBeTruthy()
  expect(panel().queryByText('슬라이드에 내용이 없어 키워드를 만들지 않았어요')).toBeNull()
})

test('슬라이드를 고치면 대본을 다시 읽어 오래됨을 보여 준다', async () => {
  const { state, session } = setup({ script: made() })
  expect(await (await ready()).findByText('팀 과제')).toBeTruthy()
  expect(panel().queryByText('오래됨')).toBeNull()
  const before = state.gets
  state.current = made(true)
  const text = first.elements.find((element) => element.type === 'text')
  session.edit(text!.id, { content: { text: '바뀐 제목' } })
  session.endEdit(text!.id)

  expect(await (await ready()).findByText('오래됨', undefined, { timeout: 4000 })).toBeTruthy()
  expect(state.gets).toBeGreaterThan(before)
})

test('진행 중인 작업을 이어서 보여 주고 만들기를 취소한다', async () => {
  const { state } = setup({ script: { ...none, job: null }, outcomes: ['running'] })
  fireEvent.click(await (await ready()).findByRole('button', { name: '대본 만들기' }))
  expect(await screen.findByText('슬라이드 2장의 대본을 만들고 있어요')).toBeTruthy()
  const stop = panel().getByRole('button', { name: '만들기 취소' })
  stop.focus()
  fireEvent.click(stop)

  expect(await screen.findByText('슬라이드마다 말할 키워드와 다음 장으로 넘어가는 멘트를 만들어요', undefined, { timeout: 3000 })).toBeTruthy()
  expect(state.canceled).toEqual(['job-1'])
  // 취소를 요청한 버튼이 다시 만들기 버튼이 되어 포커스를 잃지 않는다
  expect(document.activeElement?.textContent).toBe('대본 만들기')
})

test('접기 상태를 기기에 기억한다', async () => {
  setup({ script: made() })
  expect(await (await ready()).findByText('팀 과제')).toBeTruthy()
  const fold = panel().getByRole('button', { name: '접기' })
  expect(fold.getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(fold)
  expect(panel().getByRole('button', { name: '펼치기' }).getAttribute('aria-expanded')).toBe('false')
  expect(panel().getByText('팀 과제').closest('[hidden]')).toBeTruthy()
  expect(localStorage.getItem('teamplespace.scriptCollapsed')).toBe('1')

  for (const session of sessions.splice(0)) session.stop()
  cleanup()
  setup({ script: made() })
  expect(await (await ready()).findByRole('button', { name: '펼치기' })).toBeTruthy()
})

test('서버가 대본을 지원하지 않으면 영역을 보여 주지 않고 대본을 읽지 않는다', async () => {
  const { state } = setup({ script: made(), flag: false })
  expect(await screen.findByRole('region', { name: '슬라이드 편집' })).toBeTruthy()
  expect(screen.queryByRole('region', { name: '발표 대본' })).toBeNull()
  expect(state.gets).toBe(0)
})
