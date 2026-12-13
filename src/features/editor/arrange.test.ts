import { describe, expect, test } from 'vitest'
import type { Element } from '../../entities/presentation/schema.ts'
import { align, distribute, restack } from './arrange.ts'
import type { Change } from './arrange.ts'

const box = (id: string, x: number, y: number, width: number, height: number, z = 0, rotation = 0) => ({
  id, type: 'shape', geometry: { x, y, width, height, rotation, z }, content: { shape: 'rect' }, style: {}, sourceRefs: [],
}) as unknown as Element

const canvas = { width: 1280, height: 720 }
const at = (changes: Change[]) => Object.fromEntries(changes.map(({ id, patch }) => [id, [patch.geometry.x, patch.geometry.y]]))
const zs = (changes: Change[]) => Object.fromEntries(changes.map(({ id, patch }) => [id, patch.geometry.z]))

describe('정렬', () => {
  const a = box('a', 100, 100, 200, 100)
  const b = box('b', 400, 300, 100, 50)

  test('여러 요소는 고른 범위의 여섯 방향에 맞춘다', () => {
    expect(at(align([a, b], 'left', canvas))).toEqual({ b: [100, 300] })
    expect(at(align([a, b], 'center', canvas))).toEqual({ a: [200, 100], b: [250, 300] })
    expect(at(align([a, b], 'right', canvas))).toEqual({ a: [300, 100] })
    expect(at(align([a, b], 'top', canvas))).toEqual({ b: [400, 100] })
    expect(at(align([a, b], 'middle', canvas))).toEqual({ a: [100, 175], b: [400, 200] })
    expect(at(align([a, b], 'bottom', canvas))).toEqual({ a: [100, 250] })
  })

  test('하나는 슬라이드에 맞추고 이미 맞으면 바꾸지 않는다', () => {
    expect(at(align([a], 'center', canvas))).toEqual({ a: [540, 100] })
    expect(at(align([a], 'bottom', canvas))).toEqual({ a: [100, 620] })
    expect(align([box('c', 0, 0, 10, 10)], 'left', canvas)).toEqual([])
  })

  test('회전한 요소는 화면에 보이는 바깥 상자로 잰다', () => {
    // 200x100을 90도 돌리면 화면에서는 가운데가 같은 100x200 상자다
    const turned = box('t', 100, 100, 200, 100, 0, 90)
    expect(at(align([turned], 'left', canvas))).toEqual({ t: [-50, 100] })
    expect(at(align([turned], 'top', canvas))).toEqual({ t: [100, 50] })
  })
})

describe('간격 배분', () => {
  test('셋 이상을 가로와 세로로 같은 간격에 놓는다', () => {
    const items = [box('a', 0, 0, 100, 10), box('c', 500, 300, 100, 10), box('b', 120, 100, 50, 10)]
    // 범위 600에서 너비 250을 빼면 남는 350을 두 간격으로 나눈다
    expect(at(distribute(items, 'x'))).toEqual({ b: [275, 100] })
    expect(at(distribute(items, 'y'))).toEqual({ b: [120, 150] })
    expect(distribute(items.slice(0, 2), 'x')).toEqual([])
  })
})

describe('앞뒤 순서', () => {
  // 그리는 순서 a, b, c, d
  const stack = [box('a', 0, 0, 10, 10, 0), box('b', 0, 0, 10, 10, 1), box('c', 0, 0, 10, 10, 2), box('d', 0, 0, 10, 10, 3)]

  test('맨 앞과 맨 뒤는 고른 요소의 z만 바꾼다', () => {
    expect(zs(restack(stack, ['a'], 'front'))).toEqual({ a: 4 })
    expect(zs(restack(stack, ['b', 'a'], 'front'))).toEqual({ a: 4, b: 5 })
    expect(zs(restack(stack, ['d'], 'back'))).toEqual({ d: -1 })
    expect(zs(restack(stack, ['c', 'd'], 'back'))).toEqual({ c: -2, d: -1 })
  })

  test('한 단계는 바로 옆 요소를 넘고 붙어 있는 요소는 함께 넘는다', () => {
    expect(zs(restack(stack, ['b'], 'forward'))).toEqual({ b: 2, c: 1 })
    expect(zs(restack(stack, ['b', 'c'], 'forward'))).toEqual({ b: 4, c: 5 })
    // a는 이미 맨 뒤라 c만 한 단계 내려가고 둘의 순서는 그대로다
    expect(zs(restack(stack, ['a', 'c'], 'backward'))).toEqual({ a: -1, c: 0 })
    expect(zs(restack(stack, ['c'], 'backward'))).toEqual({ b: 2, c: 1 })
  })

  test('이미 끝에 있으면 바꾸지 않고 z가 같으면 그리는 순서를 따른다', () => {
    expect(restack(stack, ['d'], 'front')).toEqual([])
    expect(restack(stack, ['d'], 'forward')).toEqual([])
    expect(restack(stack, ['a'], 'backward')).toEqual([])
    // 모두 z가 0이면 원래 순서대로 그려지므로 0부터 다시 매긴다
    const flat = stack.map((element) => box(element.id, 0, 0, 10, 10, 0))
    expect(zs(restack(flat, ['a'], 'forward'))).toEqual({ a: 1, c: 2, d: 3 })
  })
})
