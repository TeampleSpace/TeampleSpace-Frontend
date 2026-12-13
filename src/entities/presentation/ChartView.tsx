import type { ChartContent, ChartStyle } from './chart.ts'
import { chartMarks, estimateWidth, type Measure } from './chartLayout.ts'

// 차트를 요소 상자 크기의 SVG로 그린다. 투명도와 그림자는 요소 바깥에서 준다
export function ChartView({ content, style, width, height, measure = estimateWidth }: {
  content: ChartContent
  style: ChartStyle
  width: number
  height: number
  measure?: Measure
}) {
  const marks = chartMarks(content, style, width, height, measure)
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={content.title ?? '차트'}
      style={{ display: 'block' }}>
      {marks.map((mark, index) => {
        switch (mark.type) {
          case 'text':
            return (
              <text key={index} x={mark.x} y={mark.y} textAnchor={mark.anchor} dominantBaseline="central" fill={style.color}
                fontFamily={`'${style.fontFamily}', var(--font-slide)`} fontSize={mark.size} fontWeight={mark.weight}>
                {mark.text}
              </text>
            )
          case 'rect':
            return <rect key={index} x={mark.x} y={mark.y} width={mark.width} height={mark.height} fill={mark.color} />
          case 'line':
            return <line key={index} x1={mark.x1} y1={mark.y1} x2={mark.x2} y2={mark.y2} stroke={mark.color} strokeOpacity={mark.opacity} strokeWidth={1} />
          case 'polyline':
            return <polyline key={index} points={mark.points.map((point) => point.join(',')).join(' ')} fill="none" stroke={mark.color} strokeWidth={2} strokeLinejoin="round" />
          case 'circle':
            return mark.fill
              ? <circle key={index} cx={mark.cx} cy={mark.cy} r={mark.r} fill={mark.color} />
              : <circle key={index} cx={mark.cx} cy={mark.cy} r={mark.r} fill="none" stroke={mark.color} strokeOpacity={mark.opacity} strokeWidth={1} />
          case 'path':
            return <path key={index} d={mark.d} fill={mark.color} />
        }
      })}
    </svg>
  )
}
