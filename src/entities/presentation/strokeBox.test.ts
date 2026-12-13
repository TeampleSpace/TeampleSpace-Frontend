import { expect, test } from 'vitest'
import { strokeBox } from './strokeBox.ts'

test('테두리 굵기 전체를 상자 안쪽에 두고 모서리 반경은 바깥 가장자리 기준이다', () => {
  expect(strokeBox(200, 100, '#000000', 8, 20)).toEqual({ w: 8, x: 4, y: 4, width: 192, height: 92, radius: 16 })
  // 굵기는 짧은 변의 절반을 넘지 않고 외곽선 반경은 0 아래로 내려가지 않는다
  expect(strokeBox(200, 10, '#000000', 30, 2)).toEqual({ w: 5, x: 2.5, y: 2.5, width: 195, height: 5, radius: 0 })
  // 선 색이 없거나 굵기가 0이면 테두리가 없어 상자 전체를 채운다
  expect(strokeBox(200, 100, null, 8, 20)).toEqual({ w: 0, x: 0, y: 0, width: 200, height: 100, radius: 20 })
  expect(strokeBox(200, 100, '#000000', 0)).toEqual({ w: 0, x: 0, y: 0, width: 200, height: 100, radius: 0 })
})
