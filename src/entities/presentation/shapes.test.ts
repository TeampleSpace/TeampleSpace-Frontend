import { expect, test } from 'vitest'
import { bubblePath, dashArray, lineShape, polygonPoints, starPoints, trianglePoints } from './shapes.ts'

const box = { x: 2, y: 2, width: 196, height: 96 }
const bounds = (points: [number, number][]) => {
  const xs = points.map(([x]) => x)
  const ys = points.map(([, y]) => y)
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

test('삼각형, 별, 다각형은 첫 꼭짓점이 위 가운데이고 꼭짓점 경계가 들인 상자에 꽉 찬다', () => {
  expect(trianglePoints(box)).toEqual([[100, 2], [198, 98], [2, 98]])
  for (const points of [starPoints(box), starPoints(box, 8, 0.3), polygonPoints(box), polygonPoints(box, 5)]) {
    expect(points[0]).toEqual([100, 2])
    expect(bounds(points)).toEqual([2, 2, 198, 98])
  }
  expect(starPoints(box, 6)).toHaveLength(12)
  expect(polygonPoints(box, 7)).toHaveLength(7)
})

test('별의 안쪽 꼭짓점은 비율만큼 가운데로 들어간다', () => {
  const unit = { x: 0, y: 0, width: 100, height: 100 }
  // 꼭짓점이 넷이면 위아래 양옆이 바깥이고 대각선 넷이 안쪽이다
  const [, inner] = starPoints(unit, 4, 0.5)
  expect(inner[0] - 50).toBeCloseTo(50 * 0.5 * Math.SQRT1_2, 1)
})

test('말풍선은 위 80%가 몸통이고 꼬리 끝은 너비 1/6의 아랫변이며 반경은 너비 1/6과 몸통 절반을 넘지 않는다', () => {
  const unit = { x: 0, y: 0, width: 120, height: 100 }
  expect(bubblePath(unit, 0)).toBe('M 0 0 H 120 V 80 H 50 L 20 100 L 20 80 H 0 V 0 Z')
  expect(bubblePath(unit, 10)).toBe('M 10 0 H 110 A 10 10 0 0 1 120 10 V 70 A 10 10 0 0 1 110 80 H 50 L 20 100 L 20 80 H 10 A 10 10 0 0 1 0 70 V 10 A 10 10 0 0 1 10 0 Z')
  expect(bubblePath(unit, 99)).toContain('A 20 20 0 0 1')
  expect(bubblePath({ x: 0, y: 0, width: 120, height: 20 }, 99)).toContain('A 8 8 0 0 1')
})

test('파선은 선 4w 틈 3w, 점선은 선 1w 틈 1w이고 실선이나 굵기 0은 무늬가 없다', () => {
  expect(dashArray('dash', 2)).toBe('8 6')
  expect(dashArray('dot', 3)).toBe('3 3')
  expect(dashArray('solid', 3)).toBeUndefined()
  expect(dashArray(undefined, 3)).toBeUndefined()
  expect(dashArray('dash', 0)).toBeUndefined()
})

test('화살촉은 굵기의 3배이고 굵기 2 아래는 2로 재며 선 길이 절반을 넘지 않고 몸통은 밑변에서 끝난다', () => {
  expect(lineShape(200, 20, 4)).toEqual({ x1: 0, x2: 200, y: 10, heads: [] })
  expect(lineShape(200, 20, 4, true, true)).toEqual({
    x1: 12, x2: 188, y: 10,
    heads: [[[0, 10], [12, 4], [12, 16]], [[200, 10], [188, 4], [188, 16]]],
  })
  expect(lineShape(200, 20, 1, false, true).heads[0]).toEqual([[200, 10], [194, 7], [194, 13]])
  expect(lineShape(20, 0, 8, false, true)).toEqual({ x1: 0, x2: 10, y: 0, heads: [[[20, 0], [10, -5], [10, 5]]] })
})
