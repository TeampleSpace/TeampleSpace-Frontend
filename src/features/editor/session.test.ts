import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { elementSaveResultSchema } from '../../entities/presentation/schema.ts'
import { exampleSnapshot } from '../../mocks/example.ts'
import { createApiClient } from '../../shared/api/client.ts'
import { createMockServer } from '../../mocks/server.ts'
import { subscribeProjectEvents } from '../presence/projectEvents.ts'
import { createEditorSession, elementLimit, lastSlide, slidesChanged, tooManyElements } from './session.ts'
import type { EditorSession } from './session.ts'
import type { TextElement } from '../../entities/presentation/schema.ts'
import { grownGeometry } from './textFit.ts'

// 저장, 재시도, 충돌, 이벤트 처리를 모킹 서버로 확인한다

// 계약 예제 둘째 슬라이드의 텍스트 요소. 둘 다 처음 버전이 1이다
const projectId = exampleSnapshot.projectId
const slideId = '0193a000-0000-7000-8000-0000000000a2'
const titleId = '0193a000-0000-7000-8000-00000000e011'
const bodyId = '0193a000-0000-7000-8000-00000000e005'
const actorIds: Record<string, string> = {
  'user-a': '0193a000-0000-7000-8000-0000000000d1',
  'user-b': '0193a000-0000-7000-8000-0000000000d2',
  'user-c': '0193a000-0000-7000-8000-0000000000d3',
}

type Call = {
  actor: string
  method: string
  path: string
  key?: string
  body?: string
  lastEventId?: string
  at: number
}

const text = (value: string) => ({ content: { text: value } })
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms)
// 연결과 응답 처리가 여러 단계에 걸쳐 끝날 때까지 기다린다
async function settle() {
  for (let index = 0; index < 10; index += 1) await tick(1)
}

function setup() {
  const server = createMockServer(exampleSnapshot)
  const calls: Call[] = []
  const control: {
    failNextPatch: boolean
    // 이 횟수만큼 삭제 요청이 서버에 닿지 못한다
    failDeletes: number
    // 이 횟수만큼 요소 추가가 서버에 반영되고 응답만 잃는다
    dropPosts: number
    dropNextDeleteResponse: boolean
    snapshotGate?: Promise<void>
    // 스냅샷 요청에 응답하지 않는다. 클라이언트가 기다리기를 그만둬야 끝난다
    hangSnapshot?: boolean
    // 저장은 반영하고 응답만 늦춘다
    patchGate?: Promise<void>
    // 커서 위치 전송만 실패한다
    failPresence?: boolean
    postGate?: Promise<void>
    // 삭제는 반영하고 응답만 늦춘다
    deleteGate?: Promise<void>
    // 요소 추가를 서버가 요소 수 상한으로 거절한다
    limitPosts?: boolean
    // 이벤트 연결마다 다시 동기화하라는 신호만 보내고 닫는다
    resyncAlways?: boolean
  } = {
    failNextPatch: false,
    failDeletes: 0,
    dropPosts: 0,
    dropNextDeleteResponse: false,
  }

  function tracked(actor: string, silentEvents: boolean): typeof fetch {
    const inner = server.fetchAs(actorIds[actor])
    return (input, init = {}) => {
      const headers = new Headers(init.headers)
      const method = init.method ?? 'GET'
      const path = String(input).replace(/^\/v1/, '').replace(/\?.*$/, '')
      calls.push({
        actor,
        method,
        path,
        key: headers.get('Idempotency-Key') ?? undefined,
        body: init.body ? String(init.body) : undefined,
        lastEventId: headers.get('Last-Event-ID') ?? undefined,
        at: Date.now(),
      })
      if (method === 'PATCH' && control.failNextPatch) {
        // 요청이 서버에 닿지 못한 상황
        control.failNextPatch = false
        return Promise.reject(new TypeError('연결 실패'))
      }
      if (silentEvents && path.endsWith('/events')) {
        // 연결은 됐지만 이벤트가 오지 않는 상황
        return Promise.resolve(new Response(new ReadableStream()))
      }
      if (path.endsWith('/presence') && control.failPresence) return Promise.reject(new TypeError('연결 실패'))
      if (path.endsWith('/events') && control.resyncAlways) {
        // 스냅샷이 준 위치를 서버가 받지 않는 상황
        return Promise.resolve(new Response(`event: snapshot_required\ndata: ${JSON.stringify({ projectId })}\n\n`))
      }
      if (method === 'DELETE' && control.failDeletes > 0) {
        control.failDeletes -= 1
        return Promise.reject(new TypeError('연결 실패'))
      }
      if (method === 'DELETE' && control.dropNextDeleteResponse) {
        control.dropNextDeleteResponse = false
        return inner(input, init).then(() => Promise.reject(new TypeError('응답 유실')))
      }
      if (method === 'POST' && path.endsWith('/elements') && control.dropPosts > 0) {
        // 서버는 반영하고 응답만 잃는다
        control.dropPosts -= 1
        return inner(input, init).then(() => Promise.reject(new TypeError('응답 유실')))
      }
      if (method === 'POST' && path.endsWith('/elements') && control.limitPosts) {
        return Promise.resolve(Response.json({ error: { code: 'VALIDATION_FAILED', message: '입력값을 확인해 주세요', retryable: false,
          fieldErrors: [{ field: 'element', code: 'LIMIT_EXCEEDED', message: '요소가 많아요' }] }, requestId: 'limit' }, { status: 422 }))
      }
      if (method === 'POST' && path.endsWith('/elements') && control.postGate) {
        const gate = control.postGate
        return inner(input, init).then((response) => gate.then(() => response))
      }
      if (method === 'DELETE' && control.deleteGate) {
        const gate = control.deleteGate
        return inner(input, init).then((response) => gate.then(() => response))
      }
      if (method === 'PATCH' && control.patchGate) {
        const gate = control.patchGate
        return inner(input, init).then((response) => gate.then(() => response))
      }
      if (path.endsWith('/sync-snapshot') && control.hangSnapshot) {
        return new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true }))
      }
      if (path.endsWith('/sync-snapshot') && control.snapshotGate) {
        // 지금 시점의 스냅샷을 만들어 두고 응답만 늦춘다
        const gate = control.snapshotGate
        return inner(input, init).then((response) => gate.then(() => response))
      }
      return inner(input, init)
    }
  }

  function open(
    actor: string,
    options: { silentEvents?: boolean } & Partial<Parameters<typeof createEditorSession>[0]> = {},
  ) {
    const { silentEvents = false, ...rest } = options
    const fetchImpl = tracked(actor, silentEvents)
    const session = createEditorSession({
      client: createApiClient(fetchImpl),
      fetchImpl,
      projectId,
      ...rest,
    })
    session.start()
    return session
  }

  // 세션을 거치지 않고 서버에 직접 저장하는 다른 사용자
  async function saveDirectly(actor: string, value: string) {
    const element = serverElement()
    await createApiClient(server.fetchAs(actorIds[actor])).request(
      `/slides/${slideId}/elements/${bodyId}`,
      elementSaveResultSchema,
      {
        method: 'PATCH',
        idempotencyKey: crypto.randomUUID(),
        body: {
          generation: 1,
          baseVersion: element.version,
          editGroupId: crypto.randomUUID(),
          clientMutationId: crypto.randomUUID(),
          patch: text(value),
        },
      },
    )
  }

  const serverElement = (id = bodyId) =>
    server
      .getDocument()
      .slides.flatMap((slide) => slide.elements)
      .find((element) => element.id === id)!
  const serverText = (id = bodyId) => {
    const element = serverElement(id)
    return element.type === 'text' ? element.content.text : undefined
  }
  const patches = (actor = 'user-a') =>
    calls.filter((call) => call.actor === actor && call.method === 'PATCH')
  const eventCount = (type: string) =>
    server.events.filter((event) => event.type === type).length

  return { server, calls, control, open, saveDirectly, serverElement, serverText, patches, eventCount }
}

function textOf(session: EditorSession, id = bodyId) {
  const element = session
    .getState()
    .view?.slides.flatMap((slide) => slide.elements)
    .find((candidate) => candidate.id === id)
  return element?.type === 'text' ? element.content.text : undefined
}
const statusOf = (session: EditorSession, id = bodyId) =>
  session.getState().elements[id]?.status
const patchOf = (call: Call) => JSON.parse(call.body ?? '{}')

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

test('시작하면 스냅샷으로 문서를 읽고 이벤트 연결을 연다', async () => {
  const { open, calls } = setup()
  const a = open('user-a')
  await tick()

  expect(a.getState().connection).toBe('online')
  expect(textOf(a)).toBe('조사 결과 요약')
  expect(calls.map((call) => call.path)).toEqual([
    `/projects/${projectId}/sync-snapshot`,
    `/projects/${projectId}/events`,
  ])
  // 구독은 스냅샷이 준 커서 뒤에서 시작한다
  expect(calls[1].lastEventId).toBe('0')
})

test('입력이 이어지는 동안은 보내지 않고 600ms 쉬면 한 번 저장한다', async () => {
  const { open, patches, serverText } = setup()
  const a = open('user-a')
  await tick()

  a.edit(bodyId, text('가'))
  await tick(300)
  a.edit(bodyId, text('가나'))
  await tick(300)
  a.edit(bodyId, text('가나다'))
  expect(patches()).toHaveLength(0)
  expect(statusOf(a)).toBe('dirty')

  await tick(600)
  expect(patches()).toHaveLength(1)
  expect(serverText()).toBe('가나다')
  expect(statusOf(a)).toBe('saved')
})

test('한글 조합 중에는 저장하지 않고 조합이 끝난 글자만 저장한다', async () => {
  const { open, patches, serverText } = setup()
  const a = open('user-a')
  await tick()

  a.edit(bodyId, text('ㅎ'), { composing: true })
  await tick(700)
  a.edit(bodyId, text('하'), { composing: true })
  await tick(700)
  a.edit(bodyId, text('한'), { composing: true })
  await tick(5000)
  // 조합 중 멈춰 있어도 중간 글자를 보내지 않는다
  expect(patches()).toHaveLength(0)
  expect(textOf(a)).toBe('한')

  a.edit(bodyId, text('한'))
  await tick(600)
  expect(patches()).toHaveLength(1)
  expect(patchOf(patches()[0]).patch.content.text).toBe('한')
  expect(serverText()).toBe('한')
})

test('저장 중에 새 입력이 생기면 이전 응답이 화면을 덮지 않고 이어서 저장한다', async () => {
  const { server, open, patches, serverText } = setup()
  const a = open('user-a')
  await tick()
  server.faults.delayMs = 1000

  a.edit(bodyId, text('첫 입력'))
  await tick(600)
  expect(patches()).toHaveLength(1)

  a.edit(bodyId, text('첫 입력에 이어 쓴 내용'))
  await tick(700)
  // 같은 요소는 한 번에 한 요청만 보낸다
  expect(patches()).toHaveLength(1)

  await tick(300)
  // 첫 응답이 도착했지만 화면에는 최신 입력이 그대로 있다
  expect(serverText()).toBe('첫 입력')
  expect(textOf(a)).toBe('첫 입력에 이어 쓴 내용')
  expect(statusOf(a)).not.toBe('saved')
  expect(patches()).toHaveLength(2)
  // 다음 요청은 응답으로 받은 버전을 기준으로 하고 새 키를 쓴다
  expect(patchOf(patches()[1]).baseVersion).toBe(2)
  expect(patches()[1].key).not.toBe(patches()[0].key)

  await tick(1000)
  expect(serverText()).toBe('첫 입력에 이어 쓴 내용')
  expect(statusOf(a)).toBe('saved')
})

test('응답을 잃으면 같은 키, 같은 식별자, 같은 본문으로 다시 보내고 한 번만 반영된다', async () => {
  const { server, open, patches, serverElement } = setup()
  const a = open('user-a', { silentEvents: true })
  await tick()
  server.faults.dropNextResponse = true

  a.edit(bodyId, text('유실 시험'))
  await tick(600)
  expect(serverElement().version).toBe(2)
  expect(statusOf(a)).toBe('saving')

  await tick(1000)
  const [first, second] = patches()
  expect(second.key).toBe(first.key)
  expect(second.body).toBe(first.body)
  // 자기 저장의 재시도가 충돌로 처리되지 않는다
  expect(serverElement().version).toBe(2)
  expect(statusOf(a)).toBe('saved')
})

test('응답을 잃어도 내 저장의 이벤트가 먼저 오면 그것으로 확인 처리한다', async () => {
  const { server, open, patches } = setup()
  const a = open('user-a')
  await tick()
  server.faults.dropNextResponse = true

  a.edit(bodyId, text('이벤트로 확인'))
  await tick(600)
  expect(statusOf(a)).toBe('saved')

  await tick(5000)
  // 이미 확인됐으므로 같은 내용을 다시 보내지 않는다
  expect(patches().filter((call) => patchOf(call).patch)).toHaveLength(1)
})

test('요청이 서버에 닿지 못했을 때도 같은 요청으로 다시 보낸다', async () => {
  const { control, open, patches, serverElement } = setup()
  const a = open('user-a')
  await tick()
  control.failNextPatch = true

  a.edit(bodyId, text('닿지 못한 요청'))
  await tick(600)
  expect(serverElement().version).toBe(1)

  await tick(1000)
  expect(patches()[1].key).toBe(patches()[0].key)
  expect(serverElement().version).toBe(2)
  expect(statusOf(a)).toBe('saved')
})

test('서버 내부 오류는 자동으로 다시 보내지 않고 입력을 남기며 다시 시도하면 같은 요청을 보낸다', async () => {
  const { server, open, patches, serverText } = setup()
  const a = open('user-a')
  await tick()
  server.faults.failNextCode = 'INTERNAL_ERROR'

  a.edit(bodyId, text('서버 오류 시험'))
  await tick(600)
  expect(statusOf(a)).toBe('failed')
  expect(textOf(a)).toBe('서버 오류 시험')
  expect(serverText()).not.toBe('서버 오류 시험')

  await tick(10000)
  expect(patches()).toHaveLength(1)

  a.retry(bodyId)
  await tick()
  expect(patches()[1].key).toBe(patches()[0].key)
  expect(patches()[1].body).toBe(patches()[0].body)
  expect(serverText()).toBe('서버 오류 시험')
  expect(statusOf(a)).toBe('saved')
})

test('저장 실패 뒤 같은 요소를 다시 고치면 남은 요청을 같은 키로 다시 보내고 새 입력도 이어서 저장한다', async () => {
  const { server, open, patches, serverText } = setup()
  const a = open('user-a')
  await tick()
  server.faults.failNextCode = 'INTERNAL_ERROR'

  a.edit(bodyId, text('첫 입력'))
  await tick(600)
  expect(statusOf(a)).toBe('failed')

  a.edit(bodyId, text('다시 고친 입력'))
  await tick(600)
  expect(patches()[1].key).toBe(patches()[0].key)
  expect(patches()[1].body).toBe(patches()[0].body)
  expect(patches()[2].key).not.toBe(patches()[0].key)
  expect(patchOf(patches()[2]).patch).toEqual(text('다시 고친 입력'))
  expect(serverText()).toBe('다시 고친 입력')
  expect(statusOf(a)).toBe('saved')
})

test('편집 세션이 연 이벤트 연결을 접속자 표시와 노트가 같이 쓰고 끝나면 공용 연결로 돌려준다', async () => {
  const { open, calls, server, saveDirectly } = setup()
  const shared = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('중단', 'AbortError')))))
  vi.stubGlobal('fetch', shared)
  try {
    const a = open('user-a')
    const listener = { onOpen: vi.fn(), onMessage: vi.fn(), onClose: vi.fn() }
    const unsubscribe = subscribeProjectEvents(projectId, listener)
    await tick()
    expect(shared).not.toHaveBeenCalled()
    expect(calls.filter((call) => call.path.endsWith('/events'))).toHaveLength(1)
    expect(listener.onOpen).toHaveBeenCalledOnce()
    listener.onOpen.mockClear()

    await saveDirectly('user-b', 'B의 저장')
    await tick()
    expect(listener.onMessage).toHaveBeenCalledWith(expect.objectContaining({ event: 'element.updated' }))

    expect(listener.onClose).not.toHaveBeenCalled()
    server.closeStreams()
    await tick()
    expect(listener.onClose).toHaveBeenCalledOnce()
    await tick(1000)
    expect(listener.onOpen).toHaveBeenCalled()

    a.stop()
    expect(shared).toHaveBeenCalledOnce()
    unsubscribe()
    await tick()
  } finally {
    vi.unstubAllGlobals()
  }
})

test('다른 사람이 먼저 저장했으면 덮어쓰지 않고 두 내용을 함께 남긴다', async () => {
  const { open, patches, saveDirectly, serverText } = setup()
  // 다른 사람의 변경 이벤트를 받기 전에 저장을 시도하는 상황
  const a = open('user-a', { silentEvents: true })
  await tick()
  await saveDirectly('user-b', 'B가 먼저 저장')

  a.edit(bodyId, text('A의 입력'))
  await tick(600)
  await tick()
  expect(statusOf(a)).toBe('conflict')
  expect(serverText()).toBe('B가 먼저 저장')
  expect(textOf(a)).toBe('A의 입력')
  expect(a.getState().elements[bodyId].serverLatest).toMatchObject({
    version: 2,
    content: { text: 'B가 먼저 저장' },
  })

  // 충돌한 요청을 자동으로 다시 보내지 않는다
  const sent = patches().length
  await tick(10000)
  expect(patches()).toHaveLength(sent)

  // 내 입력으로 다시 편집을 골라도 바로 강제 저장하지 않는다
  a.resolveConflict(bodyId, 'mine')
  await tick(5000)
  expect(patches()).toHaveLength(sent)
  expect(textOf(a)).toBe('A의 입력')

  a.edit(bodyId, text('A의 입력을 고쳐 다시 저장'))
  await tick(600)
  expect(patchOf(patches().at(-1)!).baseVersion).toBe(2)
  expect(serverText()).toBe('A의 입력을 고쳐 다시 저장')
})

test('충돌에서 최신 내용으로 계속을 고르면 내 입력을 버리고 서버 내용을 쓴다', async () => {
  const { open, saveDirectly } = setup()
  const a = open('user-a', { silentEvents: true })
  await tick()
  await saveDirectly('user-b', 'B가 먼저 저장')
  a.edit(bodyId, text('A의 입력'))
  await tick(600)
  await tick()

  a.resolveConflict(bodyId, 'server')
  expect(textOf(a)).toBe('B가 먼저 저장')
  expect(statusOf(a)).toBe('clean')
})

test('입력 중인 요소에 다른 사람의 변경이 오면 보내기 전에 충돌로 표시한다', async () => {
  const { open, patches } = setup()
  const a = open('user-a')
  const b = open('user-b')
  await tick()

  a.edit(bodyId, text('A 작성 중'))
  await tick(100)
  b.edit(bodyId, text('B 저장'))
  b.endEdit(bodyId)
  await tick()

  expect(statusOf(a)).toBe('conflict')
  expect(textOf(a)).toBe('A 작성 중')
  await tick(3000)
  expect(patches('user-a')).toHaveLength(0)
})

test('두 세션이 서로 다른 요소를 고치면 충돌 없이 각각 저장되고 서로에게 보인다', async () => {
  const { open, serverText } = setup()
  const a = open('user-a')
  const b = open('user-b')
  await tick()

  a.edit(titleId, text('A가 고친 제목'))
  b.edit(bodyId, text('B가 고친 본문'))
  await tick(600)

  expect(serverText(titleId)).toBe('A가 고친 제목')
  expect(serverText(bodyId)).toBe('B가 고친 본문')
  expect(textOf(a, bodyId)).toBe('B가 고친 본문')
  expect(textOf(b, titleId)).toBe('A가 고친 제목')
  expect(statusOf(a, titleId)).toBe('saved')
  expect(statusOf(b, bodyId)).toBe('saved')
})

test('같은 이벤트가 두 번 와도 한 번만 반영한다', async () => {
  const { server, open } = setup()
  const a = open('user-a')
  const b = open('user-b')
  await tick()
  server.faults.duplicateEvents = true

  b.edit(bodyId, text('중복 시험'))
  b.endEdit(bodyId)
  await tick()

  expect(textOf(a)).toBe('중복 시험')
  expect(statusOf(a)).toBe('clean')
  expect(a.getState().stats.duplicateEvents).toBeGreaterThan(0)
})

test('연결이 끊기면 새 편집을 막고 다시 연결되면 놓친 이벤트를 커서 이후부터 받는다', async () => {
  const { server, calls, open, saveDirectly } = setup()
  const a = open('user-a')
  await tick()

  server.closeStreams()
  await tick()
  expect(a.getState().connection).toBe('offline')
  expect(a.edit(bodyId, text('끊긴 동안의 입력'))).toBe(false)

  await saveDirectly('user-c', '끊긴 동안 C가 저장')
  await tick(1000)

  expect(a.getState().connection).toBe('online')
  expect(textOf(a)).toBe('끊긴 동안 C가 저장')
  // 보낼 입력이 없으면 스냅샷을 다시 읽지 않고 마지막 이벤트 뒤부터 재생받는다
  expect(a.getState().stats.snapshots).toBe(1)
  const reconnect = calls.filter((call) => call.actor === 'user-a').at(-1)
  expect(reconnect).toMatchObject({ path: `/projects/${projectId}/events`, lastEventId: '0' })
})

test('끊기기 전 입력은 현재 탭에 남기고 다시 연결되면 스냅샷과 비교한 뒤 저장한다', async () => {
  const { server, calls, open, serverText } = setup()
  const a = open('user-a')
  await tick()

  a.edit(bodyId, text('끊기기 전 입력'))
  await tick(100)
  server.setOffline(true)
  await tick(1900)
  expect(a.getState().connection).toBe('offline')
  expect(textOf(a)).toBe('끊기기 전 입력')
  expect(serverText()).not.toBe('끊기기 전 입력')

  server.setOffline(false)
  await tick(2000)
  expect(a.getState().connection).toBe('online')
  expect(serverText()).toBe('끊기기 전 입력')
  expect(statusOf(a)).toBe('saved')

  // 스냅샷, 이벤트 연결, 저장 순서로 진행한다
  const order = calls
    .filter((call) => call.actor === 'user-a' && call.path !== '/auth/bootstrap')
    .slice(-3)
    .map((call) => `${call.method} ${call.path.split('/').at(-1)}`)
  expect(order).toEqual(['GET sync-snapshot', 'GET events', `PATCH ${bodyId}`])
})

test('커서가 보관 범위를 벗어나면 스냅샷을 다시 읽어 맞춘다', async () => {
  const { server, open, saveDirectly } = setup()
  const a = open('user-a')
  await tick()

  server.closeStreams()
  await tick()
  await saveDirectly('user-c', '첫 변경')
  await saveDirectly('user-c', '둘째 변경')
  server.dropEventsBefore(3)

  await tick(1000)
  await settle()
  expect(a.getState().stats.snapshots).toBe(2)
  expect(a.getState().connection).toBe('online')
  expect(textOf(a)).toBe('둘째 변경')
})

test('다시 동기화 신호가 이어지면 처음만 바로 읽고 그 뒤로는 간격을 늘리며 오래 이어진 연결 뒤에는 다시 바로 읽는다', async () => {
  const { server, open, calls, control } = setup()
  const a = open('user-a')
  await tick()
  const snapshots = () => calls.filter((call) => call.path.endsWith('/sync-snapshot')).length

  control.resyncAlways = true
  server.closeStreams()
  // 끊긴 연결은 1초 뒤 다시 열리고 첫 신호는 바로 스냅샷을 읽는다
  await tick(1000)
  await settle()
  expect(snapshots()).toBe(2)
  await tick(1000)
  await settle()
  expect(snapshots()).toBe(3)
  await tick(1000)
  await settle()
  expect(snapshots()).toBe(3)
  await tick(1000)
  await settle()
  expect(snapshots()).toBe(4)
  await tick(20000)
  await settle()
  expect(snapshots()).toBeLessThanOrEqual(7)

  control.resyncAlways = false
  await tick(10000)
  await settle()
  expect(a.getState().connection).toBe('online')
  const recovered = snapshots()
  await tick(6000)
  control.resyncAlways = true
  // 오래 이어진 연결이 닫히면 바로 다시 열고 첫 신호도 바로 읽는다
  server.closeStreams()
  await settle()
  expect(snapshots()).toBe(recovered + 1)
})

test('여러 번 저장해도 검토 이력은 하나로 묶이고 2초 쉰 뒤의 입력은 새 묶음이 된다', async () => {
  const { open, eventCount, patches } = setup()
  const a = open('user-a')
  await tick()

  for (let index = 1; index <= 5; index += 1) {
    a.edit(bodyId, text(`입력 ${index}`))
    await tick(700)
  }
  expect(eventCount('element.updated')).toBe(5)
  expect(eventCount('change.created')).toBe(1)
  expect(eventCount('change.finalized')).toBe(0)

  // 시간에 따른 종료는 서버가 판단한다. 클라이언트는 닫는 요청을 보내지 않는다
  await tick(2000)
  expect(patches()).toHaveLength(5)
  expect(eventCount('change.finalized')).toBe(0)

  // 다음 저장에서 서버가 이전 묶음을 닫고 새 묶음이 열린다. 닫힌 묶음을 다시 써서 거절당하지 않는다
  a.edit(bodyId, text('쉰 뒤의 입력'))
  await tick(700)
  expect(patches()).toHaveLength(6)
  expect(eventCount('change.finalized')).toBe(1)
  expect(eventCount('change.created')).toBe(2)
  expect(statusOf(a)).toBe('saved')
})

test('다른 요소로 옮겨 가면 이전 요소의 묶음을 닫는다', async () => {
  const { open, eventCount, patches } = setup()
  const a = open('user-a')
  await tick()

  a.edit(bodyId, text('먼저 고친 요소'))
  await tick(700)
  a.endEdit(bodyId)
  await tick()
  // 내용 없이 묶음만 닫는 요청이 한 번 간다
  expect(patches().filter((call) => !patchOf(call).patch)).toHaveLength(1)
  expect(eventCount('change.finalized')).toBe(1)

  a.edit(titleId, text('다음에 고친 요소'))
  await tick(700)
  expect(eventCount('change.created')).toBe(2)
  expect(eventCount('change.finalized')).toBe(1)
})

test('30초 넘게 이어 쓰면 묶음을 닫고 새 묶음으로 이어 간다', async () => {
  const { open, eventCount, serverText } = setup()
  const a = open('user-a')
  await tick()

  for (let index = 1; index <= 45; index += 1) {
    a.edit(bodyId, text(`입력 ${index}`))
    await tick(700)
  }
  expect(serverText()).toBe('입력 45')
  expect(eventCount('change.created')).toBe(2)
  expect(eventCount('change.finalized')).toBe(1)
})

test('편집을 끝내면 남은 입력을 바로 저장하면서 묶음을 닫는다', async () => {
  const { server, open, patches, serverElement } = setup()
  const a = open('user-a')
  await tick()

  // 끌어서 옮긴 뒤 놓는 동작
  a.edit(bodyId, { geometry: { ...serverElement().geometry, x: 120, y: 200 } })
  a.endEdit(bodyId)
  await tick()

  expect(patches()).toHaveLength(1)
  expect(patchOf(patches()[0]).finalizeGroup).toBe(true)
  expect(serverElement().geometry).toMatchObject({ x: 120, y: 200, width: 1000 })
  expect(server.events.map((event) => event.type)).toEqual([
    'element.updated',
    'change.created',
    'change.finalized',
  ])
})

test('스냅샷 응답이 오지 않으면 제한 시간 뒤 끊고 다시 연결할 때 새 스냅샷을 요청한다', async () => {
  // 요청 제한 시간은 실제 시계를 쓰므로 이 시험만 실제 시간으로 돌린다
  vi.useRealTimers()
  const { server, control, calls, open } = setup()
  const a = open('user-a', { saveDelayMs: 10, requestTimeoutMs: 40 })
  await vi.waitFor(() => expect(a.getState().connection).toBe('online'))
  // 보내지 못한 입력이 남아 있으면 다시 연결할 때 스냅샷부터 읽는다
  server.faults.failNextCode = 'INTERNAL_ERROR'
  a.edit(bodyId, text('남은 입력'))
  await vi.waitFor(() => expect(statusOf(a)).toBe('failed'))

  const snapshots = () => calls.filter((call) => call.actor === 'user-a' && call.path.endsWith('/sync-snapshot')).length
  control.hangSnapshot = true
  server.closeStreams()
  await vi.waitFor(() => expect(snapshots()).toBe(2), { timeout: 3000 })
  await new Promise((done) => setTimeout(done, 100))
  expect(a.getState().connection).toBe('offline')

  // 다시 연결을 누르면 끊긴 요청을 기다리지 않고 새 스냅샷을 요청한다
  control.hangSnapshot = false
  a.reconnect()
  await vi.waitFor(() => expect(a.getState().connection).toBe('online'))
  expect(snapshots()).toBe(3)
  expect(textOf(a)).toBe('남은 입력')
})

test('처리 중이라는 응답을 받으면 알려 준 시간 뒤에 같은 요청을 다시 보낸다', async () => {
  // 요청 제한 시간은 실제 시계를 쓰므로 이 시험만 실제 시간으로 돌린다
  vi.useRealTimers()
  const { server, open, patches, serverElement } = setup()
  const a = open('user-a', {
    silentEvents: true,
    saveDelayMs: 10,
    requestTimeoutMs: 40,
    retryDelaysMs: [10],
  })
  await vi.waitFor(() => expect(a.getState().connection).toBe('online'))
  server.faults.delayMs = 200

  a.edit(bodyId, text('느린 서버'))
  await vi.waitFor(() => expect(statusOf(a)).toBe('saved'), { timeout: 4000 })

  const sent = patches()
  expect(sent).toHaveLength(3)
  expect(new Set(sent.map((call) => call.key)).size).toBe(1)
  expect(new Set(sent.map((call) => call.body)).size).toBe(1)
  // 서버가 알려 준 1초가 지나기 전에는 다시 보내지 않는다
  expect(sent[2].at - sent[1].at).toBeGreaterThanOrEqual(990)
  expect(serverElement().version).toBe(2)
  a.stop()
})

test('첫 스냅샷을 읽지 못하면 바로 되풀이하지 않고 간격을 두고 다시 시도한다', async () => {
  const { server, calls, open } = setup()
  server.setOffline(true)
  const a = open('user-a')
  await settle()
  await tick(500)

  const snapshots = () => calls.filter((call) => call.path.endsWith('/sync-snapshot')).length
  expect(snapshots()).toBe(1)
  expect(a.getState()).toMatchObject({ connection: 'offline', loaded: false })

  server.setOffline(false)
  await tick(1000)
  await settle()
  expect(snapshots()).toBe(2)
  expect(a.getState()).toMatchObject({ connection: 'online', loaded: true })
})

test('프로젝트에 접근할 수 없으면 세션을 멈추고 다시 연결하지 않는다', async () => {
  let requests = 0
  const denied: typeof fetch = () => {
    requests += 1
    return Promise.resolve(
      new Response(
        JSON.stringify({
          error: { code: 'ACCESS_DENIED', message: '프로젝트 접근 권한이 없어요.', retryable: false },
          requestId: 'req_denied',
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } },
      ),
    )
  }
  const session = createEditorSession({
    client: createApiClient(denied),
    fetchImpl: denied,
    projectId,
  })
  session.start()
  await settle()
  await tick(20000)

  expect(requests).toBe(1)
  expect(session.getState().rejected).toMatchObject({ status: 403, code: 'ACCESS_DENIED' })
  expect(session.getState().connection).toBe('offline')
})

test('오래 이어진 구독을 서버가 끝내면 끊김으로 보지 않고 바로 다시 구독한다', async () => {
  const { server, open, saveDirectly } = setup()
  const a = open('user-a')
  await tick(6000)
  const seen: string[] = []
  a.subscribe(() => seen.push(a.getState().connection))

  server.closeStreams()
  await settle()
  expect(seen).not.toContain('offline')
  expect(a.getState().connection).toBe('online')
  expect(a.edit(bodyId, text('이어서 입력'))).toBe(true)

  await saveDirectly('user-c', '다시 구독한 뒤의 변경')
  await settle()
  expect(a.getState().elements[bodyId].status).toBe('conflict')
})

test('문서를 만들기 전에는 읽었다는 표시만 남기고 팀원 수를 알려 준다', async () => {
  const fetchImpl: typeof fetch = (input) =>
    Promise.resolve(
      String(input).includes('/sync-snapshot')
        ? Response.json({ ...exampleSnapshot, presentation: null })
        : new Response(new ReadableStream()),
    )
  const session = createEditorSession({ client: createApiClient(fetchImpl), fetchImpl, projectId })
  session.start()
  await settle()

  expect(session.getState()).toMatchObject({
    loaded: true,
    view: undefined,
    pending: false,
    memberCount: exampleSnapshot.members.length,
  })
  session.stop()
})

test('남은 입력을 바로 보내면 보낸 요청은 남는 입력으로 세지 않고 끊긴 동안의 입력은 남는다', async () => {
  const { server, open, patches, serverText } = setup()
  const a = open('user-a')
  await tick()

  a.edit(bodyId, text('떠나기 전 입력'))
  // 저장 대기 시간을 기다리지 않고 바로 보낸다
  expect(a.flush()).toBe(false)
  await settle()
  expect(patches()).toHaveLength(1)
  expect(serverText()).toBe('떠나기 전 입력')

  a.edit(bodyId, text('끊기기 직전 입력'))
  server.setOffline(true)
  await tick()
  expect(a.flush()).toBe(true)
})

test('문서 교체 이벤트 뒤 스냅샷을 읽지 못하면 다시 연결해 스냅샷부터 읽는다', async () => {
  const encoder = new TextEncoder()
  let push: ((chunk: string) => void) | undefined
  let snapshots = 0
  const fetchImpl: typeof fetch = (input, init) => {
    if (String(input).includes('/sync-snapshot')) {
      snapshots += 1
      // 처음에는 문서가 없고, 이벤트 뒤 첫 조회는 실패하고, 그다음 조회에서 만든 문서를 받는다
      if (snapshots === 1) return Promise.resolve(Response.json({ ...exampleSnapshot, presentation: null, eventCursor: '1' }))
      if (snapshots === 2) return Promise.reject(new TypeError('network'))
      return Promise.resolve(Response.json({ ...exampleSnapshot, eventCursor: '2' }))
    }
    return Promise.resolve(new Response(new ReadableStream({
      // 실제 fetch처럼 연결을 끊으면 스트림도 끝난다
      start(controller) {
        push = (chunk) => controller.enqueue(encoder.encode(chunk))
        init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason))
      },
    })))
  }
  const session = createEditorSession({ client: createApiClient(fetchImpl), fetchImpl, projectId })
  session.start()
  await settle()
  expect(session.getState().view).toBeUndefined()

  push?.(`id: 2\nevent: presentation.replaced\ndata: ${JSON.stringify({
    eventId: '2', projectId, type: 'presentation.replaced', occurredAt: '2026-11-22T00:00:00Z',
    presentationVersion: 1, generation: 1, payload: { presentationId: exampleSnapshot.presentation?.id },
  })}\n\n`)
  await settle()
  await tick(0)
  await settle()

  expect(snapshots).toBe(3)
  expect(session.getState().view?.slides.length).toBe(exampleSnapshot.presentation?.slides.length)
  session.stop()
})

test('내 커서를 짧은 간격으로 모아 보내고 다른 팀원의 커서만 이름과 함께 받는다', async () => {
  const { open, calls } = setup()
  const a = open('user-a')
  const b = open('user-b')
  await settle()
  const presence = () => calls.filter((call) => call.actor === 'user-a' && call.path.endsWith('/presence'))

  // 한꺼번에 움직이면 마지막 위치 하나만 정수로 보낸다
  a.movePointer(slideId, 10.4, 20.6)
  a.movePointer(slideId, 30, 40)
  a.movePointer(slideId, 50.4, 59.6)
  await settle()
  await tick(150)
  expect(presence().map((call) => JSON.parse(call.body!))).toEqual([{ slideId, x: 50, y: 60 }])
  expect(b.getState().cursors).toEqual([{ userId: actorIds['user-a'], slideId, x: 50, y: 60 }])
  expect(b.getState().memberNames[actorIds['user-a']]).toBeTruthy()
  // 내 커서는 내게 오지 않는다
  expect(a.getState().cursors).toEqual([])

  // 움직이지 않아도 서버가 지우기 전에 같은 위치를 다시 알린다
  await tick(5000)
  expect(presence()).toHaveLength(2)

  // 캔버스를 벗어나면 다른 팀원에게서 사라진다
  a.movePointer(null)
  await settle()
  expect(b.getState().cursors).toEqual([])

  // 화면을 떠날 때도 지운다
  a.movePointer(slideId, 5, 5)
  await settle()
  expect(b.getState().cursors).toHaveLength(1)
  a.stop()
  await settle()
  expect(b.getState().cursors).toEqual([])
  b.stop()
})

test('커서 위치 전송이 실패하면 바로 다시 보내지 않고 다음 움직임이나 주기 갱신 때 보낸다', async () => {
  const { open, calls, control } = setup()
  const a = open('user-a')
  await settle()
  const presence = () => calls.filter((call) => call.actor === 'user-a' && call.path.endsWith('/presence'))
  control.failPresence = true
  a.movePointer(slideId, 10, 20)
  await settle()
  expect(presence()).toHaveLength(1)
  // 실패가 이어져도 주기 갱신 간격으로만 보낸다
  await tick(5000)
  expect(presence()).toHaveLength(2)
  await tick(5000)
  expect(presence()).toHaveLength(3)
  // 움직이면 바로 새 위치를 보낸다
  a.movePointer(slideId, 30, 40)
  await settle()
  expect(presence()).toHaveLength(4)
  expect(JSON.parse(presence().at(-1)!.body!)).toEqual({ slideId, x: 30, y: 40 })
  a.stop()
})

test('요소를 지우고 되돌리면 같은 내용의 새 요소가 생기고 다시 실행하면 다시 지운다', async () => {
  const { open, server, eventCount } = setup()
  const a = open('user-a')
  const b = open('user-b')
  await tick()
  const liveIds = (session: EditorSession) =>
    session.getState().view!.slides.find((slide) => slide.id === slideId)!.elements
      .filter((element) => !element.deletedAt).map((element) => element.id)

  await a.deleteElement(bodyId)
  await settle()
  expect(liveIds(a)).not.toContain(bodyId)
  // 다른 팀원 화면에서도 지워진다
  expect(liveIds(b)).not.toContain(bodyId)
  expect(eventCount('element.deleted')).toBe(1)

  expect(await a.undo()).toBe(true)
  await settle()
  const restored = server.getDocument().slides.find((slide) => slide.id === slideId)!.elements.at(-1)!
  expect(restored.id).not.toBe(bodyId)
  expect(restored.type === 'text' && restored.content.text).toBe('조사 결과 요약')
  expect(liveIds(a)).toContain(restored.id)
  // 다른 팀원 화면에도 추가 이벤트로 바로 나타난다
  expect(liveIds(b)).toContain(restored.id)

  expect(await a.redo()).toBe(true)
  await settle()
  expect(liveIds(a)).not.toContain(restored.id)
  expect(await a.redo()).toBe(false)
})

test('글이나 글자 크기를 바꿔 글이 상자를 넘으면 높이를 늘리고 되돌리기 한 번에 함께 돌아온다', async () => {
  const { open, serverElement } = setup()
  // 글자 수와 글자 크기를 곱한 만큼 높이가 필요하다고 잰다
  const a = open('user-a', { fitText: (element) => element.content.text.length * element.style.fontSize })
  await tick()
  const start = serverElement()
  if (start.type !== 'text') throw new Error('글상자가 아니다')
  const { fontSize } = start.style
  const lines = Math.floor(start.geometry.height / fontSize)
  const geometry = () => serverElement().geometry

  // 넘치지 않으면 높이를 바꾸지 않는다
  a.edit(bodyId, text('가'.repeat(lines)))
  a.endEdit(bodyId)
  await settle()
  expect(geometry()).toEqual(start.geometry)

  a.edit(bodyId, text('가'.repeat(lines + 2)))
  a.endEdit(bodyId)
  await settle()
  expect(geometry()).toEqual({ ...start.geometry, height: (lines + 2) * fontSize })

  // 글이 줄어도 줄이지 않는다
  a.edit(bodyId, text('가'))
  a.endEdit(bodyId)
  await settle()
  expect(geometry().height).toBe((lines + 2) * fontSize)

  // 사용자가 높이를 줄이거나 옮기기만 하면 재지 않는다
  a.edit(bodyId, { geometry: { ...geometry(), height: fontSize } })
  a.endEdit(bodyId)
  await settle()
  a.edit(bodyId, { geometry: { ...geometry(), x: start.geometry.x + 5 } })
  a.endEdit(bodyId)
  await settle()
  expect(geometry()).toMatchObject({ x: start.geometry.x + 5, height: fontSize })

  a.edit(bodyId, text('가'.repeat(lines + 5)))
  a.endEdit(bodyId)
  await settle()
  const grown = geometry()
  expect(grown.height).toBe((lines + 5) * fontSize)

  a.edit(bodyId, { style: { ...start.style, fontSize: fontSize * 2 } })
  a.endEdit(bodyId)
  await settle()
  expect(geometry().height).toBe((lines + 5) * fontSize * 2)

  // 되돌리기 한 번에 글자 크기와 높이가 함께 돌아온다
  expect(await a.undo()).toBe(true)
  await settle()
  const back = serverElement()
  expect(back.geometry).toEqual(grown)
  expect(back.type === 'text' && back.style.fontSize).toBe(fontSize)
  expect(await a.undo()).toBe(true)
  await settle()
  expect(geometry().height).toBe(fontSize)
  a.stop()
})

test('너비를 한 자씩 입력하는 동안 늘어난 높이는 편집을 끝내기 전에 원래 높이까지만 돌아간다', async () => {
  const { open, serverElement } = setup()
  // 한 줄에 너비 10당 한 글자가 들어가고 줄마다 20이 필요하다고 잰다
  const a = open('user-a', { fitText: (element) => Math.ceil(element.content.text.length * 10 / element.geometry.width) * 20 })
  await tick()
  const { width, height } = serverElement().geometry
  const live = () => a.getState().view!.slides.flatMap((slide) => slide.elements).find((element) => element.id === bodyId)!.geometry
  a.edit(bodyId, text('가'.repeat(Math.floor(width / 10))))
  a.endEdit(bodyId)
  await settle()
  expect(serverElement().geometry.height).toBe(height)

  // 240을 2, 24, 240 순서로 입력하듯 너비를 바꾼다
  for (const value of [2, 24, width]) a.edit(bodyId, { geometry: { ...live(), width: value } })
  a.endEdit(bodyId)
  await settle()
  expect(serverElement().geometry).toMatchObject({ width, height })

  // 사용자가 높이를 정하면 그 높이를 기준으로 늘린다
  a.edit(bodyId, { geometry: { ...live(), height: 20 } })
  a.edit(bodyId, { geometry: { ...live(), width: width / 2 } })
  a.endEdit(bodyId)
  await settle()
  expect(serverElement().geometry).toMatchObject({ width: width / 2, height: 40 })
  a.stop()
})

test('회전한 글상자는 위쪽 변이 제자리에 있도록 높이를 늘린다', () => {
  const element = { geometry: { x: 100, y: 100, width: 200, height: 80, rotation: 90, z: 1 } } as TextElement
  expect(grownGeometry(element, 120)).toEqual({ x: 80, y: 80, width: 200, height: 120, rotation: 90, z: 1 })
  expect(grownGeometry({ ...element, geometry: { ...element.geometry, rotation: 0 } }, 120)).toMatchObject({ x: 100, y: 100, height: 120 })
})

test('편집을 끝낸 단위로 되돌리고 다시 실행한다', async () => {
  const { open, serverText } = setup()
  const a = open('user-a')
  await tick()

  a.edit(bodyId, text('가'))
  a.edit(bodyId, text('가나'))
  a.endEdit(bodyId)
  await settle()
  expect(serverText()).toBe('가나')

  expect(await a.undo()).toBe(true)
  await settle()
  expect(serverText()).toBe('조사 결과 요약')
  expect(await a.undo()).toBe(false)

  expect(await a.redo()).toBe(true)
  await settle()
  expect(serverText()).toBe('가나')
})

test('요소가 200개인 슬라이드에는 요소를 더 보내지 않고 이유를 알린다', async () => {
  const { open, calls, serverElement } = setup()
  const a = open('user-a')
  await tick()
  const source = serverElement()
  const count = exampleSnapshot.presentation!.slides.find((slide) => slide.id === slideId)!.elements.filter((element) => !element.deletedAt).length
  for (let index = count; index < elementLimit; index += 1) await a.createElement(slideId, source)
  const posts = () => calls.filter((call) => call.method === 'POST' && call.path.endsWith('/elements')).length
  const sent = posts()
  await expect(a.createElement(slideId, source)).rejects.toThrow(tooManyElements)
  expect(posts()).toBe(sent)
})

test('서버가 요소 수 상한으로 거절하면 같은 이유로 알린다', async () => {
  const { open, control, serverElement } = setup()
  const a = open('user-a')
  await tick()
  control.limitPosts = true
  await expect(a.createElement(slideId, serverElement())).rejects.toThrow(tooManyElements)
})

test('붙여넣은 요소를 되돌리면 지운다', async () => {
  const { open, serverElement } = setup()
  const a = open('user-a')
  await tick()

  const source = serverElement()
  const created = await a.createElement(slideId, { ...source, geometry: { ...source.geometry, x: source.geometry.x + 20 } })
  await settle()
  expect(serverElement(created.id).geometry.x).toBe(source.geometry.x + 20)

  expect(await a.undo()).toBe(true)
  await settle()
  expect(serverElement(created.id)).toBeUndefined()
})

test('되돌리기 요청이 실패하면 기록을 남겨 다시 시도할 수 있다', async () => {
  const { open, control, serverElement } = setup()
  const a = open('user-a')
  await tick()

  const created = await a.createElement(slideId, serverElement())
  await settle()
  // 같은 키로 한 번 더 물어보는 것까지 실패한다
  control.failDeletes = 2
  await expect(a.undo()).rejects.toThrow()
  expect(serverElement(created.id)).toBeDefined()

  expect(await a.undo()).toBe(true)
  await settle()
  expect(serverElement(created.id)).toBeUndefined()
})

test('늦게 도착한 스냅샷이 그사이 추가한 요소를 지우지 않는다', async () => {
  const { open, control, serverElement } = setup()
  const a = open('user-a')
  await tick()

  let release = () => {}
  control.snapshotGate = new Promise((resolve) => {
    release = resolve
  })
  const stale = a.refresh()
  await settle()
  const created = await a.createElement(slideId, serverElement())
  control.snapshotGate = undefined
  release()
  await stale
  await settle()

  const live = a.getState().view!.slides.flatMap((slide) => slide.elements).find((element) => element.id === created.id)
  expect(live?.deletedAt).toBeUndefined()
})

test('방향키로 옮긴 뒤 복제하면 복제부터 되돌린다', async () => {
  const { open, serverElement } = setup()
  const a = open('user-a')
  await tick()

  const original = serverElement()
  a.edit(bodyId, { geometry: { ...original.geometry, x: original.geometry.x + 10 } })
  const created = await a.createElement(slideId, { ...original, geometry: { ...original.geometry, x: original.geometry.x + 30 } })
  // 옮긴 위치는 저장 대기 시간이 지나면 저장된다
  await tick(700)
  await settle()
  expect(serverElement().geometry.x).toBe(original.geometry.x + 10)

  expect(await a.undo()).toBe(true)
  await settle()
  expect(serverElement(created.id)).toBeUndefined()
  expect(serverElement().geometry.x).toBe(original.geometry.x + 10)

  expect(await a.undo()).toBe(true)
  await settle()
  expect(serverElement().geometry.x).toBe(original.geometry.x)
})

test('되살리기 응답을 잃은 뒤 다시 시도해도 요소가 하나만 생긴다', async () => {
  const { open, control, server } = setup()
  const a = open('user-a')
  await tick()
  const sameText = () =>
    server.getDocument().slides.find((slide) => slide.id === slideId)!.elements
      .filter((element) => element.type === 'text' && element.content.text === '조사 결과 요약')

  await a.deleteElement(bodyId)
  await settle()
  // 같은 키로 한 번 더 보낸 응답까지 잃는다
  control.dropPosts = 2
  await expect(a.undo()).rejects.toThrow()
  await settle()
  expect(await a.undo()).toBe(true)
  await settle()
  expect(sameText()).toHaveLength(1)

  // 다시 실행하면 그 요소가 지워진다
  expect(await a.redo()).toBe(true)
  await settle()
  expect(sameText()).toHaveLength(0)
})

test('삭제 응답을 잃어도 같은 요청으로 확인하고 되돌릴 수 있다', async () => {
  const { open, control, server } = setup()
  const a = open('user-a', { silentEvents: true })
  await tick()
  const sameText = () =>
    server.getDocument().slides.find((slide) => slide.id === slideId)!.elements
      .filter((element) => element.type === 'text' && element.content.text === '조사 결과 요약')

  control.dropNextDeleteResponse = true
  await a.deleteElement(bodyId)
  expect(sameText()).toHaveLength(0)

  expect(await a.undo()).toBe(true)
  await settle()
  expect(sameText()).toHaveLength(1)
})

test('보내지 못한 입력이 남은 요소가 다른 팀원에게 지워지면 스냅샷에서 지운다', async () => {
  const { open } = setup()
  const a = open('user-a', { silentEvents: true, saveDelayMs: 60000 })
  const b = open('user-b')
  await tick()

  a.edit(bodyId, text('보내지 못한 입력'))
  await b.deleteElement(bodyId)
  await a.refresh()

  const element = a.getState().view!.slides.flatMap((slide) => slide.elements).find((candidate) => candidate.id === bodyId)
  expect(element?.deletedAt).toBeDefined()
  expect(a.getState().pending).toBe(false)
})

test('복제 응답을 잃어도 같은 요청으로 다시 받아 하나만 만든다', async () => {
  const { open, control, server, serverElement } = setup()
  const a = open('user-a', { silentEvents: true })
  await tick()
  const count = () => server.getDocument().slides.find((slide) => slide.id === slideId)!.elements.length
  const before = count()

  control.dropPosts = 1
  const created = await a.createElement(slideId, serverElement())
  expect(count()).toBe(before + 1)

  expect(await a.undo()).toBe(true)
  await settle()
  expect(serverElement(created.id)).toBeUndefined()
  expect(count()).toBe(before)
})

test('같은 요소를 연달아 지워도 삭제 기록은 하나다', async () => {
  const { open, server } = setup()
  const a = open('user-a')
  await tick()
  const sameText = () =>
    server.getDocument().slides.find((slide) => slide.id === slideId)!.elements
      .filter((element) => element.type === 'text' && element.content.text === '조사 결과 요약')

  await Promise.all([a.deleteElement(bodyId), a.deleteElement(bodyId)])
  await a.deleteElement(bodyId)
  await settle()

  expect(await a.undo()).toBe(true)
  await settle()
  expect(await a.undo()).toBe(false)
  expect(sameText()).toHaveLength(1)
})

test('삭제를 확인한 뒤 늦게 온 저장 응답이 요소를 되살리지 않는다', async () => {
  const { open, control, serverElement } = setup()
  const a = open('user-a', { silentEvents: true })
  const b = open('user-b')
  await tick()

  let release = () => {}
  control.patchGate = new Promise((resolve) => {
    release = resolve
  })
  a.edit(bodyId, text('늦게 확인되는 입력'))
  a.endEdit(bodyId)
  await settle()
  expect(serverElement().version).toBe(2)
  control.patchGate = undefined

  await settle()
  await b.deleteElement(bodyId)
  await a.refresh()
  release()
  await settle()

  const element = a.getState().view!.slides.flatMap((slide) => slide.elements).find((candidate) => candidate.id === bodyId)
  expect(element?.deletedAt).toBeDefined()
})

test('충돌 때문에 적용하지 못한 되돌리기는 충돌을 해결한 뒤 다시 할 수 있다', async () => {
  const { open, saveDirectly, serverText } = setup()
  const a = open('user-a', { saveDelayMs: 60000 })
  await tick()

  a.edit(bodyId, text('내 입력'))
  await saveDirectly('user-b', '팀원 입력')
  await settle()
  expect(statusOf(a)).toBe('conflict')

  expect(await a.undo()).toBe(false)
  a.resolveConflict(bodyId, 'mine')
  expect(await a.undo()).toBe(true)
  await settle()
  expect(serverText()).toBe('조사 결과 요약')
})

test('스냅샷을 읽는 동안 팀원이 연달아 추가한 요소가 모두 보인다', async () => {
  const { open, control, serverElement } = setup()
  const a = open('user-a')
  const b = open('user-b')
  await tick()

  let release = () => {}
  control.snapshotGate = new Promise((resolve) => {
    release = resolve
  })
  const stale = a.refresh()
  await settle()
  const first = await b.createElement(slideId, serverElement())
  const second = await b.createElement(slideId, serverElement())
  await settle()
  control.snapshotGate = undefined
  release()
  await stale
  await settle()

  const live = a.getState().view!.slides.flatMap((slide) => slide.elements).filter((element) => !element.deletedAt).map((element) => element.id)
  expect(live).toEqual(expect.arrayContaining([first.id, second.id]))
})

test('추가를 다시 실행하는 응답을 기다리는 사이 한 편집을 먼저 되돌린다', async () => {
  const { open, control, serverText, serverElement, server } = setup()
  const a = open('user-a')
  await tick()
  const live = () => server.getDocument().slides.find((slide) => slide.id === slideId)!.elements.length

  await a.createElement(slideId, serverElement())
  await settle()
  const withCopy = live()
  expect(await a.undo()).toBe(true)
  await settle()

  let release = () => {}
  control.postGate = new Promise((resolve) => {
    release = resolve
  })
  const redoing = a.redo()
  await settle()
  a.edit(titleId, text('기다리는 사이 고친 제목'))
  a.endEdit(titleId)
  await settle()
  control.postGate = undefined
  release()
  expect(await redoing).toBe(true)
  await settle()
  expect(live()).toBe(withCopy)

  // 가장 최근 편집인 제목 수정부터 되돌리고 다시 만든 요소는 남는다
  expect(await a.undo()).toBe(true)
  await settle()
  expect(serverText(titleId)).not.toBe('기다리는 사이 고친 제목')
  expect(live()).toBe(withCopy)
})

test('복제 응답을 기다리는 사이 한 편집을 먼저 되돌린다', async () => {
  const { open, control, serverText, serverElement, server } = setup()
  const a = open('user-a')
  await tick()
  const live = () => server.getDocument().slides.find((slide) => slide.id === slideId)!.elements.length

  let release = () => {}
  control.postGate = new Promise((resolve) => {
    release = resolve
  })
  const creating = a.createElement(slideId, serverElement())
  await settle()
  a.edit(titleId, text('기다리는 사이 고친 제목'))
  a.endEdit(titleId)
  await settle()
  control.postGate = undefined
  release()
  await creating
  await settle()
  const withCopy = live()

  expect(await a.undo()).toBe(true)
  await settle()
  expect(serverText(titleId)).not.toBe('기다리는 사이 고친 제목')
  expect(live()).toBe(withCopy)
})

test('연달아 복제하면 마지막 복제본부터 되돌린다', async () => {
  const { open, control, serverElement } = setup()
  const a = open('user-a')
  await tick()

  let release = () => {}
  control.postGate = new Promise((resolve) => {
    release = resolve
  })
  const source = serverElement()
  const first = a.createElement(slideId, source)
  const second = a.createElement(slideId, { ...source, geometry: { ...source.geometry, x: source.geometry.x + 40 } })
  await settle()
  control.postGate = undefined
  release()
  const [firstCopy, secondCopy] = await Promise.all([first, second])
  await settle()

  expect(await a.undo()).toBe(true)
  await settle()
  expect(serverElement(secondCopy.id)).toBeUndefined()
  expect(serverElement(firstCopy.id)).toBeDefined()
})

test('출처가 있는 요소를 지웠다가 되돌리면 출처도 돌아온다', async () => {
  const { open, server } = setup()
  const a = open('user-a')
  await tick()
  const sourceRefs = [{ materialId: 'material-1', revisionId: 'revision-1', sourceVersion: 1, page: 3 }]

  a.edit(bodyId, { sourceRefs })
  a.endEdit(bodyId)
  await settle()
  await a.deleteElement(bodyId)
  await settle()
  expect(await a.undo()).toBe(true)
  await settle()

  const restored = server.getDocument().slides.find((slide) => slide.id === slideId)!.elements
    .find((element) => element.type === 'text' && element.content.text === '조사 결과 요약')!
  expect(restored.sourceRefs).toEqual(sourceRefs)
})

test('연달아 복제해도 차례가 왔을 때의 슬라이드를 보고 자리를 정한다', async () => {
  const { open, control, serverElement } = setup()
  const a = open('user-a')
  await tick()

  let release = () => {}
  control.postGate = new Promise((resolve) => {
    release = resolve
  })
  const source = serverElement()
  // 같은 자리에 요소가 있으면 20씩 비켜 놓는다
  const arrange = (slide: { elements: { geometry: { x: number } }[] }) => {
    let x = source.geometry.x
    while (slide.elements.some((element) => element.geometry.x === x)) x += 20
    return { ...source, geometry: { ...source.geometry, x } }
  }
  const first = a.createElement(slideId, arrange)
  const second = a.createElement(slideId, arrange)
  await settle()
  control.postGate = undefined
  release()
  const [one, two] = await Promise.all([first, second])
  expect(serverElement(one.id).geometry.x).not.toBe(serverElement(two.id).geometry.x)
})

test('차례를 기다리는 추가가 있으면 미저장으로 알리고 떠나기 전에 막는다', async () => {
  const { open, control, serverElement } = setup()
  const a = open('user-a')
  await tick()

  let release = () => {}
  control.postGate = new Promise((resolve) => {
    release = resolve
  })
  const source = serverElement()
  const first = a.createElement(slideId, source)
  const second = a.createElement(slideId, { ...source, geometry: { ...source.geometry, x: source.geometry.x + 40 } })
  await settle()
  expect(a.getState().pending).toBe(true)
  expect(a.flush()).toBe(true)

  control.postGate = undefined
  release()
  await Promise.all([first, second])
  await settle()
  expect(a.getState().pending).toBe(false)
  expect(a.flush()).toBe(false)
})

const moved = (element: { geometry: { x: number; y: number; width: number; height: number; rotation: number; z: number } }, dx: number) =>
  ({ geometry: { ...element.geometry, x: element.geometry.x + dx } })

test('여러 요소를 함께 옮기면 요소마다 저장하고 되돌리기와 다시 실행이 한 번에 움직인다', async () => {
  const { open, serverElement, patches } = setup()
  const a = open('user-a')
  await tick()
  const title = serverElement(titleId)
  const body = serverElement()

  // 방향키를 두 번 누른 것처럼 이어서 옮긴 뒤 선택을 바꾼다
  expect(a.editMany([{ id: titleId, patch: moved(title, 1) }, { id: bodyId, patch: moved(body, 1) }])).toBe(true)
  a.editMany([{ id: titleId, patch: moved(title, 2) }, { id: bodyId, patch: moved(body, 2) }])
  a.endEdit(titleId)
  a.endEdit(bodyId)
  await settle()
  expect(new Set(patches().map((call) => call.path))).toEqual(new Set([
    `/slides/${slideId}/elements/${titleId}`, `/slides/${slideId}/elements/${bodyId}`,
  ]))
  expect([serverElement(titleId).geometry.x, serverElement().geometry.x]).toEqual([title.geometry.x + 2, body.geometry.x + 2])

  expect(await a.undo()).toBe(true)
  await settle()
  expect([serverElement(titleId).geometry.x, serverElement().geometry.x]).toEqual([title.geometry.x, body.geometry.x])
  expect(await a.undo()).toBe(false)

  expect(await a.redo()).toBe(true)
  await settle()
  expect([serverElement(titleId).geometry.x, serverElement().geometry.x]).toEqual([title.geometry.x + 2, body.geometry.x + 2])
})

test('함께 옮긴 요소 중 하나만 저장에 실패하면 그 요소만 실패로 남고 다시 시도할 수 있다', async () => {
  const { server, open, serverElement } = setup()
  const a = open('user-a')
  await tick()
  const title = serverElement(titleId)
  const body = serverElement()
  server.faults.failNextCode = 'INTERNAL_ERROR'

  a.editMany([{ id: titleId, patch: moved(title, 5) }, { id: bodyId, patch: moved(body, 5) }])
  await tick(600)
  await settle()
  expect(statusOf(a, titleId)).toBe('failed')
  expect(statusOf(a)).toBe('saved')

  a.retry(titleId)
  await settle()
  expect(statusOf(a, titleId)).toBe('saved')
  expect(serverElement(titleId).geometry.x).toBe(title.geometry.x + 5)
})

test('충돌한 요소는 함께 옮기지 않고 나머지만 옮긴다', async () => {
  const { open, saveDirectly, serverElement } = setup()
  const a = open('user-a', { saveDelayMs: 60000 })
  await tick()
  a.edit(bodyId, text('내 입력'))
  await saveDirectly('user-b', '팀원 입력')
  await settle()
  expect(statusOf(a)).toBe('conflict')

  const title = serverElement(titleId)
  const body = serverElement()
  expect(a.editMany([{ id: titleId, patch: moved(title, 3) }, { id: bodyId, patch: moved(body, 3) }])).toBe(true)
  const shown = a.getState().view!.slides.flatMap((slide) => slide.elements)
  expect(shown.find((element) => element.id === titleId)!.geometry.x).toBe(title.geometry.x + 3)
  expect(shown.find((element) => element.id === bodyId)!.geometry.x).toBe(body.geometry.x)
})

test('여러 요소를 지우면 요소마다 삭제를 보내고 되돌리기 한 번으로 모두 되살린다', async () => {
  const { open, calls, server } = setup()
  const a = open('user-a')
  await tick()
  const live = () => server.getDocument().slides.find((slide) => slide.id === slideId)!.elements.filter((element) => !element.deletedAt)
  const count = live().length

  await a.deleteElements([titleId, bodyId])
  await settle()
  expect(calls.filter((call) => call.method === 'DELETE')).toHaveLength(2)
  expect(live()).toHaveLength(count - 2)

  expect(await a.undo()).toBe(true)
  await settle()
  expect(live()).toHaveLength(count)
  expect(live().filter((element) => element.type === 'text').map((element) => element.type === 'text' && element.content.text))
    .toEqual(expect.arrayContaining(['조사 결과 요약']))
  expect(await a.undo()).toBe(false)

  expect(await a.redo()).toBe(true)
  await settle()
  expect(live()).toHaveLength(count - 2)
})

test('옮긴 직후 여러 요소를 지우면 삭제 응답이 늦어도 남은 자동 저장이 끼어들지 않고 모두 지운다', async () => {
  const { open, calls, control, server, serverElement } = setup()
  const a = open('user-a', { saveDelayMs: 10 })
  await tick()
  const live = () => server.getDocument().slides.find((slide) => slide.id === slideId)!.elements.filter((element) => !element.deletedAt)
  const count = live().length
  a.editMany([{ id: titleId, patch: moved(serverElement(titleId), 1) }, { id: bodyId, patch: moved(serverElement(), 1) }])

  let release = () => {}
  control.deleteGate = new Promise((resolve) => {
    release = resolve
  })
  const done = a.deleteElements([titleId, bodyId])
  // 첫 삭제 응답을 기다리는 동안 자동 저장 시간이 지나간다
  await tick(50)
  release()
  control.deleteGate = undefined
  await done
  await settle()
  expect(calls.filter((call) => call.method === 'PATCH')).toHaveLength(0)
  expect(calls.filter((call) => call.method === 'DELETE')).toHaveLength(2)
  expect(live()).toHaveLength(count - 2)
})

test('여러 요소를 지우는 동안 선택을 풀어 편집 종료가 와도 저장을 보내지 않고 모두 지운다', async () => {
  const { open, calls, control, server, serverElement } = setup()
  const a = open('user-a', { saveDelayMs: 10 })
  await tick()
  const live = () => server.getDocument().slides.find((slide) => slide.id === slideId)!.elements.filter((element) => !element.deletedAt)
  const count = live().length
  a.editMany([{ id: titleId, patch: moved(serverElement(titleId), 1) }, { id: bodyId, patch: moved(serverElement(), 1) }])

  let release = () => {}
  control.deleteGate = new Promise((resolve) => {
    release = resolve
  })
  const done = a.deleteElements([titleId, bodyId])
  await tick()
  // 첫 삭제 응답을 기다리는 동안 빈 곳을 눌러 두 요소의 편집이 끝난다
  a.endEdit(titleId)
  a.endEdit(bodyId)
  await tick(50)
  release()
  control.deleteGate = undefined
  await done
  await settle()
  expect(calls.filter((call) => call.method === 'PATCH')).toHaveLength(0)
  expect(calls.filter((call) => call.method === 'DELETE')).toHaveLength(2)
  expect(live()).toHaveLength(count - 2)
})

test('여러 요소를 지우는 동안 편집이 끝나고 삭제가 실패하면 지우지 못한 요소의 입력과 종료를 이어서 저장한다', async () => {
  const { open, calls, control, serverElement } = setup()
  const a = open('user-a', { saveDelayMs: 10 })
  await tick()
  const body = serverElement()
  a.editMany([{ id: titleId, patch: moved(serverElement(titleId), 1) }, { id: bodyId, patch: moved(body, 1) }])

  let release = () => {}
  control.deleteGate = new Promise((resolve) => {
    release = resolve
  })
  const done = a.deleteElements([titleId, bodyId])
  await tick()
  a.endEdit(titleId)
  a.endEdit(bodyId)
  // 첫 요소는 지워지고 두 번째 삭제는 다시 물어도 서버에 닿지 못한다
  control.failDeletes = 2
  release()
  control.deleteGate = undefined
  await expect(done).rejects.toThrow()
  await settle()
  const patches = calls.filter((call) => call.method === 'PATCH')
  expect(patches.length).toBeGreaterThan(0)
  expect(patches.every((call) => call.path.endsWith(bodyId) && JSON.parse(call.body!).finalizeGroup)).toBe(true)
  expect(serverElement(titleId)).toBeUndefined()
  expect(serverElement().geometry.x).toBe(body.geometry.x + 1)
})

test('여러 요소를 지우다 실패하면 지우지 못한 요소의 남은 입력을 이어서 저장한다', async () => {
  const { open, calls, control, serverElement } = setup()
  const a = open('user-a', { saveDelayMs: 10 })
  await tick()
  const title = serverElement(titleId)
  const body = serverElement()
  a.editMany([{ id: titleId, patch: moved(title, 1) }, { id: bodyId, patch: moved(body, 1) }])
  // 첫 삭제가 서버에 닿지 못하고 다시 물어도 닿지 못한다
  control.failDeletes = 2
  await expect(a.deleteElements([titleId, bodyId])).rejects.toThrow()
  await settle()
  expect(calls.filter((call) => call.method === 'DELETE')).toHaveLength(2)
  expect([serverElement(titleId).geometry.x, serverElement().geometry.x]).toEqual([title.geometry.x + 1, body.geometry.x + 1])
})

test('여러 요소를 붙여넣으면 되돌리기 한 번으로 모두 지운다', async () => {
  const { open, serverElement } = setup()
  const a = open('user-a')
  await tick()

  const created = await a.createElements(slideId, [serverElement(titleId), serverElement()])
  await settle()
  expect(created).toHaveLength(2)
  expect(created.every((element) => serverElement(element.id))).toBe(true)

  expect(await a.undo()).toBe(true)
  await settle()
  expect(created.some((element) => serverElement(element.id))).toBe(false)
  expect(await a.undo()).toBe(false)
})

test('여러 요소를 붙여넣어 상한을 넘으면 하나도 보내지 않는다', async () => {
  const { open, calls, serverElement } = setup()
  const a = open('user-a')
  await tick()
  const source = serverElement()
  const count = exampleSnapshot.presentation!.slides.find((slide) => slide.id === slideId)!.elements.filter((element) => !element.deletedAt).length
  for (let index = count; index < elementLimit - 1; index += 1) await a.createElement(slideId, source)
  const posts = () => calls.filter((call) => call.method === 'POST' && call.path.endsWith('/elements')).length
  const sent = posts()
  await expect(a.createElements(slideId, [source, source])).rejects.toThrow(tooManyElements)
  expect(posts()).toBe(sent)
})

const firstSlideId = '0193a000-0000-7000-8000-0000000000a1'
const slideIdsOf = (session: EditorSession) => session.getState().view?.slides.map((slide) => slide.id)

test('슬라이드를 추가, 복제, 옮기고 지우면 다른 세션에도 스냅샷 없이 같은 순서로 보인다', async () => {
  const { open, server, calls } = setup()
  const a = open('user-a')
  const b = open('user-b')
  await tick()

  const added = await a.createSlide(firstSlideId)
  await settle()
  expect(slideIdsOf(a)).toEqual([firstSlideId, added, slideId])
  const post = calls.find((call) => call.method === 'POST' && call.path.endsWith('/slides'))!
  expect(post.key).toBeTruthy()
  expect(patchOf(post)).toMatchObject({ generation: 1, orderVersion: 1, slideId: added, afterSlideId: firstSlideId })

  const copy = await a.createSlide(slideId, slideId)
  await settle()
  await a.moveSlide(copy, 0)
  await settle()
  expect(slideIdsOf(a)).toEqual([copy, firstSlideId, added, slideId])

  await a.deleteSlide(added)
  await settle()
  const order = [copy, firstSlideId, slideId]
  expect(slideIdsOf(a)).toEqual(order)
  expect(slideIdsOf(b)).toEqual(order)
  expect(server.getDocument().slideIds).toEqual(order)
  expect(b.getState().view?.orderVersion).toBe(5)
  expect(b.getState().stats.snapshots).toBe(1)

  // 복제본은 새 요소를 받으므로 고쳐도 원본은 그대로다
  const copied = b.getState().view!.slides[0].elements.find((element) => element.id.endsWith(bodyId))!
  expect(copied.id).not.toBe(bodyId)
  b.edit(copied.id, text('복제본만 고침'))
  b.endEdit(copied.id)
  await settle()
  expect(textOf(a, copied.id)).toBe('복제본만 고침')
  expect(textOf(a)).toBe('조사 결과 요약')
})

test('그사이 다른 팀원이 목록을 바꿨으면 거절을 알리고 최신 순서로 맞춘다', async () => {
  const { open, server } = setup()
  const a = open('user-a', { silentEvents: true })
  const b = open('user-b')
  await tick()

  await b.moveSlide(slideId, 0)
  await settle()
  expect(slideIdsOf(a)).toEqual([firstSlideId, slideId])

  await expect(a.createSlide(firstSlideId)).rejects.toThrow(slidesChanged)
  await settle()
  expect(slideIdsOf(a)).toEqual([slideId, firstSlideId])
  expect(server.getDocument().slides).toHaveLength(2)

  // 다시 시도하면 새 목록 버전으로 반영된다
  await a.createSlide(firstSlideId)
  expect(server.getDocument().slides).toHaveLength(3)
})

test('다른 팀원이 슬라이드를 지우면 그 슬라이드의 되돌리기 기록도 버린다', async () => {
  const { open } = setup()
  const a = open('user-a')
  const b = open('user-b')
  await tick()

  a.edit(bodyId, text('지워질 슬라이드에서 고침'))
  a.endEdit(bodyId)
  await settle()
  await b.deleteSlide(slideId)
  await settle()

  expect(slideIdsOf(a)).toEqual([firstSlideId])
  expect(a.getState().elements[bodyId]).toBeUndefined()
  expect(await a.undo()).toBe(false)
  // 지운 슬라이드에 늦게 온 입력은 받지 않는다
  expect(a.edit(bodyId, text('늦은 입력'))).toBe(false)
  // 마지막 남은 슬라이드는 지우지 않는다
  await expect(a.deleteSlide(firstSlideId)).rejects.toThrow(lastSlide)
})

test('요소 추가를 되돌리는 사이 다른 팀원이 그 슬라이드를 지우면 기록을 버리고 앞 단계는 그대로 되돌린다', async () => {
  const { open, control, serverElement, serverText } = setup()
  const a = open('user-a')
  const b = open('user-b')
  await tick()
  const firstText = '0193a000-0000-7000-8000-00000000e002'
  const original = serverText(firstText)
  a.edit(firstText, text('첫 슬라이드 고침'))
  a.endEdit(firstText)
  await settle()
  await a.createElement(slideId, serverElement())
  await settle()

  // 추가를 되돌리는 삭제 응답이 늦는 사이 슬라이드가 지워진다
  let release!: () => void
  control.deleteGate = new Promise((resolve) => {
    release = resolve
  })
  const undoing = a.undo()
  await settle()
  // 서버는 요청을 처리하고 응답만 늦추므로 지운 이벤트가 먼저 온다
  const deleting = b.deleteSlide(slideId)
  await settle()
  expect(slideIdsOf(a)).toEqual([firstSlideId])
  release()
  control.deleteGate = undefined
  await deleting
  await expect(undoing).resolves.toBe(true)
  await settle()

  // 지운 슬라이드의 기록이 다시 쌓이지 않아 앞의 수정을 되돌리고 다시 실행할 수 있다
  expect(await a.undo()).toBe(true)
  await settle()
  expect(serverText(firstText)).toBe(original)
  expect(await a.undo()).toBe(false)
  expect(await a.redo()).toBe(true)
  await settle()
  expect(serverText(firstText)).toBe('첫 슬라이드 고침')
  expect(await a.redo()).toBe(false)
})

test('연결이 끊긴 동안에는 슬라이드 목록을 바꾸지 않는다', async () => {
  const { open, server, calls } = setup()
  const a = open('user-a')
  await tick()
  server.closeStreams()
  await tick()

  await expect(a.createSlide(firstSlideId)).rejects.toThrow('연결이 복구된 뒤')
  await expect(a.moveSlide(slideId, 0)).rejects.toThrow('연결이 복구된 뒤')
  expect(calls.some((call) => call.path.includes('/slide'))).toBe(false)
})

const backgroundOf = (session: EditorSession) => session.getState().view?.slides.find((slide) => slide.id === slideId)?.background
const slidePatches = (calls: Call[]) => calls.filter((call) => call.method === 'PATCH' && call.path === `/slides/${slideId}`)

test('배경은 바로 보이고 잠시 뒤 마지막 값만 보내며 팀원 화면과 되돌리기에 반영된다', async () => {
  const { server, calls, open } = setup()
  const a = open('user-a')
  const b = open('user-b')
  await settle()

  a.setBackground(slideId, { type: 'color', color: '#111111' })
  a.setBackground(slideId, { type: 'color', color: '#222222' })
  a.endBackground(slideId)
  expect(backgroundOf(a)).toEqual({ type: 'color', color: '#222222' })
  expect(a.getState().backgrounds[slideId]).toBe('saving')
  await tick(300)
  await settle()
  expect(slidePatches(calls).map((call) => patchOf(call).patch.background)).toEqual([{ type: 'color', color: '#222222' }])
  expect(backgroundOf(b)).toEqual({ type: 'color', color: '#222222' })
  expect(a.getState().backgrounds).toEqual({})

  // 이미지의 url은 보내지 않고 서버가 정한 주소를 쓴다
  a.setBackground(slideId, { type: 'image', fileObjectId: 'file-1', url: 'blob:local', fit: 'contain' })
  a.endBackground(slideId)
  await tick(300)
  await settle()
  expect(patchOf(slidePatches(calls).at(-1)!).patch.background).toEqual({ type: 'image', fileObjectId: 'file-1', fit: 'contain' })
  const url = `/v1/projects/${projectId}/images/file-1`
  expect(backgroundOf(a)).toEqual({ type: 'image', fileObjectId: 'file-1', url, fit: 'contain' })
  expect(backgroundOf(b)).toEqual(backgroundOf(a))

  expect(await a.undo()).toBe(true)
  await tick(300)
  await settle()
  expect(backgroundOf(b)).toEqual({ type: 'color', color: '#222222' })
  expect(await a.undo()).toBe(true)
  await tick(300)
  await settle()
  expect(server.getDocument().slides.find((slide) => slide.id === slideId)?.background).toBeUndefined()
  expect(backgroundOf(b)).toBeUndefined()
  expect(await a.redo()).toBe(true)
  await tick(300)
  await settle()
  expect(backgroundOf(b)).toEqual({ type: 'color', color: '#222222' })
  a.stop()
  b.stop()
})

test('두 사람이 잇달아 바꾸면 마지막 저장으로 모두 맞춰진다', async () => {
  const { server, open } = setup()
  const a = open('user-a')
  const b = open('user-b')
  await settle()
  a.setBackground(slideId, { type: 'color', color: '#AA0000' })
  await tick(100)
  b.setBackground(slideId, { type: 'gradient', startColor: '#000000', endColor: '#FFFFFF', angle: 45 })
  await tick(400)
  await settle()
  const last = { type: 'gradient', startColor: '#000000', endColor: '#FFFFFF', angle: 45 }
  expect(server.getDocument().slides.find((slide) => slide.id === slideId)?.background).toEqual(last)
  expect(backgroundOf(a)).toEqual(last)
  expect(backgroundOf(b)).toEqual(last)
  a.stop()
  b.stop()
})

test('배경을 저장하지 못하면 실패로 남기고 다시 시도하면 저장한다', async () => {
  const { server, open } = setup()
  const a = open('user-a')
  await settle()
  server.setOffline(true)
  a.setBackground(slideId, { type: 'color', color: '#123456' })
  a.endBackground(slideId)
  await tick(300)
  await settle()
  expect(a.getState().backgrounds[slideId]).toBe('failed')
  expect(backgroundOf(a)).toEqual({ type: 'color', color: '#123456' })
  server.setOffline(false)
  await tick(5000)
  await settle()
  a.retryBackground(slideId)
  await settle()
  expect(a.getState().backgrounds).toEqual({})
  expect(server.getDocument().slides.find((slide) => slide.id === slideId)?.background).toEqual({ type: 'color', color: '#123456' })
  a.stop()
})

test('떠나기 전 배경은 바로 보내고 차례를 기다리는 값이나 끊긴 동안의 값은 남는 입력으로 센다', async () => {
  const { server, control, calls, open } = setup()
  const a = open('user-a')
  await settle()

  // 기다리지 않고 바로 보내고 보낸 요청은 남는 입력으로 세지 않는다
  a.setBackground(slideId, { type: 'color', color: '#111111' })
  expect(a.flush()).toBe(false)
  await tick(1)
  expect(slidePatches(calls)).toHaveLength(1)
  await settle()

  // 보내는 중에 다시 바꾼 값은 앞 요청이 끝나야 보낼 수 있다
  let release = () => {}
  control.patchGate = new Promise((resolve) => {
    release = resolve
  })
  a.setBackground(slideId, { type: 'color', color: '#222222' })
  await tick(300)
  a.setBackground(slideId, { type: 'color', color: '#333333' })
  expect(a.flush()).toBe(true)
  control.patchGate = undefined
  release()
  await tick(300)
  await settle()
  expect(a.flush()).toBe(false)
  expect(server.getDocument().slides.find((slide) => slide.id === slideId)?.background).toEqual({ type: 'color', color: '#333333' })

  // 연결이 끊긴 뒤의 값
  server.setOffline(true)
  await tick()
  a.setBackground(slideId, { type: 'color', color: '#444444' })
  expect(a.flush()).toBe(true)
  a.stop()
})
