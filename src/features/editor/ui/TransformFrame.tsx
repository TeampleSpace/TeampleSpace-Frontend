import { useState } from 'react'
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react'
import type { Element, Geometry } from '../../../entities/presentation/schema.ts'
import { deltaToDoc } from '../coords.ts'
import { handles, normalAngle, resizeGroup, resizeOne, rotated } from '../resize.ts'
import type { Handle } from '../resize.ts'
import { bounds, union } from '../selection.ts'
import styles from './SlideStage.module.css'

type Next = Record<string, Geometry>
// base는 끌기 시작할 때의 좌표다. 미리 보기로 바뀐 좌표로 다시 계산하지 않는다
type Active = { pointerId: number; start: { x: number; y: number }; base: Geometry[] } & ({ handle: Handle } | { center: { x: number; y: number } })

// 요소가 돈 각도까지 더한 손잡이 방향에 맞는 화살표 모양
const cursors = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize']
function cursorOf(handle: Handle, rotation: number) {
  const angle = (Math.atan2(handle.y, handle.x) * 180) / Math.PI + rotation
  return cursors[Math.round((((angle % 180) + 180) % 180) / 45) % 4]
}

const arrowKeys: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

// 고른 요소의 크기 손잡이와 회전 손잡이. 하나면 요소 방향을 따라 돌고 여럿이면 모두를 감싸는 상자에 붙는다
// 끄는 동안은 onPreview로 미리 보여 주고 놓으면 onApply로 한 번에 바꾼다. 저장은 호출한 쪽이 맡는다
export function TransformFrame({ elements, canvas, scale, origin, onPreview, onApply, onExit }: {
  elements: Element[]
  canvas: { width: number; height: number }
  scale: number
  // 캔버스의 화면 위치. 회전 가운데를 화면 좌표로 구할 때 쓴다
  origin: () => { left: number; top: number } | undefined
  onPreview: (next?: Next) => void
  // commit이면 한 번의 조작이 끝났다. 키보드 조절은 방향키 이동처럼 이어서 쌓는다
  // 끌기는 시작 때 좌표 base를 함께 보내 바꾼 만큼만 최신 좌표에 더하게 한다
  onApply: (next: Next, commit: boolean, base?: Next) => void
  onExit: () => void
}) {
  const [active, setActive] = useState<Active>()
  const single = elements.length === 1 ? elements[0] : undefined
  const geometries = elements.map((element) => element.geometry)
  // 이미지는 기본으로 비율을 지킨다. Shift를 누르면 반대로 한다
  const image = elements.some((element) => element.type === 'image')
  const box = single ? single.geometry : { ...union(geometries.map(bounds)), rotation: 0 }
  const rotation = single?.geometry.rotation ?? 0
  const outset = 3 / scale
  // 캔버스 밖은 잘려 보이지 않으니 위에 자리가 없으면 회전 손잡이를 아래나 요소 안쪽에 둔다
  // 돌린 뒤 화면에서 손잡이가 놓일 자리로 판단한다
  const gap = 24 / scale
  const fits = (offset: number) => {
    const radians = (rotation * Math.PI) / 180
    const x = box.x + box.width / 2 - offset * Math.sin(radians)
    const y = box.y + box.height / 2 + offset * Math.cos(radians)
    const margin = 5 / scale
    return x >= margin && x <= canvas.width - margin && y >= margin && y <= canvas.height - margin
  }
  const reach = box.height / 2 + outset + gap
  const side = fits(-reach) ? 'above' : fits(reach) ? 'below' : 'inside'
  const line: CSSProperties = side === 'above' ? { bottom: '100%', height: gap } : side === 'below' ? { top: '100%', height: gap } : { top: 0, height: gap }
  const knob = side === 'above' ? `${-gap}px` : side === 'below' ? `calc(100% + ${gap}px)` : `${gap}px`

  function mapped(list: Geometry[]): Next {
    return Object.fromEntries(elements.map((element, index) => [element.id, list[index]]))
  }

  function resize(handle: Handle, delta: { x: number; y: number }, keepRatio: boolean, base = geometries) {
    return mapped(base.length === 1 ? [resizeOne(base[0], handle, delta, keepRatio)] : resizeGroup(base, handle, delta, keepRatio))
  }

  function compute(event: PointerEvent<HTMLButtonElement>, drag: Active): Next {
    if ('handle' in drag) {
      const delta = deltaToDoc(event.clientX - drag.start.x, event.clientY - drag.start.y, scale)
      return resize(drag.handle, delta, image !== event.shiftKey, drag.base)
    }
    const [base] = drag.base
    return mapped([{ ...base, rotation: rotated(base.rotation, drag.center, drag.start, { x: event.clientX, y: event.clientY }, event.shiftKey) }])
  }

  function stop() {
    setActive(undefined)
    onPreview(undefined)
  }

  const pointer = (start: (event: PointerEvent<HTMLButtonElement>) => Active | undefined) => ({
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
      if (!event.isPrimary || event.button !== 0) return
      // 요소 끌기와 선택 상자가 시작되지 않게 한다
      event.stopPropagation()
      const drag = start(event)
      if (!drag) return
      event.currentTarget.setPointerCapture(event.pointerId)
      setActive(drag)
    },
    onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
      if (active?.pointerId !== event.pointerId) return
      onPreview(compute(event, active))
    },
    onPointerUp: (event: PointerEvent<HTMLButtonElement>) => {
      if (active?.pointerId !== event.pointerId) return
      const next = compute(event, active)
      stop()
      onApply(next, true, mapped(active.base))
    },
    onPointerCancel: stop,
    onLostPointerCapture: () => { if (active) stop() },
  })

  // 방향키는 요소 방향으로 1씩, Shift를 누르면 10씩 바꾼다
  function resizeKey(event: KeyboardEvent<HTMLButtonElement>, handle: Handle) {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      return active ? stop() : onExit()
    }
    const arrow = arrowKeys[event.key]
    if (!arrow) return
    event.preventDefault()
    event.stopPropagation()
    const step = event.shiftKey ? 10 : 1
    const radians = (rotation * Math.PI) / 180
    const [lx, ly] = [arrow[0] * step, arrow[1] * step]
    const delta = { x: lx * Math.cos(radians) - ly * Math.sin(radians), y: lx * Math.sin(radians) + ly * Math.cos(radians) }
    onApply(resize(handle, delta, image), false)
  }

  function rotateKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (!single) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      return active ? stop() : onExit()
    }
    const step = event.shiftKey ? 15 : 1
    const values: Record<string, number> = { ArrowRight: rotation + step, ArrowUp: rotation + step, ArrowLeft: rotation - step, ArrowDown: rotation - step, Home: 0 }
    if (!(event.key in values)) return
    event.preventDefault()
    event.stopPropagation()
    onApply(mapped([{ ...single.geometry, rotation: normalAngle(values[event.key]) }]), false)
  }

  // 화면에서 작게 보이는 변의 가운데 손잡이는 모서리 손잡이를 덮으니 빼고 모서리로 조절한다
  // 끄는 중인 손잡이는 놓을 때까지 남겨 둬야 놓기를 받아 저장한다
  // 선은 상자 높이를 그리지 않으니 길이를 바꾸는 양 끝 손잡이만 둔다
  const lineShape = single?.type === 'shape' && single.content.shape === 'line'
  const visible = (handle: Handle) => lineShape ? handle.y === 0 : (active && 'handle' in active && active.handle.x === handle.x && active.handle.y === handle.y)
    || ((handle.x !== 0 || box.width * scale >= 16) && (handle.y !== 0 || box.height * scale >= 16))

  const handleStyle = (left: string, top: string, cursor?: string, handle?: Handle): CSSProperties =>
    ({ left, top, cursor, transform: `translate(-50%, -50%) scale(${1 / scale})`, '--hx': handle?.x ?? 0, '--hy': handle?.y ?? 0 } as CSSProperties)

  return (
    <div className={styles.transform} data-transform={single ? 'one' : 'group'}
      style={{ left: box.x - outset, top: box.y - outset, width: box.width + outset * 2, height: box.height + outset * 2,
        transform: rotation ? `rotate(${rotation}deg)` : undefined, '--stage-scale': scale } as CSSProperties}>
      {single && <>
        <span className={styles.rotateLine} style={line} aria-hidden="true" />
        <button type="button" className={styles.rotateHandle} role="slider" aria-label="회전" title="끌어서 회전, Shift를 누르면 15도씩"
          aria-valuemin={0} aria-valuemax={359} aria-valuenow={normalAngle(rotation)} aria-valuetext={`${normalAngle(rotation)}도`}
          data-angle={active && !('handle' in active) ? `${normalAngle(rotation)}도` : undefined}
          style={handleStyle('50%', knob, 'grab')}
          onKeyDown={rotateKey}
          {...pointer((event) => {
            const at = origin()
            if (!at) return undefined
            const { x, y, width, height } = single.geometry
            return { pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY }, base: geometries,
              center: { x: at.left + (x + width / 2) * scale, y: at.top + (y + height / 2) * scale } }
          })} />
      </>}
      {handles.filter(visible).map((handle) => (
        <button key={handle.name} type="button" className={styles.resizeHandle} data-handle={handle.name}
          aria-label={`${handle.label} 크기 조절`} title={image ? '끌어서 크기 조절, Shift를 누르면 비율을 풀어요' : '끌어서 크기 조절, Shift를 누르면 비율 유지'}
          style={handleStyle(`${(handle.x + 1) * 50}%`, `${(handle.y + 1) * 50}%`, cursorOf(handle, rotation), handle)}
          onKeyDown={(event) => resizeKey(event, handle)}
          {...pointer((event) => ({ pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY }, base: geometries, handle }))} />
      ))}
    </div>
  )
}
