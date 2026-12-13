import { expect, test } from 'vitest'
import { anchorShift, clampZoom, clientToDoc, deltaToDoc, fitScale, stepZoom, zoomRange, zoomShortcut } from './coords.ts'

const canvas = { width: 1280, height: 720 }

test('영역에 맞춘 배율은 좁은 쪽을 기준으로 한다', () => {
  expect(fitScale(canvas, { width: 640, height: 720 })).toBe(0.5)
  expect(fitScale(canvas, { width: 1280, height: 360 })).toBe(0.5)
})

test('화면에서 움직인 거리를 배율로 나눠 문서 좌표 거리로 바꾼다', () => {
  expect(deltaToDoc(50, 25, 0.5)).toEqual({ x: 100, y: 50 })
  expect(deltaToDoc(150, 75, 1.5)).toEqual({ x: 100, y: 50 })
})

test('캔버스가 스크롤되거나 떨어져 있어도 같은 문서 좌표가 나온다', () => {
  // 문서 좌표 (200, 100)을 배율 0.5로 그린 화면 위치
  const stage = { left: 300, top: 80 }
  expect(clientToDoc(400, 130, stage, 0.5)).toEqual({ x: 200, y: 100 })
  // 같은 점을 배율 1.5로 스크롤된 상태에서 본 경우
  const scrolled = { left: -120, top: -40 }
  expect(clientToDoc(180, 110, scrolled, 1.5)).toEqual({ x: 200, y: 100 })
})

test('배율은 정해진 범위 안에서 단계별로 오르내리고 맞춤 배율에서는 가까운 다음 단계로 간다', () => {
  expect(stepZoom(1, 1)).toBe(1.25)
  expect(stepZoom(1, -1)).toBe(0.75)
  expect(stepZoom(0.7, 1)).toBe(0.75)
  expect(stepZoom(0.7, -1)).toBe(0.67)
  expect(stepZoom(zoomRange.max, 1)).toBe(zoomRange.max)
  expect(stepZoom(zoomRange.min, -1)).toBe(zoomRange.min)
  expect(clampZoom(9)).toBe(zoomRange.max)
  expect(clampZoom(0.1)).toBe(zoomRange.min)
  expect(clampZoom(1.2345)).toBe(1.23)
})

test('배율을 바꿔도 가리키던 점이 같은 문서 좌표에 남도록 스크롤 거리를 구한다', () => {
  // 배율 0.5에서 화면 400이 가리키던 문서 좌표 200을 배율 1로 키운 경우
  const doc = clientToDoc(400, 0, { left: 300, top: 0 }, 0.5).x
  // 키운 뒤 캔버스가 화면 300에 그대로 있으면 문서 좌표 200은 500에 그려지므로 100만큼 더 스크롤한다
  const shift = anchorShift(300, 400, doc, 1)
  expect(shift).toBe(100)
  expect(clientToDoc(400, 0, { left: 300 - shift, top: 0 }, 1).x).toBe(doc)
})

test('배율 단축키는 Ctrl이나 Cmd와 함께 누른 =, -, 0만 받는다', () => {
  const key = (code: string, key: string, rest = {}) => ({ ctrlKey: false, metaKey: true, altKey: false, code, key, ...rest })
  expect(zoomShortcut(key('Equal', '='))).toBe('in')
  expect(zoomShortcut(key('Equal', '+', { metaKey: false, ctrlKey: true }))).toBe('in')
  expect(zoomShortcut(key('', '='))).toBe('in')
  expect(zoomShortcut(key('NumpadSubtract', '-'))).toBe('out')
  expect(zoomShortcut(key('Digit0', '0'))).toBe('fit')
  expect(zoomShortcut(key('Equal', '=', { metaKey: false }))).toBeUndefined()
  expect(zoomShortcut(key('Equal', '=', { altKey: true }))).toBeUndefined()
  expect(zoomShortcut(key('KeyS', 's'))).toBeUndefined()
})
