import type { Background } from '../../../entities/presentation/schema.ts'
import { Button } from '../../../shared/ui/Button.tsx'
import { PositionField } from './PositionField.tsx'
import { ColorField } from './ShapeAppearance.tsx'
import styles from './SlideEditor.module.css'

type Kind = Background['type'] | 'none'
type Fit = NonNullable<Extract<Background, { type: 'image' }>['fit']>

// 요소를 고르지 않았을 때 보이는 슬라이드 배경. 고르는 값은 바로 한 단계로 끝내고 입력하는 값은 칸을 떠날 때 끝낸다
export function BackgroundPanel({ background, failed, disabled, onChange, onDone, onPickImage, onRetry }: {
  background?: Background
  failed: boolean
  disabled: boolean
  onChange: (background: Background | undefined) => void
  onDone: () => void
  onPickImage: () => void
  onRetry: () => void
}) {
  const kind: Kind = background?.type ?? 'none'
  const pick = (next: Background | undefined) => {
    onChange(next)
    onDone()
  }
  function setKind(next: Kind) {
    if (next === 'image') return onPickImage()
    if (next === 'none') return pick(undefined)
    const color = background?.type === 'color' ? background.color : background?.type === 'gradient' ? background.startColor : '#FFFFFF'
    if (next === 'color') pick({ type: 'color', color })
    else pick({ type: 'gradient', startColor: color, endColor: color.toUpperCase() === '#42618B' ? '#FFFFFF' : '#42618B', angle: 90 })
  }
  return (
    <section aria-labelledby="slide-background-title" className={styles.backgroundPanel} onBlur={onDone}>
      <h3 id="slide-background-title">슬라이드 배경</h3>
      {failed && (
        <div role="alert" className={styles.notice}>
          <p>배경을 저장하지 못했어요. 고른 배경은 남아 있어요</p>
          <Button variant="secondary" onClick={onRetry}>다시 시도</Button>
        </div>
      )}
      <select aria-label="배경 종류" value={kind} disabled={disabled} onChange={(event) => setKind(event.target.value as Kind)}>
        <option value="none">없음</option>
        <option value="color">단색</option>
        <option value="gradient">선형 그라디언트</option>
        <option value="image">이미지</option>
      </select>
      {background?.type === 'color' && <ColorField label="배경 색상" text="색상" color={background.color} disabled={disabled}
        onChange={(color) => onChange({ ...background, color })} />}
      {background?.type === 'gradient' && <>
        <ColorField label="배경 시작 색상" text="시작" color={background.startColor} disabled={disabled}
          onChange={(startColor) => onChange({ ...background, startColor })} />
        <ColorField label="배경 끝 색상" text="끝" color={background.endColor} disabled={disabled}
          onChange={(endColor) => onChange({ ...background, endColor })} />
        <PositionField label="배경 그라디언트 각도" unit="도" min={0} max={360} value={background.angle} disabled={disabled}
          onChange={(angle) => onChange({ ...background, angle })} />
      </>}
      {background?.type === 'image' && <div className={styles.backgroundImage}>
        <select aria-label="배경 이미지 맞춤" value={background.fit ?? 'cover'} disabled={disabled}
          onChange={(event) => pick({ ...background, fit: event.target.value as Fit })}>
          <option value="cover">슬라이드 채우기</option>
          <option value="contain">이미지 전체 보기</option>
        </select>
        <Button variant="secondary" disabled={disabled} onClick={onPickImage}>이미지 바꾸기</Button>
      </div>}
    </section>
  )
}
