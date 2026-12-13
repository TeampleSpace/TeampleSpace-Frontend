import { expect, test } from 'vitest'
import { exampleSnapshot } from '../../mocks/example.ts'
import { bounds, boxFrom, coversCanvas, groupOf, placeGroup, toggleGroup, touching, union, withGroups } from './selection.ts'

const slide = exampleSnapshot.presentation!.slides[0]
const canvas = exampleSnapshot.presentation!.canvas
// 슬라이드 너비를 다 쓰는 배경을 뺀 위쪽 제목과 아래쪽 글상자
const [, first, , second] = slide.elements
const at = (x: number, y: number, width = 100, height = 50, rotation = 0) =>
  ({ ...first, geometry: { ...first.geometry, x, y, width, height, rotation } })

test('회전한 요소는 돌린 뒤 차지하는 상자로 본다', () => {
  const turned = bounds(at(0, 0, 100, 50, 90).geometry)
  for (const [key, value] of Object.entries({ x: 25, y: -25, width: 50, height: 100 })) expect(turned[key as keyof typeof turned]).toBeCloseTo(value)
  expect(boxFrom({ x: 30, y: 40 }, { x: 10, y: 0 })).toEqual({ x: 10, y: 0, width: 20, height: 40 })
  expect(union([{ x: 0, y: 10, width: 10, height: 10 }, { x: 20, y: 0, width: 5, height: 5 }])).toEqual({ x: 0, y: 0, width: 25, height: 20 })
})

test('끌어 만든 상자에 조금이라도 닿는 요소만 고른다', () => {
  const a = { ...at(0, 0), id: 'a' }
  const b = { ...at(200, 0), id: 'b' }
  // 세운 요소는 회전 전 상자에는 닿지 않아도 돌린 뒤 상자에 닿으면 고른다
  const c = { ...at(0, 200, 100, 50, 90), id: 'c' }
  expect(touching({ x: 90, y: 40, width: 20, height: 20 }, [a, b, c])).toEqual(['a'])
  expect(touching({ x: 100, y: 50, width: 100, height: 0 }, [a, b, c])).toEqual(['a', 'b'])
  expect(touching({ x: 70, y: 260, width: 20, height: 10 }, [a, b, c])).toEqual(['c'])
  // 잠근 요소는 선택 상자로 고르지 않는다
  expect(touching({ x: 90, y: 40, width: 20, height: 20 }, [{ ...a, style: { ...a.style, locked: true } } as typeof a, b, c])).toEqual([])
  // 상자를 통째로 품은 요소는 그 안에서 끌기 시작한 바탕으로 보고 고르지 않는다
  expect(touching({ x: 10, y: 10, width: 20, height: 20 }, [a, b, c])).toEqual([])
})

test('슬라이드 전체를 덮는 요소만 배경으로 본다', () => {
  expect(coversCanvas(at(0, 0, canvas.width, canvas.height), canvas)).toBe(true)
  expect(coversCanvas(at(-10, -10, canvas.width + 20, canvas.height + 20), canvas)).toBe(true)
  expect(coversCanvas(at(0, 0, canvas.width, 220), canvas)).toBe(false)
})

test('붙여넣은 요소들은 같은 거리만큼 함께 옮겨 기존 요소와 겹치지 않고 원래 순서대로 맨 위에 놓인다', () => {
  const top = Math.max(...slide.elements.map((element) => element.geometry.z))
  const placed = placeGroup([second, first], slide, canvas)
  const offset = placed[0].geometry.x - second.geometry.x
  expect(offset).toBe(20)
  expect(placed[1].geometry.x - first.geometry.x).toBe(offset)
  expect(placed[1].geometry.y - first.geometry.y).toBe(offset)
  const lower = first.geometry.z < second.geometry.z ? 1 : 0
  expect(placed[lower].geometry.z).toBe(top + 1)
  expect(placed[1 - lower].geometry.z).toBe(top + 2)
  // 빈 자리면 옮기지 않는다
  const empty = { ...slide, elements: [] }
  expect(placeGroup([first], empty, canvas)[0].geometry).toMatchObject({ x: first.geometry.x, y: first.geometry.y, z: 1 })
})

test('묶음에 든 요소를 고르면 묶음째 고르고 Shift로는 묶음째 넣고 뺀다', () => {
  const a = { ...at(0, 0), id: 'a', style: { ...first.style, groupId: 'g' } } as typeof first
  const b = { ...at(200, 0), id: 'b', style: { ...first.style, groupId: 'g' } } as typeof first
  const c = { ...at(0, 200), id: 'c' }
  // 지운 요소는 묶음에 넣지 않는다
  const gone = { ...a, id: 'd', deletedAt: '2026-12-14T00:00:00Z' }
  const all = [a, b, c, gone]
  expect(withGroups(['a'], all)).toEqual(['a', 'b'])
  expect(withGroups(['c'], all)).toEqual(['c'])
  expect(toggleGroup(['c'], 'b', all)).toEqual(['c', 'b', 'a'])
  expect(toggleGroup(['a', 'b', 'c'], 'a', all)).toEqual(['c'])
})

test('복제한 묶음은 원래 묶음과 다른 새 묶음 하나가 된다', () => {
  const grouped = [first, second].map((element) => ({ ...element, style: { ...element.style, groupId: 'g' } })) as typeof slide.elements
  const placed = placeGroup(grouped, slide)
  expect(groupOf(placed[0])).toBeTruthy()
  expect(groupOf(placed[0])).not.toBe('g')
  expect(groupOf(placed[1])).toBe(groupOf(placed[0]))
  expect(groupOf(placeGroup([first], slide)[0])).toBeUndefined()
})
