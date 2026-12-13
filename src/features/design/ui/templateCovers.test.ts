import { afterEach, expect, test, vi } from 'vitest'

afterEach(() => { vi.useRealTimers(); vi.resetModules() })

test('모노 에디토리얼 카드 머리글은 화면을 여는 날의 한국 시간 연도를 쓴다', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  // 협정 세계시로는 2030년 마지막 날이지만 한국 시간으로는 2031년 첫날이다
  vi.setSystemTime(new Date('2030-12-31T16:00:00Z'))
  vi.resetModules()
  const { templateCovers } = await import('./templateCovers.ts')
  const header = templateCovers['mono-editorial']!.items[0]
  expect(header?.kind === 'text' && header.lines).toEqual(['SEMINAR / 2031'])
})
