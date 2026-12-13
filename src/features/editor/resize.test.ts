import { expect, test } from 'vitest'
import { minSize, normalAngle, rebased, resizeGroup, resizeOne, rotated } from './resize.ts'
import { bounds, union } from './selection.ts'

const base = { x: 100, y: 100, width: 200, height: 100, rotation: 0, z: 1 }

test('반대쪽 손잡이 자리를 지키며 크기를 바꾸고 최소 크기 아래로 줄이거나 뒤집지 않는다', () => {
  expect(resizeOne(base, { x: 1, y: 1 }, { x: 40, y: 20 }, false)).toMatchObject({ x: 100, y: 100, width: 240, height: 120 })
  expect(resizeOne(base, { x: -1, y: 0 }, { x: 50, y: 30 }, false)).toMatchObject({ x: 150, y: 100, width: 150, height: 100 })
  // 반대쪽 너머로 끌어도 최소 크기에서 멈추고 오른쪽 변은 그대로다
  expect(resizeOne(base, { x: -1, y: -1 }, { x: 500, y: 500 }, false)).toMatchObject({ x: 300 - minSize, y: 200 - minSize, width: minSize, height: minSize })
})

test('비율을 지키면 많이 바뀐 축에 맞추고 변 손잡이는 다른 축을 가운데 기준으로 함께 바꾼다', () => {
  expect(resizeOne(base, { x: 1, y: 1 }, { x: 100, y: 10 }, true)).toMatchObject({ x: 100, y: 100, width: 300, height: 150 })
  expect(resizeOne(base, { x: 1, y: 0 }, { x: 200, y: 0 }, true)).toMatchObject({ x: 100, y: 50, width: 400, height: 200 })
  // 줄일 때도 비율을 지킨 채 최소 크기에서 멈춘다
  const small = resizeOne(base, { x: 1, y: 1 }, { x: -1000, y: -1000 }, true)
  expect(small.width / small.height).toBe(2)
  expect(small.height).toBe(minSize)
  // 모서리를 한 축으로만 줄여도 바뀐 축을 따라 줄어든다
  expect(resizeOne(base, { x: 1, y: 1 }, { x: -100, y: 0 }, true)).toMatchObject({ x: 100, y: 100, width: 100, height: 50 })
  expect(resizeOne(base, { x: -1, y: -1 }, { x: 0, y: 50 }, true)).toMatchObject({ x: 200, y: 150, width: 100, height: 50 })
})

test('회전한 요소는 요소 방향으로 늘리고 반대쪽 모서리의 화면 위치를 그대로 둔다', () => {
  const turned = { ...base, rotation: 90 }
  // 90도 돌린 요소의 오른쪽 손잡이는 화면 아래쪽에 있다
  const next = resizeOne(turned, { x: 1, y: 0 }, { x: 0, y: 40 }, false)
  expect(next.width).toBe(240)
  expect(next.height).toBe(100)
  const corner = (g: typeof base, sx: number, sy: number) => {
    const cos = Math.cos((g.rotation * Math.PI) / 180)
    const sin = Math.sin((g.rotation * Math.PI) / 180)
    const lx = (sx * g.width) / 2
    const ly = (sy * g.height) / 2
    return { x: Math.round(g.x + g.width / 2 + lx * cos - ly * sin), y: Math.round(g.y + g.height / 2 + lx * sin + ly * cos) }
  }
  expect(corner(next, -1, -1)).toEqual(corner(turned, -1, -1))
  expect(corner(next, -1, 1)).toEqual(corner(turned, -1, 1))
})

test('여러 요소는 감싸는 상자의 반대쪽 변을 기준으로 함께 늘린다', () => {
  const left = { ...base, x: 0, y: 0, width: 100, height: 100 }
  const right = { ...base, x: 200, y: 0, width: 100, height: 50 }
  const [a, b] = resizeGroup([left, right], { x: 1, y: 0 }, { x: 300, y: 0 }, false)
  expect(a).toMatchObject({ x: 0, y: 0, width: 200, height: 100 })
  expect(b).toMatchObject({ x: 400, y: 0, width: 200, height: 50 })
  // 위쪽 손잡이로 줄이면 아래 변이 그대로다
  const [c] = resizeGroup([left, right], { x: 0, y: -1 }, { x: 0, y: 50 }, false)
  expect(c).toMatchObject({ y: 50, height: 50 })
})

test('비스듬히 돈 요소가 섞인 묶음은 늘 비율을 지켜 모든 요소의 화면 상자를 같은 배율로 옮긴다', () => {
  const plain = { ...base, x: 0, y: 0, width: 100, height: 100 }
  const slanted = { ...base, x: 200, y: 0, width: 100, height: 50, rotation: 45 }
  const area = union([plain, slanted].map(bounds))
  // 오른쪽 변 손잡이로 가로만 두 배로 끌어도 세로도 두 배가 된다
  const next = resizeGroup([plain, slanted], { x: 1, y: 0 }, { x: area.width, y: 0 }, false)
  const middle = area.y + area.height / 2
  for (const [before, after] of [[plain, next[0]], [slanted, next[1]]]) {
    const old = bounds(before)
    const now = bounds(after)
    expect(after.rotation).toBe(before.rotation)
    expect(now.x).toBeCloseTo(area.x + (old.x - area.x) * 2, -0.5)
    expect(now.width).toBeCloseTo(old.width * 2, -0.5)
    expect(now.y).toBeCloseTo(middle + (old.y - middle) * 2, -0.5)
    expect(now.height).toBeCloseTo(old.height * 2, -0.5)
  }
  // 90도 단위로 돈 요소만 있으면 가로만 늘린다. 90도 돈 요소는 높이가 화면 가로다
  const [a, b] = resizeGroup([plain, { ...slanted, rotation: 90 }], { x: 1, y: 0 }, { x: 100, y: 0 }, false)
  expect([a.width, a.height, b.width, b.height]).toEqual([136, 100, 100, 68])
})

test('각도는 가운데에서 본 포인터 방향만큼 돌리고 Shift면 15도 단위로 맞춘다', () => {
  const center = { x: 0, y: 0 }
  expect(rotated(0, center, { x: 0, y: -10 }, { x: 10, y: 0 }, false)).toBe(90)
  expect(rotated(350, center, { x: 0, y: -10 }, { x: 10, y: -10 }, false)).toBe(35)
  expect(rotated(0, center, { x: 0, y: -10 }, { x: 10, y: -8 }, true)).toBe(45)
  expect(normalAngle(-30)).toBe(330)
  expect(normalAngle(720.4)).toBe(0)
})

test('손잡이로 바꾼 만큼만 놓는 순간의 최신 좌표에 더해 끄는 도중의 팀원 변경을 지킨다', () => {
  const next = { ...base, width: 260, rotation: 30 }
  // 그사이 바뀐 것이 없으면 계산한 좌표 그대로다
  expect(rebased(base, base, next)).toEqual(next)
  // 팀원이 옮기고 앞으로 가져온 요소는 그 자리와 순서를 지키고 너비와 각도만 바뀐다
  expect(rebased({ ...base, x: 140, y: 90, z: 5 }, base, next)).toEqual({ x: 140, y: 90, width: 260, height: 100, rotation: 30, z: 5 })
  // 팀원이 줄인 만큼과 내가 줄인 만큼이 겹쳐도 최소 크기 아래로 내려가지 않고 각도는 0에서 360 사이다
  expect(rebased({ ...base, width: 20, rotation: 350 }, base, { ...base, width: 100, rotation: 40 })).toMatchObject({ width: minSize, rotation: 30 })
})
