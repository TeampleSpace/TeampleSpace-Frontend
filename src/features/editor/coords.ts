// 화면 픽셀과 문서 좌표 사이의 변환
// 문서에는 확대 배율을 저장하지 않고 항상 캔버스 단위 좌표만 남긴다

type Size = { width: number; height: number }

// 캔버스 전체가 영역 안에 들어오는 배율
export function fitScale(canvas: Size, area: Size): number {
  return Math.min(area.width / canvas.width, area.height / canvas.height)
}

// 화면에서 움직인 거리를 문서 좌표 거리로 바꾼다
export function deltaToDoc(dx: number, dy: number, scale: number) {
  return { x: dx / scale, y: dy / scale }
}

// 화면 위 한 점을 문서 좌표로 바꾼다. stage는 확대가 적용된 캔버스의 화면 위치다
export function clientToDoc(
  clientX: number,
  clientY: number,
  stage: { left: number; top: number },
  scale: number,
) {
  return deltaToDoc(clientX - stage.left, clientY - stage.top, scale)
}

// 고를 수 있는 배율 범위와 확대 축소 단계
export const zoomRange = { min: 0.25, max: 4 }
const zoomSteps = [0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4]

// 범위 안으로 넣고 백분율 한 자리까지만 남긴다
export function clampZoom(value: number) {
  return Math.min(zoomRange.max, Math.max(zoomRange.min, Math.round(value * 100) / 100))
}

// 지금 배율보다 한 단계 크거나 작은 배율. 맞춤처럼 단계 사이의 배율에서도 가까운 다음 단계로 간다
export function stepZoom(current: number, direction: 1 | -1) {
  const next = direction > 0
    ? zoomSteps.find((step) => step > current + 0.001)
    : zoomSteps.findLast((step) => step < current - 0.001)
  return next ?? (direction > 0 ? zoomRange.max : zoomRange.min)
}

// 배율을 바꾼 뒤 화면의 client 위치가 같은 문서 좌표 doc을 가리키도록 스크롤을 더 옮길 거리
// frameStart는 바뀐 배율로 그린 캔버스의 화면 위치다
export function anchorShift(frameStart: number, client: number, doc: number, scale: number) {
  return frameStart + doc * scale - client
}

// 배율 단축키. Ctrl 또는 Cmd에 = 는 확대, - 는 축소, 0 은 화면 맞춤이다
export function zoomShortcut(event: { ctrlKey: boolean; metaKey: boolean; altKey: boolean; code: string; key: string }) {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return undefined
  const code = event.code || event.key
  if (code === 'Equal' || code === 'NumpadAdd' || event.key === '+' || event.key === '=') return 'in'
  if (code === 'Minus' || code === 'NumpadSubtract' || event.key === '-') return 'out'
  if (code === 'Digit0' || code === 'Numpad0' || event.key === '0') return 'fit'
  return undefined
}
