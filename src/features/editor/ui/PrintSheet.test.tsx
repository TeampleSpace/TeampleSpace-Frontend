// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { Slide } from '../../../entities/presentation/schema.ts'
import { PrintSheet } from './PrintSheet.tsx'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

const canvas = { width: 1280, height: 720, unit: 'px' as const }
const slides = ['a', 'b'].map((id) => ({ id, elements: [], version: 1 }) as unknown as Slide)

test('다시 그려져도 인쇄는 한 번만 부르고 인쇄가 끝나면 한 번 알린다', async () => {
  const print = vi.spyOn(window, 'print').mockImplementation(() => {})
  const done = vi.fn()
  const { rerender } = render(<PrintSheet canvas={canvas} slides={slides} onDone={() => done()} />)
  // 팀원 반영으로 부모가 새 함수를 넘기며 계속 다시 그려도 인쇄 예약이 취소되지 않는다
  for (let count = 0; count < 15; count += 1) {
    rerender(<PrintSheet canvas={canvas} slides={slides} onDone={() => done()} />)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  expect(print).toHaveBeenCalledTimes(1)
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(print).toHaveBeenCalledTimes(1)
  expect(document.querySelectorAll('[data-print-sheet] section')).toHaveLength(2)
  window.dispatchEvent(new Event('afterprint'))
  expect(done).toHaveBeenCalledTimes(1)
  expect(document.body.dataset.printing).toBeUndefined()
})
