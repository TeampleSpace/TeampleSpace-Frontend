import { useId, useRef } from 'react'
import type { Element, ElementPatch, ImageElement, TextElement } from '../../../entities/presentation/schema.ts'
import { Button } from '../../../shared/ui/Button.tsx'
import { projectFont } from '../fontChoices.ts'
import type { FontChoice } from '../fontChoices.ts'
import { PositionField } from './PositionField.tsx'
import { ColorField, ShapeAppearance } from './ShapeAppearance.tsx'
import styles from './SlideEditor.module.css'

type Edit = (patch: ElementPatch, input?: { composing?: boolean }) => void

const weights = [
  [100, '가장 얇게'], [200, '아주 얇게'], [300, '얇게'], [400, '보통'], [500, '중간'],
  [600, '약간 굵게'], [700, '굵게'], [800, '아주 굵게'], [900, '가장 굵게'],
] as const
const aligns = [['left', '왼쪽'], ['center', '가운데'], ['right', '오른쪽']] as const
// 생성한 발표가 쓰는 1에서 2 사이 값을 모두 고를 수 있게 0.1씩 둔다
const spacings = [1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2, 2.5, 3]

// 선택한 요소 하나의 서식. 고르는 값은 바로 한 단계로 끝내고 입력하는 값은 칸을 떠날 때 끝낸다
export function FormatBar({ element, fonts, disabled, onEdit, onDone, onReplace }: {
  element: Element
  fonts: FontChoice[]
  disabled: boolean
  onEdit: Edit
  onDone: () => void
  onReplace: () => void
}) {
  if (element.type === 'text') return <TextFormat element={element} fonts={fonts} disabled={disabled} onEdit={onEdit} onDone={onDone} />
  if (element.type === 'shape') return <ShapeAppearance element={element} disabled={disabled} onChange={(style) => onEdit({ style })}
    onContent={(content) => onEdit({ content })} onDone={onDone} />
  if (element.type === 'image') return <>
    <Button variant="secondary" disabled={disabled} onClick={onReplace}>이미지 바꾸기</Button>
    <AltField element={element} disabled={disabled} onEdit={onEdit} />
  </>
  return null
}

function TextFormat({ element, fonts, disabled, onEdit, onDone }: {
  element: TextElement; fonts: FontChoice[]; disabled: boolean; onEdit: Edit; onDone: () => void
}) {
  const { style } = element
  const styled = (next: Partial<TextElement['style']>) => ({ style: { ...style, ...next } })
  const pick = (next: Partial<TextElement['style']>) => {
    onEdit(styled(next))
    onDone()
  }
  // 목록에 없는 글꼴도 지금 값으로 보여 준다
  const families = fonts.some((font) => font.family === style.fontFamily)
    ? fonts
    : [{ family: style.fontFamily, label: style.fontFamily.startsWith(projectFont) ? '프로젝트 글꼴' : style.fontFamily }, ...fonts]
  const heights = spacings.includes(style.lineHeight) ? spacings : [...spacings, style.lineHeight].sort((a, b) => a - b)
  return <>
    <select aria-label="글꼴" value={style.fontFamily} disabled={disabled} onChange={(event) => pick({ fontFamily: event.target.value })}>
      {families.map((font) => <option key={font.family} value={font.family}>{font.label}</option>)}
    </select>
    <PositionField label="글자 크기" value={style.fontSize} min={1} max={400} disabled={disabled}
      onChange={(fontSize) => onEdit(styled({ fontSize }))} />
    <select aria-label="굵기" value={style.fontWeight} disabled={disabled} onChange={(event) => pick({ fontWeight: Number(event.target.value) })}>
      {weights.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
    <ColorField label="글자색" color={style.color} disabled={disabled} onChange={(color) => onEdit(styled({ color }))} />
    <div role="group" aria-label="가로 정렬" className={styles.formatGroup}>
      {aligns.map(([align, label]) => (
        <Button key={align} variant="secondary" aria-pressed={style.align === align} disabled={disabled}
          onClick={() => style.align !== align && pick({ align })}>{label}</Button>
      ))}
    </div>
    <select aria-label="줄 간격" value={style.lineHeight} disabled={disabled} onChange={(event) => pick({ lineHeight: Number(event.target.value) })}>
      {heights.map((value) => <option key={value} value={value}>{`줄 간격 ${value}배`}</option>)}
    </select>
  </>
}

function AltField({ element, disabled, onEdit }: { element: ImageElement; disabled: boolean; onEdit: Edit }) {
  const hint = useId()
  const composing = useRef(false)
  const { alt } = element.content
  const write = (value: string, input: boolean) => onEdit({ content: { ...element.content, alt: value } }, { composing: input })
  const empty = !alt.trim()
  return (
    <div className={styles.altField}>
      <label>
        대체 텍스트
        <input value={alt} maxLength={200} disabled={disabled} aria-describedby={empty ? hint : undefined}
          title="이미지를 볼 수 없는 사람에게 읽어 줄 설명이에요. 내보낸 파일에도 들어가요"
          onChange={(event) => write(event.target.value, composing.current)}
          onCompositionStart={() => { composing.current = true }}
          onCompositionEnd={(event) => {
            composing.current = false
            write(event.currentTarget.value, false)
          }} />
      </label>
      {empty && <span id={hint} className={styles.altEmpty}>대체 텍스트가 비어 있어요</span>}
    </div>
  )
}
