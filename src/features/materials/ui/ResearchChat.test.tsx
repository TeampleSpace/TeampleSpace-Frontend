// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { materialsApi } from '../../../entities/material/api.ts'
import { ApiError } from '../../../shared/api/client.ts'
import type { ApiClient } from '../../../shared/api/client.ts'
import { createResearchApi, researchApi } from '../../../entities/material/research.ts'
import type { Job, Material } from '../../../entities/material/model.ts'
import { SessionContext } from '../../../entities/session/sessionContext.ts'
import type { User } from '../../../entities/session/model.ts'
import { ResearchChat } from './ResearchChat.tsx'
import saved from '../../../../contracts/examples/material-research-save-result.json'

const date = '2026-12-08T00:00:00Z'
const me = { id: 'me', name: '나' }
const job = (id: string, topic: string, requester = me, extra: Partial<Job> = {}): Job => ({
  id, projectId: 'project', type: 'material_research', status: 'succeeded', progress: 100, createdAt: date, updatedAt: date,
  research: { topic, operation: 'new', requester, threadId: 'root' },
  resultRef: { type: 'material_research', topic, markdown: `## ${topic} 정리\n- 핵심 내용 [1]`, sources: [{ title: '참고 문서', url: 'https://example.com/a' }] },
  ...extra,
})
// 말로 추가한 자료. 확인 상태만 쓴다
const memo = (status: 'unverified' | 'verified') => ({ id: 'memo', verification: { status, verifiedBy: null, verifiedAt: null } }) as unknown as Material
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers() })

function mount(threadId: string | null, quote?: { materialId: string; text: string }) {
  const props = { onThread: vi.fn(), onAdded: vi.fn(), onOpenMaterial: vi.fn(), onDirtyChange: vi.fn(), onError: vi.fn() }
  const session = { user: { id: me.id } as User, setUser: vi.fn(), refresh: vi.fn(), capabilities: null, loading: false, error: undefined }
  render(<SessionContext value={session}><ResearchChat projectId="project" threadId={threadId} quote={quote} {...props} /></SessionContext>)
  return props
}

test('새 대화를 시작하면 첫 조사로 대화를 연다', async () => {
  vi.spyOn(researchApi, 'threads').mockResolvedValue({ items: [job('old', '지난 주제', { id: 'other', name: '민지' })], nextCursor: null })
  const start = vi.spyOn(researchApi, 'start').mockResolvedValue({ ...job('root', '스택'), status: 'queued' })
  const props = mount(null)
  expect(await screen.findByRole('button', { name: /지난 주제.*민지 님/ })).toBeTruthy()
  fireEvent.change(screen.getByLabelText('조사할 주제'), { target: { value: ' 스택 ' } })
  expect(props.onDirtyChange).toHaveBeenLastCalledWith(true)
  fireEvent.keyDown(screen.getByLabelText('조사할 주제'), { key: 'Enter' })
  await vi.waitFor(() => expect(props.onThread).toHaveBeenCalledWith('root', true))
  expect(start).toHaveBeenCalledWith('project', '스택', expect.any(String), undefined, undefined)
})

test('내 대화는 결과를 자료로 추가하고 마지막 답변에 이어 묻는다', async () => {
  const root = job('root', '스택')
  vi.spyOn(materialsApi, 'job').mockResolvedValue(root)
  vi.spyOn(researchApi, 'thread').mockResolvedValue({ items: [job('second', '스택 응용')], nextCursor: null })
  const apply = vi.spyOn(researchApi, 'apply').mockResolvedValue({ material: { id: 'memo' } as Material })
  const start = vi.spyOn(researchApi, 'start').mockResolvedValue({ ...job('third', '괄호 검사'), status: 'queued' })
  const props = mount('root')
  const offers = await screen.findAllByText('이 내용을 자료로 추가할까요?')
  expect(offers).toHaveLength(2)
  fireEvent.click(screen.getAllByRole('button', { name: '자료로 추가' })[1])
  await vi.waitFor(() => expect(props.onAdded).toHaveBeenCalledWith({ id: 'memo' }))
  expect(apply).toHaveBeenCalledWith('project', 'second', { title: '스택 응용' })
  fireEvent.click(await screen.findByRole('button', { name: '자료 열기' }))
  expect(props.onOpenMaterial).toHaveBeenCalledWith('memo')

  expect(screen.getByText('자료에 추가해 달라고 말하면 마지막 답변을 자료로 추가해요. 표로 정리해 달라고 함께 말할 수 있어요')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('이어서 묻거나 요청하기'), { target: { value: '괄호 검사 예시' } })
  fireEvent.click(screen.getByRole('button', { name: '보내기' }))
  await vi.waitFor(() => expect(start).toHaveBeenCalledWith('project', '괄호 검사 예시', expect.any(String), { followUpJobId: 'second' }, undefined))
  expect(props.onThread).not.toHaveBeenCalled()
})

test('찾은 웹 이미지는 본문과 출처 사이에 출처 사이트와 함께 보이고 열리지 않으면 대체 글을 보인다', async () => {
  const images = [
    { url: 'https://cdn.example.com/chart.png', alt: '이용률 도표', sourceUrl: 'https://news.example.com/survey' },
    { url: 'https://cdn.example.com/broken.png', alt: '설문 사진', sourceUrl: 'https://blog.example.org/post' },
  ]
  vi.spyOn(materialsApi, 'job').mockResolvedValue(job('root', '스택', me, { resultRef: {
    type: 'material_research', topic: '스택', markdown: '## 스택 정리', sources: [{ title: '참고 문서', url: 'https://example.com/a' }], images,
  } }))
  vi.spyOn(researchApi, 'thread').mockResolvedValue({ items: [job('second', '스택 응용')], nextCursor: null })
  mount('root')
  const title = await screen.findByText('찾은 이미지 2개')
  const links = screen.getAllByRole('link', { name: /새 탭에서 열기$/ })
  expect(links.map((link) => link.getAttribute('aria-label')))
    .toEqual(['이용률 도표, news.example.com, 새 탭에서 열기', '설문 사진, blog.example.org, 새 탭에서 열기'])
  expect([links[0].getAttribute('href'), links[0].getAttribute('target')]).toEqual(['https://news.example.com/survey', '_blank'])
  // 바깥 이미지 요청에 이전 주소를 싣지 않는다
  expect(links[0].querySelector('img')?.getAttribute('referrerpolicy')).toBe('no-referrer')
  fireEvent.error(links[1].querySelector('img')!)
  expect(within(links[1]).getByText('이미지를 열 수 없어요')).toBeTruthy()
  expect(within(links[1]).getByText('blog.example.org')).toBeTruthy()
  // 본문 아래, 출처 위에 두고 이미지가 없는 답변에는 영역을 그리지 않는다
  expect(title.compareDocumentPosition(screen.getAllByText('출처 1개')[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(screen.getAllByText(/^찾은 이미지 \d+개$/)).toHaveLength(1)
  expect(screen.getByText('찾은 이미지 2개도 함께 담겨요')).toBeTruthy()
})

test('다른 팀원의 대화는 읽기만 한다', async () => {
  const other = { id: 'other', name: '민지' }
  vi.spyOn(materialsApi, 'job').mockResolvedValue(job('root', '큐', other))
  vi.spyOn(researchApi, 'thread').mockResolvedValue({ items: [job('next', '원형 큐', other, { status: 'running', resultRef: null })], nextCursor: null })
  mount('root')
  expect(await screen.findByText('민지 님의 대화예요. 읽기만 할 수 있어요.')).toBeTruthy()
  expect(screen.getByText('큐 정리')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '자료로 추가' })).toBeNull()
  expect(screen.queryByRole('button', { name: '조사 취소' })).toBeNull()
  expect(screen.queryByRole('textbox')).toBeNull()
})

test('대화를 열면 맨 아래에 두고 위를 읽는 중에 답변이 와도 끌어내리지 않으며 맨 아래로 버튼을 보인다', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const original = HTMLElement.prototype.scrollTo
  const scrollTo = vi.fn()
  HTMLElement.prototype.scrollTo = scrollTo
  try {
    vi.spyOn(materialsApi, 'job').mockResolvedValue(job('root', '큐'))
    vi.spyOn(researchApi, 'thread')
      .mockResolvedValueOnce({ items: [job('next', '원형 큐', me, { status: 'running', resultRef: null })], nextCursor: null })
      .mockResolvedValue({ items: [job('next', '원형 큐')], nextCursor: null })
    mount('root')
    expect(screen.getByRole('status').textContent).toBe('대화를 불러오고 있어요.')
    expect(await screen.findByText('웹에서 자료를 찾고 정리하는 중이에요')).toBeTruthy()
    // 맨 아래로 옮기는 일은 그린 뒤의 효과에서 한다
    await waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: 'instant' }))
    const log = screen.getByRole('log')
    const set = (name: string, value: number) => Object.defineProperty(log, name, { configurable: true, value })
    set('scrollHeight', 1000); set('clientHeight', 300); set('scrollTop', 700)
    fireEvent.scroll(log)
    expect(screen.queryByRole('button', { name: '맨 아래로' })).toBeNull()
    set('scrollTop', 200)
    fireEvent.scroll(log)
    scrollTo.mockClear()
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(await screen.findByText('원형 큐 정리')).toBeTruthy()
    // 답변을 그린 뒤의 효과까지 끝낸 다음에 끌어내리지 않았는지 본다
    await act(async () => {})
    expect(scrollTo).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '맨 아래로' }))
    expect(scrollTo).toHaveBeenCalledWith({ top: 1000 })
    expect(document.activeElement).toBe(screen.getByRole('textbox'))
    expect(screen.queryByRole('button', { name: '맨 아래로' })).toBeNull()
  } finally { HTMLElement.prototype.scrollTo = original }
})

test('없는 대화는 다시 읽지 않고 다시 불러오기를 기다린다', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const missing = new ApiError(404, { error: { code: 'NOT_FOUND', message: '대상을 찾을 수 없어요.', retryable: false }, requestId: 'request' })
  const read = vi.spyOn(materialsApi, 'job').mockRejectedValue(missing)
  vi.spyOn(researchApi, 'thread').mockResolvedValue({ items: [], nextCursor: null })
  mount('missing')
  expect(await screen.findByText('대상을 찾을 수 없어요.')).toBeTruthy()
  await act(() => vi.advanceTimersByTimeAsync(30_000))
  expect(read).toHaveBeenCalledTimes(1)
})

test('지난 대화가 많으면 다음 쪽을 이어서 보여 준다', async () => {
  const other = { id: 'other', name: '민지' }
  const threads = vi.spyOn(researchApi, 'threads')
    .mockResolvedValueOnce({ items: [job('a', '첫 주제', other)], nextCursor: 'next' })
    .mockResolvedValueOnce({ items: [job('a', '첫 주제', other), job('b', '오래된 주제', other)], nextCursor: null })
  const props = mount(null)
  fireEvent.click(await screen.findByRole('button', { name: '지난 대화 더 보기' }))
  fireEvent.click(await screen.findByRole('button', { name: /오래된 주제/ }))
  expect(props.onThread).toHaveBeenCalledWith('b')
  expect(threads).toHaveBeenLastCalledWith('project', 'next')
  expect(screen.getAllByRole('button', { name: /첫 주제/ })).toHaveLength(1)
  expect(screen.queryByRole('button', { name: '지난 대화 더 보기' })).toBeNull()
})

const follow = (id: string, topic: string, after: string, extra: Partial<Job> = {}) =>
  job(id, topic, me, { research: { topic, operation: 'new', requester: me, threadId: 'root', followUpJobId: after }, ...extra })

test('말로 추가한 답변은 추가 결과를 위에 두고 추가한 내용을 접고 펼친다', async () => {
  vi.spyOn(materialsApi, 'get').mockResolvedValue(memo('unverified'))
  vi.spyOn(materialsApi, 'job').mockResolvedValue(job('root', '생성형 AI', me, { research: { topic: '생성형 AI', operation: 'new', requester: me, threadId: 'root', appliedMaterialId: 'memo' } }))
  vi.spyOn(researchApi, 'thread').mockResolvedValue({ items: [follow('save', saved.topic, 'root', { resultRef: saved, research: { topic: saved.topic, operation: 'new', requester: me, threadId: 'root', followUpJobId: 'root', appliedMaterialId: 'memo' } })], nextCursor: null })
  const props = mount('root')
  expect(await screen.findByText('확인 전')).toBeTruthy()
  expect(screen.getByRole('region', { name: '자료 조사' })).toBeTruthy()
  expect(screen.getByText(/자료에 추가$/)).toBeTruthy()
  // 확인 안내는 자료의 내용 확인 상자에만 둔다
  expect(screen.queryByText(/자료에서 내용을 확인해 주세요/)).toBeNull()
  expect(screen.queryByRole('button', { name: '자료로 추가' })).toBeNull()
  // 표로 다시 쓴 본문은 펼친 채로 시작한다
  const toggle = screen.getByRole('button', { name: '추가한 내용 접기' })
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByRole('table')).toBeTruthy()
  fireEvent.click(toggle)
  expect(screen.getByRole('button', { name: '추가한 내용 보기' }).getAttribute('aria-expanded')).toBe('false')
  expect(screen.queryByRole('table')).toBeNull()
  const open = screen.getAllByRole('button', { name: '자료 열기' })
  expect(open).toHaveLength(2)
  fireEvent.click(open[1])
  expect(props.onOpenMaterial).toHaveBeenCalledWith('memo')
})

test('앞선 답변을 그대로 추가하면 추가한 내용을 접은 채로 시작한다', async () => {
  const root = job('root', '스택')
  vi.spyOn(materialsApi, 'job').mockResolvedValue(root)
  vi.spyOn(researchApi, 'thread').mockResolvedValue({ items: [follow('save', '자료에 추가해 줘', 'root', { resultRef: { ...root.resultRef, action: 'save' } })], nextCursor: null })
  mount('root')
  expect((await screen.findByRole('button', { name: '추가한 내용 보기' })).getAttribute('aria-expanded')).toBe('false')
})

test('형태만 바꾼 답변은 조사한 질문을 제목으로 자료에 추가한다', async () => {
  const root = job('root', '스택')
  vi.spyOn(materialsApi, 'job').mockResolvedValue(root)
  vi.spyOn(researchApi, 'thread').mockResolvedValue({ items: [follow('rewrite', '표로 바꿔 줘', 'root', { resultRef: { ...root.resultRef, action: 'rewrite', markdown: '| 항목 | 값 |\n| --- | --- |\n| 스택 | 후입선출 [1] |' } })], nextCursor: null })
  const apply = vi.spyOn(researchApi, 'apply').mockResolvedValue({ material: { id: 'memo' } as Material })
  mount('root')
  expect(await screen.findByText(/형태만 바꿈$/)).toBeTruthy()
  fireEvent.click(screen.getAllByRole('button', { name: '자료로 추가' })[1])
  await vi.waitFor(() => expect(apply).toHaveBeenCalledWith('project', 'rewrite', { title: '스택' }))
})

test('이어 보낸 요청은 확인 중으로 보이고 말로 추가가 끝나면 자료 목록을 다시 읽게 한다', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.spyOn(materialsApi, 'get').mockResolvedValue(memo('unverified'))
  const root = job('root', '스택')
  vi.spyOn(materialsApi, 'job').mockResolvedValueOnce(root)
    .mockResolvedValue({ ...root, research: { ...root.research!, appliedMaterialId: 'memo' } })
  vi.spyOn(researchApi, 'thread').mockResolvedValueOnce({ items: [follow('save', '자료에 추가해 줘', 'root', { status: 'running', resultRef: null })], nextCursor: null })
    .mockResolvedValue({ items: [follow('save', '자료에 추가해 줘', 'root', { resultRef: { ...root.resultRef, action: 'save' }, research: { topic: '자료에 추가해 줘', operation: 'new', requester: me, threadId: 'root', followUpJobId: 'root', appliedMaterialId: 'memo' } })], nextCursor: null })
  const props = mount('root')
  expect(await screen.findByText('요청을 확인하고 있어요')).toBeTruthy()
  expect(screen.getByText('조사가 끝나면 이어서 물어볼 수 있어요.')).toBeTruthy()
  await act(() => vi.advanceTimersByTimeAsync(2000))
  await vi.waitFor(() => expect(props.onAdded).toHaveBeenCalledWith())
  expect(screen.getByText('자료로 추가했어요.')).toBeTruthy()
  expect(await screen.findByText('확인 전')).toBeTruthy()
})

test('말로 추가한 자료를 팀원이 확인했으면 확인 전 대신 확인 완료를 보여 준다', async () => {
  const get = vi.spyOn(materialsApi, 'get').mockResolvedValue(memo('verified'))
  vi.spyOn(materialsApi, 'job').mockResolvedValue(job('root', '생성형 AI'))
  vi.spyOn(researchApi, 'thread').mockResolvedValue({ items: [follow('save', saved.topic, 'root', { resultRef: saved, research: { topic: saved.topic, operation: 'new', requester: me, threadId: 'root', followUpJobId: 'root', appliedMaterialId: 'memo' } })], nextCursor: null })
  mount('root')
  expect(await screen.findByText('확인 완료')).toBeTruthy()
  expect(screen.queryByText('확인 전')).toBeNull()
  expect(get).toHaveBeenCalledWith('memo', expect.any(AbortSignal))
})

test('이어 보낸 요청이 실패하면 자료가 추가되지 않았다고 알린다', async () => {
  vi.spyOn(materialsApi, 'job').mockResolvedValue(job('root', '스택'))
  vi.spyOn(researchApi, 'thread').mockResolvedValue({ items: [follow('save', '자료에 추가해 줘', 'root', {
    status: 'failed', resultRef: null, error: { code: 'JOB_RESEARCH_INVALID_RESULT', message: '요청을 처리한 결과를 읽지 못했어요.', retryable: false } })], nextCursor: null })
  mount('root')
  expect((await screen.findByRole('alert')).textContent).toBe('요청을 처리한 결과를 읽지 못했어요. 자료는 추가되지 않았어요. 같은 내용을 다시 보내 보세요')
})

test('답변이 없는 대화에는 말로 추가하는 안내를 두지 않는다', async () => {
  vi.spyOn(materialsApi, 'job').mockResolvedValue(job('root', '자료에 추가해 줘', me, { status: 'failed', resultRef: null }))
  vi.spyOn(researchApi, 'thread').mockResolvedValue({ items: [], nextCursor: null })
  mount('root')
  expect(await screen.findByLabelText('조사할 주제')).toBeTruthy()
  expect(screen.queryByText(/자료에 추가해 달라고 말하면/)).toBeNull()
  expect(screen.getByRole('button', { name: '조사 시작' })).toBeTruthy()
})

test('말로 추가를 보낸 뒤 대화를 떠났다가 끝난 뒤 다시 열면 자료 목록을 다시 읽게 한다', async () => {
  const root = job('root', '스택')
  const saving = follow('save', '자료에 추가해 줘', 'root', { status: 'running', resultRef: null })
  vi.spyOn(materialsApi, 'job').mockResolvedValueOnce(root)
    .mockResolvedValue({ ...root, research: { ...root.research!, appliedMaterialId: 'memo' } })
  vi.spyOn(researchApi, 'thread').mockResolvedValueOnce({ items: [saving], nextCursor: null })
    .mockResolvedValue({ items: [follow('save', '자료에 추가해 줘', 'root', { resultRef: { ...root.resultRef, action: 'save' }, research: { topic: '자료에 추가해 줘', operation: 'new', requester: me, threadId: 'root', followUpJobId: 'root', appliedMaterialId: 'memo' } })], nextCursor: null })
  const before = mount('root')
  expect(await screen.findByText('요청을 확인하고 있어요')).toBeTruthy()
  cleanup()
  expect(before.onAdded).not.toHaveBeenCalled()

  // 대화별로 다시 마운트되어 지켜보던 요청이 비어 있어도 처음 읽은 대화에 추가된 자료가 있으면 목록을 다시 읽는다
  const after = mount('root')
  await vi.waitFor(() => expect(after.onAdded).toHaveBeenCalledWith())
  expect(await screen.findByText('자료로 추가했어요.')).toBeTruthy()
})

test('두 조회가 추가 완료를 다르게 보면 대화를 한 번 더 읽어 앞선 답변의 추가 버튼을 거둔다', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const root = job('root', '스택')
  // 앞선 답변은 추가가 끝나기 전에 읽고 이어 묻기 목록은 끝난 뒤에 읽은 경우
  const read = vi.spyOn(materialsApi, 'job').mockResolvedValueOnce(root).mockResolvedValueOnce(root)
    .mockResolvedValue({ ...root, research: { ...root.research!, appliedMaterialId: 'memo' } })
  vi.spyOn(researchApi, 'thread').mockResolvedValueOnce({ items: [follow('save', '자료에 추가해 줘', 'root', { status: 'running', resultRef: null })], nextCursor: null })
    .mockResolvedValue({ items: [follow('save', '자료에 추가해 줘', 'root', { resultRef: { ...root.resultRef, action: 'save' }, research: { topic: '자료에 추가해 줘', operation: 'new', requester: me, threadId: 'root', followUpJobId: 'root', appliedMaterialId: 'memo' } })], nextCursor: null })
  const props = mount('root')
  expect(await screen.findByRole('button', { name: '자료로 추가' })).toBeTruthy()
  await act(() => vi.advanceTimersByTimeAsync(2000))
  await vi.waitFor(() => expect(props.onAdded).toHaveBeenCalledWith())
  await vi.waitFor(() => expect(screen.queryByRole('button', { name: '자료로 추가' })).toBeNull())
  expect(read).toHaveBeenCalledTimes(3)
  // 다시 읽은 뒤에는 지켜볼 요청이 없어 조회를 멈춘다
  await act(() => vi.advanceTimersByTimeAsync(6000))
  expect(read).toHaveBeenCalledTimes(3)
})

test('대화를 읽는 동안이나 읽지 못한 동안에는 입력창을 보이지 않는다', async () => {
  let release = () => {}
  vi.spyOn(materialsApi, 'job').mockReturnValueOnce(new Promise((resolve) => { release = () => resolve(job('root', '큐')) }))
    .mockRejectedValue(new TypeError('끊김'))
  vi.spyOn(researchApi, 'thread').mockResolvedValue({ items: [], nextCursor: null })
  mount('root')
  expect(screen.queryByRole('textbox')).toBeNull()
  release()
  expect(await screen.findByRole('textbox')).toBeTruthy()
  cleanup()
  mount('missing')
  expect(await screen.findByRole('button', { name: '다시 불러오기' })).toBeTruthy()
  expect(screen.queryByRole('textbox')).toBeNull()
})

test('이어 묻기가 한 쪽을 넘으면 다음 쪽까지 이어 읽는다', async () => {
  const request = vi.fn(async (path: string) => new URL(path, 'http://local').searchParams.get('cursor')
    ? { items: [job('first', '처음 질문')], nextCursor: null }
    : { items: [job('latest', '마지막 질문')], nextCursor: 'page-2' })
  const api = createResearchApi({ request } as unknown as ApiClient)
  const thread = await api.thread('project', 'root')
  expect(thread.items.map((item) => item.id)).toEqual(['latest', 'first'])
  expect(new URL(request.mock.calls[1][0], 'http://local').searchParams.get('cursor')).toBe('page-2')
})

test('맨 아래를 보던 중에 대화 영역 높이가 바뀌면 바로 맨 아래로 맞추고 위를 읽는 중이면 그대로 둔다', async () => {
  const original = HTMLElement.prototype.scrollTo
  const scrollTo = vi.fn()
  HTMLElement.prototype.scrollTo = scrollTo
  let resized = () => {}
  vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { resized = callback } observe() {} disconnect() {} })
  try {
    vi.spyOn(materialsApi, 'job').mockResolvedValue(job('root', '큐'))
    vi.spyOn(researchApi, 'thread').mockResolvedValue({ items: [job('next', '원형 큐')], nextCursor: null })
    mount('root')
    expect(await screen.findByText('원형 큐 정리')).toBeTruthy()
    const log = screen.getByRole('log')
    const set = (name: string, value: number) => Object.defineProperty(log, name, { configurable: true, value })
    set('scrollHeight', 1000); set('clientHeight', 300); set('scrollTop', 700)
    fireEvent.scroll(log)
    scrollTo.mockClear()
    // 위쪽 띠가 생겨 대화 영역이 줄었다
    set('clientHeight', 238)
    resized()
    expect(scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'instant' })
    // 위를 읽는 중이면 높이가 바뀌어도 읽던 자리를 두고 맨 아래로 버튼을 보인다
    set('scrollTop', 200)
    fireEvent.scroll(log)
    scrollTo.mockClear()
    resized()
    expect(scrollTo).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '맨 아래로' })).toBeTruthy()
  } finally { HTMLElement.prototype.scrollTo = original; vi.unstubAllGlobals() }
})

test('고른 글을 인용 상자로 붙여 질문과 함께 보내고 지우면 일반 질문으로 보낸다', async () => {
  vi.spyOn(researchApi, 'threads').mockResolvedValue({ items: [], nextCursor: null })
  const start = vi.spyOn(researchApi, 'start').mockResolvedValue({ ...job('root', '더 알려 줘'), status: 'queued' })
  const props = mount(null, { materialId: 'memo', text: '  교내 카페 컵 배출량은 하루 평균 1200개다 ' })
  expect(screen.getByText('교내 카페 컵 배출량은 하루 평균 1200개다')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('조사할 주제'), { target: { value: '더 알려 줘' } })
  fireEvent.click(screen.getByRole('button', { name: '조사 시작' }))
  await vi.waitFor(() => expect(props.onThread).toHaveBeenCalledWith('root', true))
  expect(start).toHaveBeenCalledWith('project', '더 알려 줘', expect.any(String), undefined, { materialId: 'memo', text: '교내 카페 컵 배출량은 하루 평균 1200개다' })
  expect(screen.queryByText('인용한 글')).toBeNull()

  cleanup()
  mount(null, { materialId: 'memo', text: '지울 인용' })
  fireEvent.click(screen.getByRole('button', { name: '인용 지우기' }))
  expect(screen.queryByText('지울 인용')).toBeNull()
  expect(document.activeElement).toBe(screen.getByLabelText('조사할 주제'))
  fireEvent.change(screen.getByLabelText('조사할 주제'), { target: { value: '일반 질문' } })
  fireEvent.click(screen.getByRole('button', { name: '조사 시작' }))
  await vi.waitFor(() => expect(start).toHaveBeenLastCalledWith('project', '일반 질문', expect.any(String), undefined, undefined))
})

test('긴 인용은 상한까지만 보내고 줄였다고 알리며 대화에는 질문이 인용한 글을 보인다', async () => {
  vi.spyOn(researchApi, 'threads').mockResolvedValue({ items: [], nextCursor: null })
  const start = vi.spyOn(researchApi, 'start').mockResolvedValue({ ...job('root', '요약해 줘'), status: 'queued' })
  mount(null, { materialId: 'memo', text: '가'.repeat(3200) })
  expect(screen.getByText('글이 길어 앞의 3,000자만 보내요').getAttribute('role')).toBe('status')
  fireEvent.change(screen.getByLabelText('조사할 주제'), { target: { value: '요약해 줘' } })
  fireEvent.click(screen.getByRole('button', { name: '조사 시작' }))
  await vi.waitFor(() => expect(start).toHaveBeenCalled())
  expect(start.mock.calls[0][4]?.text).toHaveLength(3000)

  cleanup()
  const quoted = job('root', '이 부분을 더 자세히 조사해 줘', me, { research: { topic: '이 부분을 더 자세히 조사해 줘', operation: 'new', requester: me, threadId: 'root', quote: { materialId: 'memo', text: '하루 평균 1200개' } } })
  vi.spyOn(materialsApi, 'job').mockResolvedValue(quoted)
  vi.spyOn(researchApi, 'thread').mockResolvedValue({ items: [], nextCursor: null })
  mount('root')
  expect((await screen.findByLabelText('인용한 글')).textContent).toBe('하루 평균 1200개')
})

test('인용 상자와 대화의 인용은 마크다운으로 그리고 보내는 글은 마크다운 그대로 보낸다', async () => {
  vi.spyOn(researchApi, 'threads').mockResolvedValue({ items: [], nextCursor: null })
  const start = vi.spyOn(researchApi, 'start').mockResolvedValue({ ...job('root', '정리해 줘'), status: 'queued' })
  const table = '## 결과\n\n| 항목 | 값 |\n| --- | --- |\n| 속도 | 120 |\n\n- **굵은** 항목'
  mount(null, { materialId: 'memo', text: table })
  const box = screen.getByText('인용한 글').closest('figure')!
  expect(box.querySelector('table')).not.toBeNull()
  expect(box.querySelector('h2')?.textContent).toBe('결과')
  expect(box.querySelector('strong')?.textContent).toBe('굵은')
  expect(box.textContent).not.toMatch(/[|*]/)
  fireEvent.change(screen.getByLabelText('조사할 주제'), { target: { value: '정리해 줘' } })
  fireEvent.click(screen.getByRole('button', { name: '조사 시작' }))
  await vi.waitFor(() => expect(start).toHaveBeenCalled())
  expect(start.mock.calls[0][4]?.text).toBe(table)

  // 3000자에서 표 가운데가 잘려도 표로 그린다
  cleanup()
  const rows = Array.from({ length: 200 }, (_, index) => `| 행 ${index} | 값 ${index} |`).join('\n')
  const cut = `| 항목 | 값 |\n| --- | --- |\n${rows}`.slice(0, 3000)
  const quoted = job('root', '이어서 정리해 줘', me, { research: { topic: '이어서 정리해 줘', operation: 'new', requester: me, threadId: 'root', quote: { materialId: 'memo', text: cut } } })
  vi.spyOn(materialsApi, 'job').mockResolvedValue(quoted)
  vi.spyOn(researchApi, 'thread').mockResolvedValue({ items: [], nextCursor: null })
  mount('root')
  const history = await screen.findByLabelText('인용한 글')
  expect(history.querySelectorAll('tr').length).toBeGreaterThan(100)
  expect(history.textContent).not.toContain('|')
})
