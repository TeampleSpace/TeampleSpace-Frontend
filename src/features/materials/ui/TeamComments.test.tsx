// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { materialsApi } from '../../../entities/material/api.ts'
import { SessionContext } from '../../../entities/session/sessionContext.ts'
import { commentRefreshMs, TeamComments } from './TeamComments.tsx'
import { commentLink } from '../commentAnchors.ts'

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers() })

test('숨긴 탭에서는 댓글 주기 조회를 쉬고 다시 보이면 이어서 읽는다', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  let visibility: DocumentVisibilityState = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  const read = vi.spyOn(materialsApi, 'comments').mockResolvedValue({ items: [], nextCursor: null })
  vi.spyOn(materialsApi, 'note').mockResolvedValue({ markdown: '' } as Awaited<ReturnType<typeof materialsApi.note>>)
  render(<SessionContext value={{ user: null, setUser: vi.fn(), refresh: vi.fn(), capabilities: null, loading: false, error: undefined }}>
    <TeamComments materialId="memo" onDirtyChange={vi.fn()} onError={vi.fn()} />
  </SessionContext>)
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1))
  await vi.advanceTimersByTimeAsync(commentRefreshMs)
  expect(read).toHaveBeenCalledTimes(2)
  visibility = 'hidden'
  await vi.advanceTimersByTimeAsync(commentRefreshMs * 4)
  expect(read).toHaveBeenCalledTimes(2)
  visibility = 'visible'
  await vi.advanceTimersByTimeAsync(commentRefreshMs)
  expect(read).toHaveBeenCalledTimes(3)
})

test('고른 글에 단 노트를 위치와 함께 보내고 누구나 해결하고 다시 연다', async () => {
  const link = commentLink()
  const reveal = vi.fn(() => true)
  link.reveal = reveal
  const anchor = { exact: '하루 평균 1200개', prefix: '배출량은 ' }
  const base = { materialId: 'memo', author: { userId: 'u2', name: '민지' }, createdAt: '2026-12-14T00:00:00Z' }
  vi.spyOn(materialsApi, 'comments').mockResolvedValue({ items: [], nextCursor: null })
  vi.spyOn(materialsApi, 'note').mockResolvedValue({ markdown: '' } as Awaited<ReturnType<typeof materialsApi.note>>)
  const add = vi.spyOn(materialsApi, 'addComment').mockImplementation(async (_id, body, _key, sent) => ({ ...base, id: 'n1', body, anchor: sent }))
  const resolve = vi.spyOn(materialsApi, 'resolveComment').mockImplementation(async (_id, id, resolved) => ({
    ...base, id, body: '출처 확인', anchor, ...(resolved ? { resolvedAt: '2026-12-14T01:00:00Z', resolvedBy: { userId: 'u1', name: '지훈' } } : {}),
  }))
  const view = render(<SessionContext value={{ user: { id: 'u1' } as never, setUser: vi.fn(), refresh: vi.fn(), capabilities: null, loading: false, error: undefined }}>
    <TeamComments materialId="memo" onDirtyChange={vi.fn()} onError={vi.fn()} link={link} />
  </SessionContext>)
  await view.findByText(/아직 남긴 노트가 없어요/)

  // 본문에서 글을 고르면 입력 칸으로 가고 고른 글을 보여 준다
  const back = vi.fn()
  act(() => link.set({ draft: { anchor, back } }))
  const field = view.getByLabelText('고른 글에 노트 남기기')
  expect(document.activeElement).toBe(field)
  fireEvent.change(field, { target: { value: '출처 확인' } })
  fireEvent.keyDown(field, { key: 'Enter' })
  await waitFor(() => expect(link.get().draft).toBeUndefined())
  expect(add).toHaveBeenCalledWith('memo', '출처 확인', expect.any(String), anchor)
  expect(link.get().items.map((item) => item.id)).toEqual(['n1'])
  expect(view.getByLabelText('노트 남기기')).toBeTruthy()

  // 노트의 인용을 누르면 본문의 그 글로 간다
  fireEvent.click(view.getByRole('button', { name: /본문에서 보기/ }))
  expect(reveal).toHaveBeenCalledWith('n1')

  // 글쓴이가 아니어도 해결하고 접힌 목록의 제목으로 초점을 옮긴다
  fireEvent.click(view.getByRole('button', { name: '해결' }))
  await waitFor(() => expect(document.activeElement?.textContent).toBe('해결한 노트 1개'))
  expect(resolve).toHaveBeenCalledWith('memo', 'n1', true)
  expect(view.queryByRole('button', { name: /본문에서 보기/ })).toBeNull()
  expect(view.getByText(/지훈 해결/)).toBeTruthy()

  fireEvent.click(view.getByRole('button', { name: '다시 열기' }))
  await waitFor(() => expect((document.activeElement as HTMLElement).dataset.note).toBe('n1'))
  expect(resolve).toHaveBeenLastCalledWith('memo', 'n1', false)

  // 본문에서 글이 지워지면 인용을 누를 수 없고 바뀌었다고 알린다
  act(() => link.set({ missing: ['n1'] }))
  expect(view.getByText('원문이 바뀌었어요')).toBeTruthy()
  expect(view.queryByRole('button', { name: /본문에서 보기/ })).toBeNull()

  // 고른 글을 빼면 본문으로 돌아간다
  act(() => link.set({ draft: { anchor, back } }))
  fireEvent.click(view.getByRole('button', { name: '고른 글 빼기' }))
  expect(back).toHaveBeenCalled()
  expect(link.get().draft).toBeUndefined()
})
