import { useEffect, useRef } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import type { TableElement } from '../../../entities/presentation/schema.ts'
import type { TableContent } from '../../../entities/presentation/table.ts'
import { setCellText } from '../../../entities/presentation/tableEdit.ts'
import { CELL_PAD_X, CELL_PAD_Y, tableLayout } from '../../../entities/presentation/tableLayout.ts'
import { zoomShortcut } from '../coords.ts'
import { moveBoundary, stepCell, type Cell } from '../tableCells.ts'
import styles from './SlideStage.module.css'

// 표 상자와 같은 자리, 같은 회전의 상자. 뒤집은 표는 셀 자리를 거울로 옮겨 놓는다
function boxStyle(element: TableElement, scale: number): CSSProperties {
  const { x, y, width, height, rotation } = element.geometry
  return { left: x, top: y, width, height, transform: rotation ? `rotate(${rotation}deg)` : undefined, '--stage-scale': scale } as CSSProperties
}
const mirror = (at: number, size: number, total: number, flip?: boolean) => (flip ? total - at - size : at)

// 셀 하나를 고치는 입력창. Tab과 Shift와 Tab으로 셀을 옮기고 Esc로 끝낸다
// 옮겨 다니며 고친 것은 편집을 끝낼 때 되돌리기 한 단계가 된다
export function CellEditor({ element, cell, scale, readOnly, onCell, onInput, onLimit, onDone }: {
  element: TableElement
  cell: Cell
  scale: number
  readOnly: boolean
  onCell: (cell: Cell) => void
  onInput: (content: TableContent, composing: boolean) => void
  onLimit: (reason: string) => void
  onDone: (escaped: boolean) => void
}) {
  const { width, height } = element.geometry
  const { style } = element
  const at = tableLayout(element.content, style, width, height).cells.find((item) => item.row === cell.row && item.col === cell.col)
  const area = useRef<HTMLTextAreaElement>(null)
  const composing = useRef(false)
  const escaped = useRef(false)
  useEffect(() => {
    const node = area.current
    if (!node) return
    node.focus()
    node.setSelectionRange(node.value.length, node.value.length)
  }, [cell.row, cell.col])
  if (!at) return null
  const send = (text: string, typing: boolean) => {
    const edit = setCellText(element.content, cell.row, cell.col, text)
    if ('reason' in edit) return onLimit(edit.reason)
    onInput(edit.value, typing)
  }
  return (
    <div className={styles.tableBox} style={boxStyle(element, scale)} data-keep-editing>
      <textarea
        ref={area}
        className={styles.cellEditor}
        aria-label={`표 ${cell.row + 1}행 ${cell.col + 1}열 셀 편집`}
        value={at.text}
        readOnly={readOnly}
        spellCheck={false}
        style={{
          left: mirror(at.x, at.width, width, style.flipX),
          top: mirror(at.y, at.height, height, style.flipY),
          width: at.width,
          height: at.height,
          padding: `${CELL_PAD_Y}px ${CELL_PAD_X}px`,
          background: at.fill ?? '#FFFFFF',
          color: at.color,
          fontFamily: `'${style.fontFamily}', var(--font-slide)`,
          fontSize: style.fontSize,
          fontWeight: at.weight,
          lineHeight: style.lineHeight ?? 1.4,
          textAlign: at.align,
        }}
        // 입력창을 눌러 커서를 옮겨도 무대의 선택 해제로 넘기지 않는다
        onPointerDown={(event) => event.stopPropagation()}
        onChange={(event) => send(event.target.value, composing.current)}
        onCompositionStart={() => { composing.current = true }}
        // 마지막 조합 입력과 글이 같아도 조합이 끝났다고 알려 저장 대기 시간을 센다
        onCompositionEnd={(event) => {
          composing.current = false
          send(event.currentTarget.value, false)
        }}
        onBlur={(event) => {
          if (event.relatedTarget instanceof Element && event.relatedTarget.closest('[data-keep-editing]')) return
          onDone(escaped.current)
        }}
        onKeyDown={(event) => {
          const mod = (event.ctrlKey || event.metaKey) && !event.altKey
          const code = event.code || `Key${event.key.toUpperCase()}`
          if (!(mod && code === 'KeyS') && !zoomShortcut(event)) event.stopPropagation()
          if (event.nativeEvent.isComposing || event.keyCode === 229) return
          if (event.key === 'Escape') {
            escaped.current = true
            event.currentTarget.blur()
          } else if (event.key === 'Tab') {
            event.preventDefault()
            onCell(stepCell(cell, element.content, event.shiftKey))
          }
        }}
      />
    </div>
  )
}

// 고른 표의 열과 행 경계. 끌거나 방향키로 옮기면 이웃한 두 칸의 비율만 바꾼다
export function TableHandles({ element, scale, onChange, onCommit }: {
  element: TableElement
  scale: number
  onChange: (content: TableContent) => void
  onCommit: () => void
}) {
  const { width, height, rotation } = element.geometry
  const { content, style } = element
  const drag = useRef<{ x: number; y: number; ratios?: number[] }>(undefined)
  const layout = tableLayout(content, style, width, height)
  const rows = content.cells.length
  const columns = content.cells[0].length
  const edges = (sizes: number[]) => sizes.slice(0, -1).map((_, index) => sizes.slice(0, index + 1).reduce((sum, size) => sum + size, 0))
  const columnSizes = layout.cells.filter((item) => item.row === 0).map((item) => item.width)
  const rowSizes = layout.cells.filter((item) => item.col === 0).map((item) => item.height)

  function handle(axis: 'col' | 'row', index: number, at: number) {
    const vertical = axis === 'col'
    const flip = vertical ? style.flipX : style.flipY
    const key = vertical ? 'columnWidths' : 'rowHeights'
    const move = (ratios: number[] | undefined, delta: number) =>
      onChange({ ...content, [key]: moveBoundary(ratios, vertical ? columns : rows, vertical ? width : height, index, flip ? -delta : delta) })
    // 화면에서 움직인 거리를 표의 가로나 세로 방향으로 돌려 문서 단위로 잰다
    const along = (event: ReactPointerEvent) => {
      const start = drag.current!
      const dx = (event.clientX - start.x) / scale
      const dy = (event.clientY - start.y) / scale
      const radians = (rotation * Math.PI) / 180
      return vertical ? dx * Math.cos(radians) + dy * Math.sin(radians) : dy * Math.cos(radians) - dx * Math.sin(radians)
    }
    const finish = () => {
      if (!drag.current) return
      drag.current = undefined
      onCommit()
    }
    const position = mirror(at, 0, vertical ? width : height, flip)
    return (
      <div
        key={`${axis}${index}`}
        role="separator"
        tabIndex={0}
        aria-orientation={vertical ? 'vertical' : 'horizontal'}
        aria-label={vertical ? `${index + 1}열과 ${index + 2}열 경계` : `${index + 1}행과 ${index + 2}행 경계`}
        className={styles.boundary}
        style={vertical ? { left: position } : { top: position }}
        onPointerDown={(event) => {
          event.stopPropagation()
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { x: event.clientX, y: event.clientY, ratios: content[key] }
        }}
        onPointerMove={(event) => {
          if (drag.current) move(drag.current.ratios, along(event))
        }}
        // 끌다 취소돼도 이미 바꾼 비율이 있으니 같은 묶음으로 끝낸다
        onPointerUp={finish}
        onPointerCancel={finish}
        onKeyDown={(event) => {
          const step = { ArrowLeft: -4, ArrowUp: -4, ArrowRight: 4, ArrowDown: 4 }[event.key]
          if (step === undefined) return
          event.preventDefault()
          event.stopPropagation()
          move(content[key], step)
          onCommit()
        }}
      />
    )
  }

  return (
    <div className={styles.tableBox} style={boxStyle(element, scale)}>
      {edges(columnSizes).map((at, index) => handle('col', index, at))}
      {edges(rowSizes).map((at, index) => handle('row', index, at))}
    </div>
  )
}
