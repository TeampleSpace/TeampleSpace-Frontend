// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { materialsApi } from '../../../entities/material/api.ts'
import { SessionContext } from '../../../entities/session/sessionContext.ts'
import { commentRefreshMs, TeamComments } from './TeamComments.tsx'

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
