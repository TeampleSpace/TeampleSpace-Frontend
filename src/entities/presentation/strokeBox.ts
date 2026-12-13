// 테두리는 굵기 전체가 요소 상자 안쪽에 보인다. PDF와 PPTX도 같은 규칙으로 그린다
// 보이는 굵기 w는 짧은 변의 절반을 넘지 않고, 외곽선은 상자를 네 변에서 w/2 들인 자리에 긋는다
export function strokeBox(width: number, height: number, stroke: string | null | undefined, strokeWidth: number, cornerRadius = 0) {
  const w = stroke && strokeWidth > 0 ? Math.min(strokeWidth, Math.min(width, height) / 2) : 0
  // 모서리 반경은 바깥 가장자리 기준이라 외곽선 반경은 w/2만큼 작다
  const radius = Math.max(0, Math.min(cornerRadius, width / 2, height / 2) - w / 2)
  return { w, x: w / 2, y: w / 2, width: width - w, height: height - w, radius }
}
