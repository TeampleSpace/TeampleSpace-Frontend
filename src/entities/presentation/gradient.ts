// CSS 각도에 맞춰 상자의 네 꼭짓점을 포함하는 그라디언트 선을 구한다. 0도는 아래에서 위, 90도는 왼쪽에서 오른쪽이다
// 도형과 슬라이드 배경이 같은 선을 쓴다
export function gradientLine(width: number, height: number, angle: number) {
  const radians = angle * Math.PI / 180
  const dx = Math.sin(radians)
  const dy = -Math.cos(radians)
  const length = (width * Math.abs(dx) + height * Math.abs(dy)) / 2
  return {
    x1: width / 2 - dx * length, y1: height / 2 - dy * length,
    x2: width / 2 + dx * length, y2: height / 2 + dy * length,
  }
}
