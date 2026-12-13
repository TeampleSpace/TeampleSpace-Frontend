import { expect, test } from 'vitest'
import { cropResult, fullArea, moveFrame, resizeFrame } from './crop.ts'

const geometry = { x: 100, y: 100, width: 400, height: 200, rotation: 0, z: 1 }

test('원본 전체 자리는 지금 자르기 비율로 상자를 키워 옮긴 자리다', () => {
  expect(fullArea(geometry)).toEqual({ x: 0, y: 0, width: 400, height: 200 })
  expect(fullArea(geometry, { x: 0.25, y: 0.5, width: 0.5, height: 0.5 })).toEqual({ x: -200, y: -200, width: 800, height: 400 })
})

test('틀은 원본 밖으로 옮기거나 키울 수 없고 최소 크기보다 작아지지 않는다', () => {
  const full = { x: -200, y: -200, width: 800, height: 400 }
  const frame = { x: 0, y: 0, width: 400, height: 200 }
  expect(moveFrame(frame, full, 1000, -1000)).toEqual({ x: 200, y: -200, width: 400, height: 200 })
  expect(resizeFrame(frame, full, { x: -1, y: 1 }, -500, 50)).toEqual({ x: -200, y: 0, width: 600, height: 200 })
  expect(resizeFrame(frame, full, { x: 1, y: 0 }, -1000, 0)).toEqual({ x: 0, y: 0, width: 8, height: 200 })
})

test('적용하면 그림이 제자리에 남도록 상자를 옮기고 비율을 구하며 원본 전체면 자르기를 뺀다', () => {
  const cut = cropResult(geometry, undefined, { x: 100, y: 50, width: 200, height: 100 })
  expect(cut).toEqual({ geometry: { ...geometry, x: 200, y: 150, width: 200, height: 100 }, crop: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 } })
  // 다시 들어가면 원본 전체가 보이고 처음 자리로 돌리면 자르기가 빠진다
  const back = cropResult(cut.geometry, cut.crop, fullArea(cut.geometry, cut.crop))
  expect(back).toEqual({ geometry })
})

test('돌린 이미지는 틀 가운데를 요소 방향으로 돌려 옮긴다', () => {
  const turned = { ...geometry, rotation: 90 }
  // 요소 방향의 오른쪽 절반은 화면에서 아래쪽 절반이다
  const cut = cropResult(turned, undefined, { x: 200, y: 0, width: 200, height: 200 })
  expect(cut.geometry).toEqual({ ...turned, x: 200, y: 200, width: 200, height: 200 })
  expect(cut.crop).toEqual({ x: 0.5, y: 0, width: 0.5, height: 1 })
})

test('좌우로 뒤집은 이미지는 원본의 오른쪽 절반이 화면에서 왼쪽 절반이라 상자를 거울로 옮긴다', () => {
  const cut = cropResult(geometry, undefined, { x: 200, y: 0, width: 200, height: 200 }, { x: true })
  expect(cut.geometry).toEqual({ ...geometry, x: 100, width: 200, height: 200 })
  expect(cut.crop).toEqual({ x: 0.5, y: 0, width: 0.5, height: 1 })
})

test('상하로 뒤집은 이미지는 원본의 아래쪽 절반이 화면에서 위쪽 절반이라 상자를 거울로 옮긴다', () => {
  const cut = cropResult(geometry, undefined, { x: 0, y: 100, width: 400, height: 100 }, { y: true })
  expect(cut.geometry).toEqual({ ...geometry, y: 100, height: 100 })
  expect(cut.crop).toEqual({ x: 0, y: 0.5, width: 1, height: 0.5 })
})

test('30도 돌리고 좌우로 뒤집은 이미지도 화면에서 그림이 제자리에 남는다', () => {
  const turned = { ...geometry, rotation: 30 }
  const flip = { x: true }
  const frame = { x: 200, y: 0, width: 200, height: 200 }
  const cut = cropResult(turned, undefined, frame, flip)
  // 새 상자 중심은 원래 중심에서 거울로 옮긴 오프셋을 30도 돌린 자리다
  const rad = (30 * Math.PI) / 180
  const ox = -100
  const cx = 300 + ox * Math.cos(rad)
  const cy = 200 + ox * Math.sin(rad)
  expect(cut.geometry.x + cut.geometry.width / 2).toBeCloseTo(cx, 0)
  expect(cut.geometry.y + cut.geometry.height / 2).toBeCloseTo(cy, 0)
  expect(cut.crop).toEqual({ x: 0.5, y: 0, width: 0.5, height: 1 })
})
