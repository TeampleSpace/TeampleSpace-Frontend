import { useId, useRef } from 'react'
import type { Element, ElementPatch, ImageElement, ShapeElement, TextElement } from '../../../entities/presentation/schema.ts'
import { Button } from '../../../shared/ui/Button.tsx'
import { projectFont } from '../fontChoices.ts'
import type { FontChoice } from '../fontChoices.ts'
import type { RangeChange } from './TextEditor.tsx'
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
const turnedHint = '회전하거나 뒤집은 이미지는 자를 수 없어요. 원래대로 돌린 뒤 잘라 주세요'
// 글자 모양은 짧은 글자 단추로 두고 이름은 읽어 준다
const shapes = [['italic', '기울임', 'I'], ['underline', '밑줄', 'U'], ['strike', '취소선', 'S']] as const
const lists = [['none', '목록 없음'], ['bullet', '\u2022 글머리 기호'], ['number', '1. 번호 목록']] as const
const verticals = [['top', '세로 위쪽'], ['middle', '세로 가운데'], ['bottom', '세로 아래쪽']] as const
// 글자 크기에 대한 배수다. 계약은 -0.2에서 2까지 받는다
const letters = [-0.1, -0.05, 0, 0.05, 0.1, 0.2, 0.5]

// 선택한 요소 하나의 서식. 고르는 값은 바로 한 단계로 끝내고 입력하는 값은 칸을 떠날 때 끝낸다
export function FormatBar({ element, fonts, disabled, onEdit, onDone, onRange, onReplace, cropping = false, onCrop, onApplyCrop, onCancelCrop, onClearCrop }: {
  element: Element
  fonts: FontChoice[]
  disabled: boolean
  onEdit: Edit
  onDone: () => void
  // 글을 고치는 중 고른 글이 있으면 그 글에만 서식을 주고 참을 돌려준다
  onRange?: (change: RangeChange) => boolean
  onReplace: () => void
  // 이미지를 자르는 중인지와 자르기 동작. 자르는 중에는 적용과 취소만 둔다
  cropping?: boolean
  onCrop?: () => void
  onApplyCrop?: () => void
  onCancelCrop?: () => void
  onClearCrop?: () => void
}) {
  if (element.type === 'text') return <TextFormat element={element} fonts={fonts} disabled={disabled} onEdit={onEdit} onDone={onDone} onRange={onRange} />
  if (element.type === 'shape') return <>
    <ShapeAppearance element={element} disabled={disabled} onChange={(style) => onEdit({ style })}
      onContent={(content) => onEdit({ content })} onDone={onDone} />
    <Flips element={element} disabled={disabled} onEdit={onEdit} onDone={onDone} />
  </>
  if (element.type === 'image' && cropping) return <>
    <Button variant="primary" onClick={onApplyCrop}>적용</Button>
    <Button variant="secondary" onClick={onCancelCrop}>취소</Button>
    <p>밝은 틀을 끌거나 손잡이로 보일 영역을 골라요. Enter로 적용하고 Esc로 취소해요</p>
  </>
  const turned = element.type === 'image' && (element.geometry.rotation !== 0 || Boolean(element.style.flipX) || Boolean(element.style.flipY))
  if (element.type === 'image') return <>
    <Button variant="secondary" disabled={disabled} onClick={onReplace}>이미지 바꾸기</Button>
    <Button variant="secondary" disabled={disabled || turned} title={turned ? turnedHint : undefined} onClick={onCrop}>자르기</Button>
    {element.content.crop && <Button variant="secondary" disabled={disabled || turned} title={turned ? turnedHint : undefined} onClick={onClearCrop}>자르기 지우기</Button>}
    <AltField element={element} disabled={disabled} onEdit={onEdit} />
    <Flips element={element} disabled={disabled} onEdit={onEdit} onDone={onDone} />
  </>
  return null
}

function TextFormat({ element, fonts, disabled, onEdit, onDone, onRange = () => false }: {
  element: TextElement; fonts: FontChoice[]; disabled: boolean; onEdit: Edit; onDone: () => void; onRange?: (change: RangeChange) => boolean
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
  const letter = style.letterSpacing ?? 0
  const gaps = letters.includes(letter) ? letters : [...letters, letter].sort((a, b) => a - b)
  return <>
    <select aria-label="글꼴" value={style.fontFamily} disabled={disabled} onChange={(event) => pick({ fontFamily: event.target.value })}>
      {families.map((font) => <option key={font.family} value={font.family}>{font.label}</option>)}
    </select>
    <PositionField label="글자 크기" value={style.fontSize} min={1} max={400} disabled={disabled}
      onChange={(fontSize) => onEdit(styled({ fontSize }))} />
    <select aria-label="굵기" value={style.fontWeight} disabled={disabled} onChange={(event) => pick({ fontWeight: Number(event.target.value) })}>
      {weights.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
    <ColorField label="글자색" color={style.color} disabled={disabled} onChange={(color) => onRange({ color }) || onEdit(styled({ color }))} />
    <div role="group" aria-label="가로 정렬" className={styles.formatGroup}>
      {aligns.map(([align, label]) => (
        <Button key={align} variant="secondary" aria-pressed={style.align === align} disabled={disabled}
          onClick={() => style.align !== align && pick({ align })}>{label}</Button>
      ))}
    </div>
    <select aria-label="줄 간격" value={style.lineHeight} disabled={disabled} onChange={(event) => pick({ lineHeight: Number(event.target.value) })}>
      {heights.map((value) => <option key={value} value={value}>{`줄 간격 ${value}배`}</option>)}
    </select>
    <div role="group" aria-label="글자 모양" className={styles.formatGroup}>
      {/* 누를 때 입력창의 고른 글을 지키고, 고른 글이 없으면 글상자 전체를 바꾼다 */}
      <Button variant="secondary" aria-label="굵게" title="굵게" aria-pressed={style.fontWeight >= 700} disabled={disabled}
        className={styles.bold} onMouseDown={(event) => event.preventDefault()}
        onClick={() => onRange({ toggle: 'bold' }) || pick({ fontWeight: style.fontWeight >= 700 ? 400 : 700 })}>B</Button>
      {shapes.map(([key, label, mark]) => (
        <Button key={key} variant="secondary" aria-label={label} title={label} aria-pressed={Boolean(style[key])} disabled={disabled}
          className={styles[key]} onMouseDown={(event) => event.preventDefault()}
          onClick={() => onRange({ toggle: key }) || pick({ [key]: !style[key] })}>{mark}</Button>
      ))}
    </div>
    <select aria-label="목록" value={style.list ?? 'none'} disabled={disabled}
      onChange={(event) => pick({ list: event.target.value as (typeof lists)[number][0] })}>
      {lists.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
    <select aria-label="세로 정렬" value={style.verticalAlign ?? 'top'} disabled={disabled}
      onChange={(event) => pick({ verticalAlign: event.target.value as (typeof verticals)[number][0] })}>
      {verticals.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
    <select aria-label="자간" value={letter} disabled={disabled} onChange={(event) => pick({ letterSpacing: Number(event.target.value) })}>
      {gaps.map((value) => <option key={value} value={value}>{`자간 ${Math.round(value * 100)}%`}</option>)}
    </select>
  </>
}

// 도형과 이미지를 상자 안에서 거울처럼 뒤집는다
function Flips({ element, disabled, onEdit, onDone }: { element: ShapeElement | ImageElement; disabled: boolean; onEdit: Edit; onDone: () => void }) {
  return (
    <div role="group" aria-label="뒤집기" className={styles.formatGroup}>
      {([['flipX', '좌우 뒤집기'], ['flipY', '상하 뒤집기']] as const).map(([key, label]) => (
        <Button key={key} variant="secondary" aria-pressed={Boolean(element.style[key])} disabled={disabled}
          onClick={() => {
            onEdit({ style: { ...element.style, [key]: !element.style[key] } })
            onDone()
          }}>{label}</Button>
      ))}
    </div>
  )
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
