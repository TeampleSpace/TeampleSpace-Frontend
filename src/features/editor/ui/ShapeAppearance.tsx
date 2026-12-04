import { useState } from 'react'
import type { ShapeElement } from '../../../entities/presentation/schema.ts'
import { PositionField } from './PositionField.tsx'
import styles from './SlideEditor.module.css'

type ShapeStyle = ShapeElement['style']
type FillMode = 'solid' | 'gradient' | 'none'

function ColorField({ label, color, disabled, onChange }: {
  label: string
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
      <span>{label}</span>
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

export function ShapeAppearance({ element, disabled, onChange }: {
  element: ShapeElement
  disabled: boolean
  onChange: (style: ShapeStyle) => void
}) {
  const { gradient, ...plain } = element.style
  const maxRadius = Math.min(element.geometry.width, element.geometry.height) / 2
  const mode: FillMode = gradient ? 'gradient' : plain.fill === null ? 'none' : 'solid'
  function setMode(next: FillMode) {
    const fill = gradient?.startColor ?? plain.fill ?? '#BFD6F6'
    if (next === 'gradient') {
      const endColor = fill.toUpperCase() === '#42618B' ? '#FFFFFF' : '#42618B'
      onChange({ ...plain, fill, gradient: { startColor: fill, endColor, angle: 90 } })
    } else {
      onChange({ ...plain, fill: next === 'none' ? null : fill })
    }
  }
  return (
    <>
      {element.content.shape === 'rect' && <>
        <h3>박스 모서리</h3>
        <div className={styles.position}>
          <PositionField label="모서리 반경" min={0} max={maxRadius}
            value={Math.min(element.style.cornerRadius ?? 0, maxRadius)} disabled={disabled}
            onChange={(cornerRadius) => onChange({ ...element.style, cornerRadius })} />
        </div>
      </>}
      <h3>채우기</h3>
      <div className={styles.paint}>
        <select aria-label="채우기 방식" value={mode} disabled={disabled}
          onChange={(event) => setMode(event.target.value as FillMode)}>
          <option value="solid">단색</option>
          <option value="gradient">선형 그라디언트</option>
          <option value="none">없음</option>
        </select>
        {mode === 'solid' && <ColorField label="채우기 색상" color={plain.fill!} disabled={disabled}
          onChange={(fill) => onChange({ ...plain, fill })} />}
        {gradient && <>
          <div className={styles.gradientPreview} aria-hidden="true"
            style={{ backgroundImage: `linear-gradient(${gradient.angle}deg, ${gradient.startColor}, ${gradient.endColor})` }} />
          <ColorField label="시작 색상" color={gradient.startColor} disabled={disabled}
            onChange={(startColor) => onChange({ ...plain, fill: startColor, gradient: { ...gradient, startColor } })} />
          <ColorField label="끝 색상" color={gradient.endColor} disabled={disabled}
            onChange={(endColor) => onChange({ ...plain, gradient: { ...gradient, endColor } })} />
          <div className={styles.position}>
            <PositionField label="그라디언트 각도" unit="도" min={0} max={360} value={gradient.angle}
              disabled={disabled} onChange={(angle) => onChange({ ...plain, gradient: { ...gradient, angle } })} />
          </div>
        </>}
      </div>
      <h3>테두리</h3>
      <div className={styles.paint}>
        <ColorField label="테두리 색상" color={plain.stroke ?? '#000000'} disabled={disabled || plain.stroke === null}
          onChange={(stroke) => onChange({ ...element.style, stroke })} />
        <label className={styles.noStroke}><input type="checkbox" disabled={disabled} checked={plain.stroke === null}
          onChange={(event) => onChange({ ...element.style, stroke: event.target.checked ? null : '#000000' })} />테두리 없음</label>
        <div className={styles.position}>
          <PositionField label="테두리 두께" min={0} value={plain.strokeWidth} disabled={disabled || plain.stroke === null}
            onChange={(strokeWidth) => onChange({ ...element.style, strokeWidth })} />
        </div>
      </div>
    </>
  )
}
