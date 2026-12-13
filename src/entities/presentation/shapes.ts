// 사각형과 타원 말고 다른 도형의 좌표. 화면, PDF, PPTX가 같은 값을 쓴다
// 넓이와 높이는 strokeBox로 테두리 굵기 절반을 들인 상자다
type Box = { x: number; y: number; width: number; height: number }
type Point = [number, number]

const round = (value: number) => Math.round(value * 100) / 100

// 단위 좌표의 꼭짓점을 경계가 상자에 꽉 차게 늘린다
function fit(points: Point[], box: Box): Point[] {
  const xs = points.map(([x]) => x)
  const ys = points.map(([, y]) => y)
  const [minX, minY] = [Math.min(...xs), Math.min(...ys)]
  const [spanX, spanY] = [Math.max(...xs) - minX || 1, Math.max(...ys) - minY || 1]
  return points.map(([x, y]) => [round(box.x + ((x - minX) / spanX) * box.width), round(box.y + ((y - minY) / spanY) * box.height)])
}

// 첫 꼭짓점이 위인 원 위의 점. 반지름이 둘이면 번갈아 쓴다
function around(count: number, radii: number[]): Point[] {
  return Array.from({ length: count }, (_, index) => {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count
    const radius = radii[index % radii.length]
    return [Math.cos(angle) * radius, Math.sin(angle) * radius]
  })
}

export function trianglePoints(box: Box): Point[] {
  return fit([[0.5, 0], [1, 1], [0, 1]], box)
}

export function starPoints(box: Box, points = 5, innerRatio = 0.5): Point[] {
  return fit(around(points * 2, [1, innerRatio]), box)
}

export function polygonPoints(box: Box, sides = 6): Point[] {
  return fit(around(sides, [1]), box)
}

// 몸통은 위 80%의 둥근 사각형, 꼬리는 아래 20%의 삼각형이고 한 외곽선으로 잇는다
// 꼬리 밑변은 너비 1/6에서 5/12, 꼬리 끝은 너비 1/6의 상자 아랫변이라 꼬리 왼쪽 변이 수직이다
export function bubblePath(box: Box, cornerRadius: number): string {
  const { x, y, width, height } = box
  const body = height * 0.8
  const r = round(Math.max(0, Math.min(cornerRadius, width / 6, body / 2)))
  const [left, right, top, bottom] = [x, round(x + width), y, round(y + body)]
  const tail = { start: round(x + width / 6), end: round(x + (width * 5) / 12), tip: round(y + height) }
  const arc = (toX: number, toY: number) => (r ? ` A ${r} ${r} 0 0 1 ${round(toX)} ${round(toY)}` : '')
  return [
    `M ${round(left + r)} ${top}`,
    `H ${round(right - r)}${arc(right, top + r)}`,
    `V ${round(bottom - r)}${arc(right - r, bottom)}`,
    `H ${tail.end} L ${tail.start} ${tail.tip} L ${tail.start} ${bottom}`,
    `H ${round(left + r)}${arc(left, bottom - r)}`,
    `V ${round(top + r)}${arc(left + r, top)} Z`,
  ].join(' ')
}

// 선 모양. 파선은 선 4w 틈 3w, 점선은 선 1w 틈 1w이고 끝은 모두 butt다
export function dashArray(dash: 'solid' | 'dash' | 'dot' | undefined, w: number): string | undefined {
  if (!w || !dash || dash === 'solid') return undefined
  return dash === 'dash' ? `${round(w * 4)} ${round(w * 3)}` : `${round(w)} ${round(w)}`
}

// 선은 상자 왼쪽 가운데에서 오른쪽 가운데로 굵기 전체를 긋는다. 상자 높이는 쓰지 않는다
// 화살촉은 선 색으로 채운 이등변 삼각형이고 길이와 너비는 굵기의 3배, 굵기가 2보다 작으면 2로 잰다
// 길이는 선 길이의 절반을 넘지 않고 선 몸통은 화살촉 밑변에서 끝난다
export function lineShape(width: number, height: number, w: number, start = false, end = false) {
  const y = height / 2
  const size = Math.min(3 * Math.max(w, 2), width / 2)
  const head = (tip: number, base: number): Point[] => [[round(tip), round(y)], [round(base), round(y - size / 2)], [round(base), round(y + size / 2)]]
  return {
    x1: round(start ? size : 0),
    x2: round(end ? width - size : width),
    y: round(y),
    heads: [...(start ? [head(0, size)] : []), ...(end ? [head(width, width - size)] : [])],
  }
}

export const pointList = (points: Point[]) => points.map((point) => point.join(',')).join(' ')
