import { useState } from 'react'
import type { ShapeElement } from '../../../entities/presentation/schema.ts'
import { PositionField } from './PositionField.tsx'
import styles from './SlideEditor.module.css'

type ShapeStyle = ShapeElement['style']
type ShapeContent = ShapeElement['content']
type FillMode = 'solid' | 'gradient' | 'none'
type Dash = NonNullable<ShapeStyle['strokeDash']>
type Tip = NonNullable<ShapeStyle['lineEnd']>

// 보이는 이름은 짧게 쓰고 화면 낭독기에는 label 전체를 읽힌다
export function ColorField({ label, text = label, color, disabled, onChange }: {
  label: string
  text?: string
  color: string
  disabled: boolean
  onChange: (color: string) => void
}) {
  const [draft, setDraft] = useState<string>()
  function update(code: string) {
    setDraft(code)
    const match = /^#?([0-9a-f]{6})$/i.exec(code.trim())
    if (match) onChange('#' + match[1].toUpperCase())
  }
  return (
    <div className={styles.paintColor}>
      <span aria-hidden="true">{text}</span>
      <div>
        <input aria-label={label} type="color" value={color} disabled={disabled}
          onChange={(event) => onChange(event.target.value)} />
        <input aria-label={label + ' 코드'} type="text" spellCheck={false} autoComplete="off"
          value={draft ?? color.toUpperCase()} disabled={disabled} maxLength={7}
          title="6자리 색상 코드" aria-invalid={draft !== undefined && !/^#?[0-9a-f]{6}$/i.test(draft)}
          onChange={(event) => update(event.target.value)} onBlur={() => setDraft(undefined)}
          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur() }} />
      </div>
    </div>
  )
}

// 서식 막대의 도형 서식. 고르는 값은 바로 한 단계로 끝내고 입력하는 값은 칸을 떠날 때 끝낸다
export function ShapeAppearance({ element, disabled, onChange, onContent, onDone }: {
  element: ShapeElement
  disabled: boolean
  onChange: (style: ShapeStyle) => void
  onContent: (content: ShapeContent) => void
  onDone: () => void
}) {
  const { gradient, ...plain } = element.style
  const { content } = element
  const { width, height } = element.geometry
  const line = content.shape === 'line'
  // 말풍선 반경은 너비 1/6과 몸통 높이 절반까지다
  const maxRadius = content.shape === 'bubble' ? Math.min(width / 6, height * 0.4) : Math.min(width, height) / 2
  const noStroke = plain.stroke === null
  const mode: FillMode = gradient ? 'gradient' : plain.fill === null ? 'none' : 'solid'
  const pick = (style: ShapeStyle) => {
    onChange(style)
    onDone()
  }
  function setMode(next: FillMode) {
    const fill = gradient?.startColor ?? plain.fill ?? '#BFD6F6'
    if (next === 'gradient') {
      const endColor = fill.toUpperCase() === '#42618B' ? '#FFFFFF' : '#42618B'
      pick({ ...plain, fill, gradient: { startColor: fill, endColor, angle: 90 } })
    } else {
      pick({ ...plain, fill: next === 'none' ? null : fill })
    }
  }
  // 꼭짓점과 변은 계약이 정수라 소수를 넣으면 반올림한다
  return (
    <>
      {content.shape === 'star' && <div role="group" aria-label="별 모양" className={styles.formatGroup}>
        <PositionField label="꼭짓점" unit="개" min={4} max={12} value={content.points ?? 5} disabled={disabled}
          onChange={(points) => onContent({ ...content, points: Math.round(points) })} />
        <PositionField label="안쪽 비율" unit="%" min={20} max={80} value={Math.round((content.innerRatio ?? 0.5) * 100)} disabled={disabled}
          onChange={(ratio) => onContent({ ...content, innerRatio: ratio / 100 })} />
      </div>}
      {content.shape === 'polygon' && <PositionField label="변" unit="개" min={5} max={12} value={content.sides ?? 6} disabled={disabled}
        onChange={(sides) => onContent({ ...content, sides: Math.round(sides) })} />}
      {!line && <div role="group" aria-label="채우기" className={styles.formatGroup}>
        <select aria-label="채우기 방식" value={mode} disabled={disabled}
          onChange={(event) => setMode(event.target.value as FillMode)}>
          <option value="solid">단색</option>
          <option value="gradient">선형 그라디언트</option>
          <option value="none">없음</option>
        </select>
        {mode === 'solid' && <ColorField label="채우기 색상" text="채우기" color={plain.fill!} disabled={disabled}
          onChange={(fill) => onChange({ ...plain, fill })} />}
        {gradient && <>
          <ColorField label="시작 색상" text="시작" color={gradient.startColor} disabled={disabled}
            onChange={(startColor) => onChange({ ...plain, fill: startColor, gradient: { ...gradient, startColor } })} />
          <ColorField label="끝 색상" text="끝" color={gradient.endColor} disabled={disabled}
            onChange={(endColor) => onChange({ ...plain, gradient: { ...gradient, endColor } })} />
          <PositionField label="그라디언트 각도" unit="도" min={0} max={360} value={gradient.angle}
            disabled={disabled} onChange={(angle) => onChange({ ...plain, gradient: { ...gradient, angle } })} />
        </>}
      </div>}
      <div role="group" aria-label={line ? '선' : '테두리'} className={styles.formatGroup}>
        <ColorField label={line ? '선 색상' : '테두리 색상'} text={line ? '선' : '테두리'} color={plain.stroke ?? '#000000'} disabled={disabled || noStroke}
          onChange={(stroke) => onChange({ ...element.style, stroke })} />
        {!line && <label><input type="checkbox" disabled={disabled} checked={noStroke}
          onChange={(event) => pick({ ...element.style, stroke: event.target.checked ? null : '#000000' })} />테두리 없음</label>}
        <PositionField label={line ? '선 두께' : '테두리 두께'} min={0} value={plain.strokeWidth} disabled={disabled || noStroke}
          onChange={(strokeWidth) => onChange({ ...element.style, strokeWidth })} />
        <select aria-label={line ? '선 모양' : '테두리 선 모양'} value={plain.strokeDash ?? 'solid'} disabled={disabled || noStroke}
          onChange={(event) => pick({ ...element.style, strokeDash: event.target.value as Dash })}>
          <option value="solid">실선</option>
          <option value="dash">파선</option>
          <option value="dot">점선</option>
        </select>
        {line && (['lineStart', 'lineEnd'] as const).map((key) => (
          <select key={key} aria-label={key === 'lineStart' ? '시작 모양' : '끝 모양'} value={plain[key] ?? 'none'} disabled={disabled || noStroke}
            onChange={(event) => pick({ ...element.style, [key]: event.target.value as Tip })}>
            <option value="none">{key === 'lineStart' ? '시작 없음' : '끝 없음'}</option>
            <option value="arrow">{key === 'lineStart' ? '시작 화살표' : '끝 화살표'}</option>
          </select>
        ))}
      </div>
      {(content.shape === 'rect' || content.shape === 'bubble') && (
        <PositionField label="모서리 반경" min={0} max={maxRadius}
          value={Math.min(element.style.cornerRadius ?? 0, maxRadius)} disabled={disabled}
          onChange={(cornerRadius) => onChange({ ...element.style, cornerRadius })} />
      )}
    </>
  )
}
