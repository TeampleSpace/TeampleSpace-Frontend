import { expect, test } from 'vitest'
import { commandOf, settle, step } from './present.ts'

test('키마다 다음, 이전, 처음, 끝, 끝내기, 대본 명령이 정해져 있다', () => {
  for (const key of ['ArrowRight', 'ArrowDown', ' ', 'PageDown', 'Enter']) expect(commandOf(key)).toBe('next')
  for (const key of ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace']) expect(commandOf(key)).toBe('prev')
  expect(commandOf('Home')).toBe('first')
  expect(commandOf('End')).toBe('last')
  expect(commandOf('Escape')).toBe('exit')
  expect(commandOf('n')).toBe('notes')
  expect(commandOf('a')).toBeUndefined()
})

test('넘기면 한 장씩 가고 처음에서 이전은 제자리다', () => {
  expect(step({ index: 0, ended: false }, 'next', 3)).toEqual({ index: 1, ended: false })
  expect(step({ index: 1, ended: false }, 'prev', 3)).toEqual({ index: 0, ended: false })
  expect(step({ index: 0, ended: false }, 'prev', 3)).toEqual({ index: 0, ended: false })
  expect(step({ index: 1, ended: false }, 'first', 3)).toEqual({ index: 0, ended: false })
  expect(step({ index: 0, ended: false }, 'last', 3)).toEqual({ index: 2, ended: false })
})

test('마지막 다음에는 끝 화면이 한 번 보이고 한 번 더 넘기면 끝난다', () => {
  const end = step({ index: 2, ended: false }, 'next', 3)
  expect(end).toEqual({ index: 2, ended: true })
  expect(step(end as { index: number; ended: boolean }, 'prev', 3)).toEqual({ index: 2, ended: false })
  expect(step({ index: 2, ended: true }, 'next', 3)).toBe('exit')
  expect(step({ index: 0, ended: false }, 'next', 1)).toEqual({ index: 0, ended: true })
})

test('보던 슬라이드가 지워지면 그 자리의 다음 슬라이드로 옮기고 끝이었으면 새 마지막으로 옮긴다', () => {
  expect(settle(['a', 'b', 'c'], 'b', 1)).toBe(1)
  expect(settle(['a', 'c'], 'b', 1)).toBe(1)
  expect(settle(['a', 'b'], 'c', 2)).toBe(1)
  expect(settle(['a'], 'x', 0)).toBe(0)
})
