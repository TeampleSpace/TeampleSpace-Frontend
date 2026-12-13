// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { Slide } from '../../../entities/presentation/schema.ts'
import { PresentationView } from './PresentationView.tsx'

afterEach(cleanup)

const canvas = { width: 1280, height: 720, unit: 'px' as const }
const make = (...ids: string[]) => ids.map((id) => ({ id, elements: [], version: 1 }) as unknown as Slide)
const key = (name: string) => fireEvent.keyDown(window, { key: name })
const status = () => screen.getByRole('status').textContent

test('키와 클릭으로 처음부터 끝까지 넘기고 끝 화면 다음과 Esc에서 발표를 끝낸다', () => {
  const exit = vi.fn()
  render(<PresentationView canvas={canvas} slides={make('a', 'b', 'c')} onExit={exit} />)
  expect(status()).toBe('1 / 3')
  key('ArrowRight')
  expect(status()).toBe('2 / 3')
  key(' ')
  expect(status()).toBe('3 / 3')
  key('Backspace')
  expect(status()).toBe('2 / 3')
  key('Home')
  expect(status()).toBe('1 / 3')
  key('End')
  expect(status()).toBe('3 / 3')
  fireEvent.click(screen.getByRole('dialog', { name: '발표 화면' }))
  expect(status()).toBe('끝')
  expect(screen.getByText(/발표가 끝났어요/)).toBeTruthy()
  expect(exit).not.toHaveBeenCalled()
  key('PageUp')
  expect(status()).toBe('3 / 3')
  key('Enter')
  key('Enter')
  expect(exit).toHaveBeenCalledTimes(1)
  key('Escape')
  expect(exit).toHaveBeenCalledTimes(2)
})

test('지금 슬라이드부터 시작하고 보던 슬라이드가 지워지면 다음 슬라이드로 옮긴다', () => {
  const { rerender } = render(<PresentationView canvas={canvas} slides={make('a', 'b', 'c')} startId="b" onExit={() => {}} />)
  expect(status()).toBe('2 / 3')
  rerender(<PresentationView canvas={canvas} slides={make('a', 'c')} startId="b" onExit={() => {}} />)
  expect(status()).toBe('2 / 2')
  expect(document.querySelectorAll('[role="img"]')).toHaveLength(1)
})

test('대본이 있는 슬라이드에서만 N 키로 대본을 보이고 숨긴다', () => {
  const scripts = [{ slideId: 'a', keywords: ['시장 규모'], transition: '다음은 계획입니다', stale: false }, { slideId: 'b', keywords: [], transition: null, stale: true }]
  render(<PresentationView canvas={canvas} slides={make('a', 'b')} scripts={scripts} onExit={() => {}} />)
  expect(screen.queryByRole('region', { name: '발표 대본' })).toBeNull()
  key('n')
  expect(screen.getByText('시장 규모')).toBeTruthy()
  expect(screen.getByText('다음은 계획입니다')).toBeTruthy()
  key('n')
  expect(screen.queryByRole('region', { name: '발표 대본' })).toBeNull()
  key('n')
  key('ArrowRight')
  expect(screen.queryByRole('region', { name: '발표 대본' })).toBeNull()
  expect(screen.queryByRole('button', { name: '대본' })).toBeNull()
})
