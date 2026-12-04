import { useState } from 'react'

export function PositionField({
  min,
  max,
  unit = 'px',
  label,
  value,
  disabled,
  onChange,
}: {
  label: string
  value: number
  min?: number
  max?: number
  unit?: string
  disabled: boolean
  onChange: (value: number) => void
}) {
  // 입력하는 동안에는 지우는 중인 빈 값도 그대로 보여 준다
  const [draft, setDraft] = useState<string>()

  return (
    <label>
      {label}
      <input
        type="number"
        step={1}
        min={min}
        max={max}
        value={draft ?? value}
        disabled={disabled}
        onChange={(event) => {
          const text = event.target.value
          setDraft(text)
          const next = Number(text)
          if (text.trim() !== '' && Number.isFinite(next) && (min === undefined || next >= min) && (max === undefined || next <= max) && next !== value) onChange(next)
        }}
        onBlur={() => setDraft(undefined)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
      {unit}
    </label>
  )
}
