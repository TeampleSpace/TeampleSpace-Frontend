import { expect, test } from 'vitest'
import { caretColor } from './memoExtensions.ts'
import { colorOf } from '../presence/viewers.ts'

test('팀원 커서 색은 보낸 값을 쓰지 않고 사용자 ID로 다시 정하고 ID가 없으면 #RRGGBB만 받는다', () => {
  expect(caretColor({ id: 'user-1', color: 'red; position: fixed' })).toBe(colorOf('user-1'))
  expect(caretColor({ color: '#12ab34' })).toBe('#12ab34')
  expect(caretColor({ color: '#123; width: 100vw' })).toBe('#868e96')
  expect(caretColor({})).toBe('#868e96')
})
