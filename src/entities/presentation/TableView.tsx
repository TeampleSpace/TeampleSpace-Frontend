import type { CSSProperties } from 'react'
import type { TableContent, TableStyle } from './table.ts'
import { CELL_PAD_X, CELL_PAD_Y, tableLayout, type VerticalAlign } from './tableLayout.ts'

// 글이 글 영역보다 높으면 세로 정렬과 상관없이 위에서부터 놓도록 남는 자리를 자동 여백으로 나눈다
const margin: Record<VerticalAlign, CSSProperties> = {
  top: {},
  middle: { marginTop: 'auto', marginBottom: 'auto' },
  bottom: { marginTop: 'auto' },
}

// 표를 요소 상자 크기로 그린다. 글은 셀 사각형에서 잘라 내고 투명도와 그림자는 요소 바깥에서 준다
export function TableView({ content, style, width, height }: {
  content: TableContent
  style: TableStyle
  width: number
  height: number
}) {
  const layout = tableLayout(content, style, width, height)
  const rows = content.cells.length
  return (
    <div role="table" aria-rowcount={rows} style={{ position: 'relative', width, height }}>
      {layout.cells.map((cell) => (
        <div key={`${cell.row}:${cell.col}`} role="cell"
          style={{
            position: 'absolute', left: cell.x, top: cell.y, width: cell.width, height: cell.height, boxSizing: 'border-box',
            padding: `${CELL_PAD_Y}px ${CELL_PAD_X}px`, overflow: 'hidden', display: 'flex', flexDirection: 'column',
            background: cell.fill ?? undefined,
          }}>
          <div style={{
            ...margin[cell.verticalAlign], flex: 'none', width: cell.textBox.width,
            fontFamily: `'${style.fontFamily}', var(--font-slide)`, fontSize: style.fontSize, lineHeight: style.lineHeight ?? 1.4,
            fontWeight: cell.weight, color: cell.color, textAlign: cell.align,
            whiteSpace: 'pre-wrap', wordBreak: 'keep-all', overflowWrap: 'anywhere',
          }}>{cell.text}</div>
        </div>
      ))}
      {layout.borders.length > 0 && (
        <svg width={width} height={height} aria-hidden="true" style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none' }}>
          {layout.borders.map((border, index) => (
            <line key={index} {...border} stroke={layout.borderColor!} strokeWidth={layout.borderWidth} />
          ))}
        </svg>
      )}
    </div>
  )
}
