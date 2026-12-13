import type { TableElement } from '../../../entities/presentation/schema.ts'
import type { TableContent } from '../../../entities/presentation/table.ts'
import { addColumn, addRow, removeColumn, removeRow, setCellFormat, setHeaderRow } from '../../../entities/presentation/tableEdit.ts'
import type { Edit } from '../../../entities/presentation/chartEdit.ts'
import { tableLayout } from '../../../entities/presentation/tableLayout.ts'
import { Button } from '../../../shared/ui/Button.tsx'
import type { Cell } from '../tableCells.ts'
import { ColorField } from './ShapeAppearance.tsx'
import styles from './SlideEditor.module.css'

const aligns = [['', '표 기본 정렬'], ['left', '왼쪽'], ['center', '가운데'], ['right', '오른쪽']] as const

// 고른 표의 행과 열, 머리 행, 고른 셀의 서식. 한도를 넘으면 바꾸지 않고 이유를 알린다
// 고르는 값은 바로 한 단계로 끝내고 색은 칸을 떠날 때 끝낸다
export function TableFormat({ element, cell, disabled, onContent, onDone, onCell, onNotice }: {
  element: TableElement
  cell: Cell
  disabled: boolean
  onContent: (content: TableContent) => void
  onDone: () => void
  onCell: (cell: Cell) => void
  onNotice: (reason: string) => void
}) {
  const { content } = element
  const { row, col } = cell
  const shown = tableLayout(content, element.style, element.geometry.width, element.geometry.height)
    .cells.find((item) => item.row === row && item.col === col)
  const run = (edit: Edit<TableContent>, next?: Cell, finish = true) => {
    if ('reason' in edit) return onNotice(edit.reason)
    onContent(edit.value)
    if (next) onCell(next)
    if (finish) onDone()
  }
  const format = (change: Parameters<typeof setCellFormat>[3], finish = true) => run(setCellFormat(content, row, col, change), undefined, finish)
  return <>
    <span className={styles.cellName}>{row + 1}행 {col + 1}열</span>
    <Button variant="secondary" disabled={disabled} onClick={() => run(addRow(content, row), { row: row + 1, col })}>위에 행 넣기</Button>
    <Button variant="secondary" disabled={disabled} onClick={() => run(addRow(content, row + 1))}>아래에 행 넣기</Button>
    <Button variant="secondary" disabled={disabled} onClick={() => run(removeRow(content, row))}>행 지우기</Button>
    <Button variant="secondary" disabled={disabled} onClick={() => run(addColumn(content, col), { row, col: col + 1 })}>왼쪽에 열 넣기</Button>
    <Button variant="secondary" disabled={disabled} onClick={() => run(addColumn(content, col + 1))}>오른쪽에 열 넣기</Button>
    <Button variant="secondary" disabled={disabled} onClick={() => run(removeColumn(content, col))}>열 지우기</Button>
    <label><input type="checkbox" checked={content.headerRow === true} disabled={disabled}
      onChange={(event) => run(setHeaderRow(content, event.target.checked))} />머리 행</label>
    <ColorField label="셀 채우기 색상" text="셀 채우기" color={shown?.fill ?? '#FFFFFF'} disabled={disabled}
      onChange={(fill) => format({ fill }, false)} />
    <ColorField label="셀 글자 색상" text="셀 글자" color={shown?.color ?? element.style.color} disabled={disabled}
      onChange={(color) => format({ color }, false)} />
    <button type="button" className={styles.bold} aria-label="셀 굵게" aria-pressed={shown?.weight === 700} disabled={disabled}
      onMouseDown={(event) => event.preventDefault()} onClick={() => format({ bold: shown?.weight !== 700 })}>B</button>
    <select aria-label="셀 가로 정렬" value={content.cells[row]?.[col]?.align ?? ''} disabled={disabled}
      onChange={(event) => format({ align: (event.target.value || undefined) as 'left' | 'center' | 'right' | undefined })}>
      {aligns.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
    </select>
  </>
}
