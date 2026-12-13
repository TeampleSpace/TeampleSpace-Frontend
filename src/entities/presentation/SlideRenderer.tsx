import { useId, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { Element, ImageElement, Presentation, ShapeElement, Slide, TextElement } from './schema.ts'
import { ChartView } from './ChartView.tsx'
import { TableView } from './TableView.tsx'
import styles from './SlideRenderer.module.css'
import { textBlocks, textStyle, verticalJustify } from './textStyle.ts'
import { strokeBox } from './strokeBox.ts'
import { effectStyle } from './effects.ts'
import { gradientLine } from './gradient.ts'
import { SlideBackground } from './SlideBackground.tsx'
import { bubblePath, dashArray, lineShape, pointList, polygonPoints, starPoints, trianglePoints } from './shapes.ts'

type Props = {
  canvas: Presentation['canvas']
  slide: Slide
  // 화면 배율. 문서 좌표는 바꾸지 않는다
  scale: number
  // 편집 중이라 따로 그리는 요소
  hiddenElementId?: string
  // 선택 표시 같은 편집 장식. 문서 좌표로 배치한다
  children?: ReactNode
}

function boxStyle(element: Element): CSSProperties {
  const { x, y, width, height } = element.geometry
  return { left: x, top: y, width, height, ...effectStyle(element) }
}

function ElementView({ element }: { element: Element }) {
  if (element.type === 'text') {
    return (
      <div className={styles.text} style={{ ...boxStyle(element), ...textStyle(element), justifyContent: verticalJustify[element.style.verticalAlign ?? 'top'] }}>
        <TextBody element={element} />
      </div>
    )
  }
  if (element.type === 'image') return <ImageView element={element} />
  if (element.type === 'table') {
    return (
      <div className={styles.table} style={boxStyle(element)}>
        <TableView content={element.content} style={element.style} width={element.geometry.width} height={element.geometry.height} />
      </div>
    )
  }
  if (element.type === 'chart') {
    return (
      <div className={styles.chart} style={boxStyle(element)}>
        <ChartView content={element.content} style={element.style} width={element.geometry.width} height={element.geometry.height} />
      </div>
    )
  }
  if (element.type === 'unknown') return <div className={styles.missing} style={boxStyle(element)}>아직 표시하지 못하는 요소예요</div>
  return <ShapeView element={element} />
}

// 목록은 줄마다 표식을 단다. plain이면 구간 서식 없이 표식만 보여 편집 중인 입력창 밑에 깐다
export function TextBody({ element, plain }: { element: TextElement; plain?: boolean }) {
  const blocks = plain ? textBlocks({ ...element, content: { text: element.content.text } }) : textBlocks(element)
  return blocks.map((block, index) => (
    <div key={index} className={block.marker ? styles.item : undefined} style={block.indent ? { paddingLeft: `${block.indent}em` } : undefined}>
      {block.marker && <span className={styles.marker} style={{ width: `${block.indent}em`, marginLeft: `-${block.indent}em` }}>{block.marker}</span>}
      {block.runs.map((run, at) => plain
        ? <span key={at} className={styles.hidden}>{run.text}</span>
        : run.style ? <span key={at} style={run.style}>{run.text}</span> : run.text)}
    </div>
  ))
}

// 주소가 없거나 받지 못한 이미지는 같은 자리에 안내를 그린다
function ImageView({ element }: { element: ImageElement }) {
  const { url, alt, crop } = element.content
  const [broken, setBroken] = useState<string>()
  if (!url || broken === url) {
    return <div className={styles.missing} style={boxStyle(element)}>이미지를 불러오지 못했어요</div>
  }
  // 자르기는 원본에 대한 비율이다. 잘라 낸 영역이 상자를 채우도록 원본을 키워 옮긴다
  const area = crop ?? { x: 0, y: 0, width: 1, height: 1 }
  return (
    <div className={styles.imageBox} style={boxStyle(element)}>
      <img
        className={styles.image}
        style={{
          width: `${100 / area.width}%`,
          height: `${100 / area.height}%`,
          left: `${(-area.x / area.width) * 100}%`,
          top: `${(-area.y / area.height) * 100}%`,
        }}
        src={url}
        alt={alt}
        draggable={false}
        onError={() => setBroken(url)}
      />
    </div>
  )
}


function ShapeView({ element }: { element: ShapeElement }) {
  const gradientId = useId()
  const { width, height } = element.geometry
  const { content } = element
  const { fill, gradient, stroke, strokeWidth, cornerRadius = 0, strokeDash } = element.style
  if (content.shape === 'line') {
    // 선은 상자 높이와 상관없이 굵기 전체를 긋는다
    const w = stroke && strokeWidth > 0 ? strokeWidth : 0
    const line = lineShape(width, height, w, element.style.lineStart === 'arrow', element.style.lineEnd === 'arrow')
    return (
      <svg className={styles.shape} style={boxStyle(element)} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        {w > 0 && stroke && <>
          <line x1={line.x1} y1={line.y} x2={line.x2} y2={line.y} stroke={stroke} strokeWidth={w} strokeDasharray={dashArray(strokeDash, w)} />
          {line.heads.map((head, index) => <polygon key={index} points={pointList(head)} fill={stroke} />)}
        </>}
      </svg>
    )
  }
  const box = strokeBox(width, height, stroke, strokeWidth, cornerRadius)
  const paint = {
    fill: gradient ? `url(#${gradientId})` : fill ?? 'none',
    stroke: box.w ? stroke ?? 'none' : 'none',
    strokeWidth: box.w,
    strokeLinejoin: 'miter' as const,
    strokeMiterlimit: 4,
    strokeDasharray: dashArray(strokeDash, box.w),
  }
  const outline = () => {
    switch (content.shape) {
      case 'ellipse': return <ellipse cx={width / 2} cy={height / 2} rx={box.width / 2} ry={box.height / 2} {...paint} />
      case 'triangle': return <polygon points={pointList(trianglePoints(box))} {...paint} />
      case 'star': return <polygon points={pointList(starPoints(box, content.points, content.innerRatio))} {...paint} />
      case 'polygon': return <polygon points={pointList(polygonPoints(box, content.sides))} {...paint} />
      // 모서리 반경은 사각형처럼 바깥 가장자리 기준이다
      case 'bubble': return <path d={bubblePath(box, Math.max(0, cornerRadius - box.w / 2))} {...paint} />
      default: return <rect x={box.x} y={box.y} width={box.width} height={box.height} rx={box.radius} {...paint} />
    }
  }
  return (
    <svg
      className={styles.shape}
      style={boxStyle(element)}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
    >
      {gradient && <defs>
        <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" {...gradientLine(width, height, gradient.angle)}>
          <stop offset="0%" stopColor={gradient.startColor} />
          <stop offset="100%" stopColor={gradient.endColor} />
        </linearGradient>
      </defs>}
      {outline()}
    </svg>
  )
}

// 문서를 그리기만 한다. 네트워크 요청과 편집 상태는 다루지 않는다
// 텍스트와 이미지는 DOM, 도형은 SVG로 그린다
export function SlideRenderer({ canvas, slide, scale, hiddenElementId, children }: Props) {
  const elements = slide.elements
    .filter((element) => !element.deletedAt && element.id !== hiddenElementId)
    .sort((a, b) => a.geometry.z - b.geometry.z)

  return (
    <div
      className={styles.frame}
      style={{ width: canvas.width * scale, height: canvas.height * scale }}
    >
      <div
        className={styles.canvas}
        style={{ width: canvas.width, height: canvas.height, transform: `scale(${scale})` }}
      >
        <SlideBackground background={slide.background} width={canvas.width} height={canvas.height} />
        {elements.map((element) => (
          <ElementView key={element.id} element={element} />
        ))}
        {children}
      </div>
    </div>
  )
}
