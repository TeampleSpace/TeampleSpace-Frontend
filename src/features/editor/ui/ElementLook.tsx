import type { ChartElement, TableElement, ElementPatch, ImageElement, ShapeElement, TextElement } from '../../../entities/presentation/schema.ts'
import { PositionField } from './PositionField.tsx'
import { ColorField } from './ShapeAppearance.tsx'
import styles from './SlideEditor.module.css'

type Style = TextElement['style'] | ShapeElement['style'] | ImageElement['style'] | ChartElement['style'] | TableElement['style']

// 처음 켰을 때의 그림자. 오른쪽 아래로 옅게 떨어진다
const firstShadow = { color: '#000000', blur: 8, offsetX: 4, offsetY: 4, opacity: 0.35 }
// 계약의 불투명도를 화면에서는 투명도 백분율로 보인다
const clear = (opacity = 1) => Math.round((1 - opacity) * 100)

// 요소 정보의 투명도, 그림자, 잠금. 잠근 요소는 잠금만 풀 수 있다
// 고르는 값은 바로 한 단계로 끝내고 입력하는 값은 다른 숫자 칸처럼 이어서 고친다
export function ElementLook({ element, locked, halted, onEdit, onDone }: {
  element: TextElement | ShapeElement | ImageElement | ChartElement | TableElement
  // 잠갔거나 연결이 끊겼거나 충돌한 요소
  locked: boolean
  // 연결이 끊겼거나 충돌한 요소. 잠금을 바꿀 수 없다
  halted: boolean
  onEdit: (patch: ElementPatch) => void
  onDone: () => void
}) {
  const style: Style = element.style
  const set = (next: Partial<Style>) => onEdit({ style: { ...style, ...next } })
  const pick = (next: Partial<Style>) => {
    set(next)
    onDone()
  }
  const { shadow } = style
  return <>
    <h3>투명도</h3>
    <div className={styles.position}>
      <PositionField key={`${element.id}-opacity`} label="투명도" unit="%" value={clear(style.opacity)} min={0} max={100} disabled={locked}
        onChange={(value) => set({ opacity: 1 - value / 100 })} />
    </div>
    <h3>그림자</h3>
    <div className={styles.position}>
      <label>
        <input type="checkbox" checked={Boolean(shadow)} disabled={locked}
          onChange={(event) => pick({ shadow: event.target.checked ? firstShadow : undefined })} />
        그림자
      </label>
    </div>
    {shadow && <>
      <ColorField label="그림자 색" text="색" color={shadow.color} disabled={locked} onChange={(color) => set({ shadow: { ...shadow, color } })} />
      <div className={styles.position}>
        <PositionField key={`${element.id}-blur`} label="흐림" value={shadow.blur} min={0} max={100} disabled={locked}
          onChange={(blur) => set({ shadow: { ...shadow, blur } })} />
        <PositionField key={`${element.id}-offsetX`} label="가로" value={shadow.offsetX} min={-100} max={100} disabled={locked}
          onChange={(offsetX) => set({ shadow: { ...shadow, offsetX } })} />
        <PositionField key={`${element.id}-offsetY`} label="세로" value={shadow.offsetY} min={-100} max={100} disabled={locked}
          onChange={(offsetY) => set({ shadow: { ...shadow, offsetY } })} />
        <PositionField key={`${element.id}-shadowOpacity`} label="그림자 투명도" unit="%" value={clear(shadow.opacity)} min={0} max={100} disabled={locked}
          onChange={(value) => set({ shadow: { ...shadow, opacity: 1 - value / 100 } })} />
      </div>
    </>}
    <h3>잠금</h3>
    <div className={styles.position}>
      <label>
        <input type="checkbox" checked={Boolean(style.locked)} disabled={halted} onChange={(event) => pick({ locked: event.target.checked })} />
        잠그기
      </label>
    </div>
  </>
}
