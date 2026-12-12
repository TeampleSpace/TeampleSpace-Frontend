import { expect, test, vi } from 'vitest'
import { openEventStream } from '../editor/sse.ts'
import { lendProjectEvents, subscribeProjectEvents } from './projectEvents.ts'

vi.mock('../editor/sse.ts', () => ({ openEventStream: vi.fn(), StreamRejectedError: class extends Error {} }))

test('같은 프로젝트의 여러 기능이 구독 하나를 같이 쓰고 끊기면 모두에게 알린다', async () => {
  let drop: (error: Error) => void = () => {}
  vi.mocked(openEventStream).mockImplementationOnce(({ onOpen, onMessage }) => new Promise((_, reject) => {
    onOpen()
    onMessage({ event: 'memo.updated', data: '{}' })
    drop = reject
  })).mockImplementation(({ signal }) => new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve())))
  const first = { onMessage: vi.fn(), onClose: vi.fn() }
  const second = { onMessage: vi.fn(), onClose: vi.fn() }
  const stopFirst = subscribeProjectEvents('p1', first)
  const stopSecond = subscribeProjectEvents('p1', second)
  await vi.waitFor(() => expect(first.onMessage).toHaveBeenCalled())
  expect(openEventStream).toHaveBeenCalledTimes(1)
  drop(new Error('연결 끊김'))
  await vi.waitFor(() => expect(second.onClose).toHaveBeenCalled())
  expect(first.onClose).toHaveBeenCalled()
  stopFirst()
  stopSecond()
})

test('편집 세션이 연결을 빌려주면 공용 연결을 닫고 받은 신호를 전하며 돌려받으면 다시 연다', async () => {
  vi.mocked(openEventStream).mockReset().mockImplementation(({ signal }) => new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve())))
  const listener = { onOpen: vi.fn(), onMessage: vi.fn(), onClose: vi.fn() }
  const stop = subscribeProjectEvents('p2', listener)
  expect(openEventStream).toHaveBeenCalledOnce()
  const own = vi.mocked(openEventStream).mock.calls[0][0].signal

  const shared = lendProjectEvents('p2')
  expect(own.aborted).toBe(true)
  shared.open()
  shared.message({ event: 'viewers.updated', data: '{}' })
  shared.close()
  expect(listener.onOpen).toHaveBeenCalledOnce()
  expect(listener.onMessage).toHaveBeenCalledWith({ event: 'viewers.updated', data: '{}' })
  expect(listener.onClose).toHaveBeenCalledOnce()
  // 빌려주는 동안 새로 붙어도 연결을 따로 열지 않는다
  const later = subscribeProjectEvents('p2', {})
  expect(openEventStream).toHaveBeenCalledOnce()

  shared.release()
  expect(openEventStream).toHaveBeenCalledTimes(2)
  // 돌려준 뒤 남은 신호는 전하지 않는다
  shared.message({ event: 'viewers.updated', data: '{}' })
  expect(listener.onMessage).toHaveBeenCalledOnce()
  later()
  stop()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(vi.mocked(openEventStream).mock.calls[1][0].signal.aborted).toBe(true)
})
