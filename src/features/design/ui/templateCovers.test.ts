import { afterEach, expect, test, vi } from 'vitest'

afterEach(() => { vi.useRealTimers(); vi.resetModules() })

test('모노 에디토리얼 카드 머리글은 화면을 여는 날짜의 연도를 쓴다', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2031, 2, 1))
  vi.resetModules()
  const { templateCovers } = await import('./templateCovers.ts')
  const header = templateCovers['mono-editorial']!.items[0]
  expect(header?.kind === 'text' && header.lines).toEqual(['SEMINAR / 2031'])
})
