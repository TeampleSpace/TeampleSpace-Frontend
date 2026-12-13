import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react'
import type { ImageElement } from '../../../entities/presentation/schema.ts'
import { deltaToDoc } from '../coords.ts'
import { fullArea, moveFrame, resizeFrame } from '../crop.ts'
import type { Rect } from '../crop.ts'
import { handles } from '../resize.ts'
import type { Handle } from '../resize.ts'
import styles from './SlideStage.module.css'

type Active = { pointerId: number; start: { x: number; y: number }; base: Rect; handle?: Handle }

// 크기 손잡이는 네 모서리만 둔다
const corners = handles.filter((handle) => handle.x !== 0 && handle.y !== 0)
const arrowKeys: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

// 이미지 자르기 틀. 원본 전체를 흐리게 보여 주고 보일 영역을 끌거나 손잡이로 바꾼다
// 틀 좌표는 요소 방향의 좌표라 돌린 이미지에서도 그림과 맞게 놓인다. 적용과 취소는 호출한 쪽이 맡는다
export function CropFrame({ element, frame, scale, onFrame, onApply, onCancel }: {
  element: ImageElement
  frame: Rect
  scale: number
  onFrame: (frame: Rect) => void
  onApply: () => void
  onCancel: () => void
}) {
  const { x, y, width, height, rotation } = element.geometry
  const full = fullArea(element.geometry, element.content.crop)
  const [active, setActive] = useState<Active>()
  const body = useRef<HTMLDivElement>(null)
  // 들어오면 키보드로 바로 고칠 수 있게 틀로 초점을 옮긴다
  useEffect(() => body.current?.focus(), [])

  const radians = (rotation * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  // 뒤집은 이미지는 그림을 상자 안에서 거울로 그리니 틀도 같은 거울 안에 둔다. 화면의 방향은 거울 방향으로 되돌려 쓴다
  const sx = element.style.flipX ? -1 : 1
  const sy = element.style.flipY ? -1 : 1
  // 끈 거리를 요소 방향의 거리로 돌린다
  const local = (dx: number, dy: number) => ({ x: (dx * cos + dy * sin) * sx, y: (-dx * sin + dy * cos) * sy })

  function compute(event: PointerEvent, drag: Active) {
    const delta = deltaToDoc(event.clientX - drag.start.x, event.clientY - drag.start.y, scale)
    const move = local(delta.x, delta.y)
    return drag.handle ? resizeFrame(drag.base, full, drag.handle, move.x, move.y) : moveFrame(drag.base, full, move.x, move.y)
  }

  const pointer = (handle?: Handle) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (!event.isPrimary || event.button !== 0) return
      // 요소 끌기와 선택 상자가 시작되지 않게 한다
      event.stopPropagation()
      event.currentTarget.setPointerCapture(event.pointerId)
      setActive({ pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY }, base: frame, handle })
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (active?.pointerId !== event.pointerId) return
      event.stopPropagation()
      onFrame(compute(event, active))
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      if (active?.pointerId !== event.pointerId) return
      event.stopPropagation()
      onFrame(compute(event, active))
      setActive(undefined)
    },
    onPointerCancel: () => setActive(undefined),
  })

  // 방향키는 1씩, Shift를 누르면 10씩 옮기거나 바꾼다. Enter는 적용, Esc는 취소다
  function key(event: KeyboardEvent, handle?: Handle) {
    if (event.key === 'Escape' || event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      return event.key === 'Enter' ? onApply() : onCancel()
    }
    const arrow = arrowKeys[event.key]
    if (!arrow) return
    event.preventDefault()
    event.stopPropagation()
    const step = event.shiftKey ? 10 : 1
    const [dx, dy] = [arrow[0] * step * sx, arrow[1] * step * sy]
    onFrame(handle ? resizeFrame(frame, full, handle, dx, dy) : moveFrame(frame, full, dx, dy))
  }

  const image = (left: number, top: number, extra?: CSSProperties) => (
    <img src={element.content.url} alt="" draggable={false}
      style={{ position: 'absolute', display: 'block', maxWidth: 'none', userSelect: 'none', left, top, width: full.width, height: full.height, ...extra }} />
  )
  // 화면에서 보이는 자리를 이름으로 읽어 준다
  const labelOf = (handle: Handle) => handles.find((other) => other.x === handle.x * sx && other.y === handle.y * sy)?.label ?? ''
  const handleStyle = (handle: Handle): CSSProperties => ({
    left: `${(handle.x + 1) * 50}%`, top: `${(handle.y + 1) * 50}%`,
    transform: `translate(-50%, -50%) scale(${1 / scale})`, '--hx': handle.x, '--hy': handle.y,
  } as CSSProperties)

  return (
    <div className={styles.transform} data-transform="crop"
      style={{ left: x, top: y, width, height, transform: [rotation ? `rotate(${rotation}deg)` : '', sx < 0 || sy < 0 ? `scale(${sx}, ${sy})` : ''].filter(Boolean).join(' ') || undefined, '--stage-scale': scale } as CSSProperties}>
      {/* 원본 전체. 틀 밖은 흐리게 두고 이 위의 누름은 요소 끌기로 번지지 않게 막는다 */}
      <div className={styles.cropFull} aria-hidden="true" style={{ left: full.x, top: full.y, width: full.width, height: full.height }}
        onPointerDown={(event) => event.stopPropagation()}>
        {image(0, 0, { opacity: 0.35 })}
      </div>
      <div ref={body} role="group" tabIndex={0} className={styles.cropWindow} data-crop-frame
        aria-label="자르기 영역. 방향키로 옮기고 Enter로 적용, Esc로 취소해요"
        style={{ left: frame.x, top: frame.y, width: frame.width, height: frame.height, '--stage-scale': scale } as CSSProperties}
        onKeyDown={(event) => key(event)} {...pointer()}>
        <div className={styles.cropClip}>{image(full.x - frame.x, full.y - frame.y)}</div>
        {corners.map((handle) => (
          <button key={handle.name} type="button" className={styles.resizeHandle} data-handle={handle.name}
            aria-label={`${labelOf(handle)} 자르기 조절`} title="끌어서 보일 영역을 바꿔요"
            style={handleStyle(handle)} onKeyDown={(event) => key(event, handle)} {...pointer(handle)} />
        ))}
      </div>
    </div>
  )
}
