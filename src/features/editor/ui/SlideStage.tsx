import { Fragment, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react'
import type {
  Element,
  ElementPatch,
  Geometry,
  Presentation,
  ShapeElement,
  Slide,
  TextElement,
} from '../../../entities/presentation/schema.ts'
import { clientToDoc, deltaToDoc, zoomShortcut } from '../coords.ts'
import { describeElement } from '../describe.ts'
import { boxFrom, coversCanvas, isPinned, toggleGroup, touching, union, withGroups } from '../selection.ts'
import { snap } from '../snap.ts'
import type { Guide } from '../snap.ts'
import { withText } from '../../../entities/presentation/schema.ts'
import { textBlocks, textStyle } from '../../../entities/presentation/textStyle.ts'
import { SlideRenderer, TextBody } from '../../../entities/presentation/SlideRenderer.tsx'
import rendererStyles from '../../../entities/presentation/SlideRenderer.module.css'
import { fittedHeight } from '../textFit.ts'
import { colorOf } from '../../presence/viewers.ts'
import { rebased } from '../resize.ts'
import { CropFrame } from './CropFrame.tsx'
import type { Rect } from '../crop.ts'
import { TransformFrame } from './TransformFrame.tsx'
import styles from './SlideStage.module.css'

// moved는 맞춤 전 포인터가 움직인 거리로, 클릭과 끌기를 가른다
// 같은 슬라이드를 보는 다른 팀원의 커서. 좌표는 문서 좌표다
export type StageCursor = { userId: string; name: string; x: number; y: number }

// ids는 함께 옮기는 요소다. 여러 요소를 고른 채 하나를 눌렀다 떼기만 하면 collapse 요소 하나만 고른다
// blocked는 충돌하거나 연결이 끊겨 옮길 수 없는 묶음이다. 끌기 시작하면 멈추고 알린다
type Drag = { ids: string[]; startX: number; startY: number; dx: number; dy: number; moved: number; guides: Guide[]; collapse?: string; blocked?: boolean }

// 빈 곳이나 배경에서 끌어 만드는 선택 상자. 좌표는 문서 좌표고 base는 Shift로 더할 때 원래 고른 요소다
// press는 누른 배경 요소로, 끌지 않고 떼면 그 요소를 고른다
type Marquee = { start: { x: number; y: number }; end: { x: number; y: number }; base: string[]; press?: string }

type RadiusDrag = {
  id: string; version: number; pointerId: number; x: number; y: number; initial: number; value: number
}

// 이 거리 안으로 가까워지면 기준선에 붙인다. 화면 픽셀 단위다
const snapDistance = 6

// 한글 조합 입력을 받는 글상자. 조합 중인지 함께 알린다
function TextEditor({
  element,
  readOnly,
  onInput,
  onDone,
}: {
  element: TextElement
  readOnly: boolean
  onInput: (value: string, composing: boolean) => void
  // Esc로 끝냈으면 키보드로 이어서 조작할 수 있게 요소로 포커스를 돌려준다
  onDone: (escaped: boolean) => void
}) {
  const composing = useRef(false)
  const escaped = useRef(false)
  const { x, y, width, height } = element.geometry
  const { list = 'none', verticalAlign = 'top' } = element.style
  // 세로 정렬은 구간 서식을 뺀 글 높이만큼 위를 띄운다. 입력창은 구간 서식을 그릴 수 없다
  const need = verticalAlign === 'top' ? undefined : fittedHeight({ ...element, content: { text: element.content.text } })
  const pad = need === undefined ? 0 : Math.max(0, height - need) * (verticalAlign === 'middle' ? 0.5 : 1)
  const indent = list === 'none' ? undefined : textBlocks(element)[0].indent

  return <>
    {/* 목록 표식은 입력창 밑에 같은 줄 배치로 깐다 */}
    {list !== 'none' && (
      <div className={rendererStyles.text} aria-hidden="true"
        style={{ left: x, top: y + pad, width, ...textStyle(element), textDecorationLine: undefined, pointerEvents: 'none' }}>
        <TextBody element={element} plain />
      </div>
    )}
    <textarea
      className={styles.textEditor}
      style={{ left: x, top: y, width, height, ...textStyle(element), paddingTop: pad, paddingLeft: indent && `${indent}em` }}
      aria-label="텍스트 편집"
      autoFocus
      readOnly={readOnly}
      // 서버와 같은 상한이다
      maxLength={2000}
      // 화면용 문서의 글을 그대로 보여 준다. 내 입력이 없을 때 온 다른 사람의 수정도 바로 보인다
      value={element.content.text}
      onChange={(event) => onInput(event.target.value, composing.current)}
      onCompositionStart={() => {
        composing.current = true
      }}
      onCompositionEnd={(event) => {
        // 조합이 끝난 글자부터 저장 대기 시간을 센다
        composing.current = false
        onInput(event.currentTarget.value, false)
      }}
      onBlur={() => onDone(escaped.current)}
      onKeyDown={(event) => {
        // 입력 중의 키는 요소 조작으로 넘기지 않는다. 저장과 배율 단축키만 편집 화면이 받게 둔다
        const save = (event.ctrlKey || event.metaKey) && !event.altKey && (event.code || `Key${event.key.toUpperCase()}`) === 'KeyS'
        if (!save && !zoomShortcut(event)) event.stopPropagation()
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          escaped.current = true
          event.currentTarget.blur()
        }
      }}
      onPointerDown={(event) => event.stopPropagation()}
    />
  </>
}

type Props = {
  canvas: Presentation['canvas']
  slide: Slide
  // 화면 배율. 문서 좌표는 바꾸지 않는다
  scale: number
  selectedIds?: string[]
  editingId?: string
  // 연결이 끊겼거나 충돌을 해결하기 전이라 편집을 받지 않는 요소
  locked: (elementId: string) => boolean
  // 저장에 실패해 다시 시도를 기다리는 요소
  failed?: (elementId: string) => boolean
  onSelect: (elementIds: string[]) => void
  onEditingChange: (elementId: string | undefined) => void
  onChange: (elementId: string, patch: ElementPatch, input?: { composing?: boolean }) => void
  // 끌기와 방향키로 옮긴 요소들. 여러 요소를 한 번에 바꾼다
  onChangeMany: (changes: { id: string; patch: ElementPatch }[]) => void
  // 끌어 놓기나 글 수정처럼 한 번의 조작이 끝났다
  onCommit: (elementId: string) => void
  // 고른 요소 중 잠긴 것이 있어 묶음을 옮기지 못했다
  onBlocked?: () => void
  cursors?: StageCursor[]
  // 내 포인터의 문서 좌표. 캔버스를 벗어나면 null이다
  onPointer?: (point: { x: number; y: number } | null) => void
  // 이미지를 자르는 중이면 그 이미지와 지금 보일 영역. 적용과 취소는 부른 쪽이 맡는다
  crop?: { id: string; frame: Rect }
  onCropFrame?: (frame: Rect) => void
  onCropApply?: () => void
  onCropCancel?: () => void
}

const arrows: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

// 슬라이드 위에서 요소를 고르고 옮기고 글을 고치는 영역. 저장은 호출한 쪽이 맡는다
export function SlideStage({
  canvas,
  slide,
  scale,
  selectedIds = [],
  editingId,
  locked,
  failed = () => false,
  onSelect,
  onEditingChange,
  onChange,
  onChangeMany,
  onCommit,
  onBlocked,
  cursors = [],
  onPointer,
  crop,
  onCropFrame = () => {},
  onCropApply = () => {},
  onCropCancel = () => {},
}: Props) {
  const [drag, setDrag] = useState<Drag>()
  const [marquee, setMarquee] = useState<Marquee>()
  const [radiusDrag, setRadiusDrag] = useState<RadiusDrag>()
  // 손잡이로 크기나 각도를 바꾸는 동안 미리 보여 줄 좌표
  const [preview, setPreview] = useState<Record<string, Geometry>>()
  const stage = useRef<HTMLDivElement>(null)
  // 눌러서 고른 요소. 이어서 오는 포커스로 선택을 다시 바꾸지 않는다
  const pressed = useRef<string>(undefined)
  // 포커스로 바꾸기 전의 선택. 이어서 Shift와 Enter를 누르면 이 선택에 더한다
  const beforeFocus = useRef<{ id: string; ids: string[] }>(undefined)
  // 위에 그려진 요소가 먼저 잡히도록 그리는 순서와 같게 둔다
  const elements = slide.elements
    .filter((element) => !element.deletedAt)
    .sort((a, b) => a.geometry.z - b.geometry.z)
  const byId = (id: string) => elements.find((element) => element.id === id)
  const chosen = selectedIds.filter((id) => byId(id))
  const isChosen = (id: string) => chosen.includes(id)
  const toggled = (id: string) => toggleGroup(chosen, id, slide.elements)

  const selected = chosen.length === 1 ? byId(chosen[0]) : undefined
  const box = selected?.type === 'shape' && selected.content.shape === 'rect' && !locked(selected.id) ? selected : undefined
  const activeRadius = box && radiusDrag?.id === box.id && radiusDrag.version === box.version ? radiusDrag : undefined

  // 끄는 동안에는 화면에서만 미리 옮겨 보여 준다
  const moved = (element: Element): Element =>
    preview?.[element.id] ? ({ ...element, geometry: preview[element.id] } as Element)
    : drag && drag.ids.includes(element.id)
      ? ({
          ...element,
          geometry: {
            ...element.geometry,
            x: element.geometry.x + drag.dx,
            y: element.geometry.y + drag.dy,
          },
        } as Element)
      : element
  const shown = activeRadius ? { ...slide, elements: slide.elements.map((element) =>
    element.id === activeRadius.id && element.type === 'shape'
      ? { ...element, style: { ...element.style, cornerRadius: activeRadius.value } } : element) }
    : drag || preview ? { ...slide, elements: slide.elements.map(moved) } : slide

  function finishRadius(element: ShapeElement, value: number) {
    if (value === (element.style.cornerRadius ?? 0) || locked(element.id)) return
    onChange(element.id, { style: { ...element.style, cornerRadius: value } })
    onCommit(element.id)
  }


  function onPointerDown(event: PointerEvent<HTMLDivElement>, id: string) {
    pressed.current = id
    // 우클릭은 메뉴를 열 요소만 고르고 끌지 않는다. 이미 고른 여러 요소는 그대로 둔다
    if (event.button === 2) {
      event.stopPropagation()
      if (!isChosen(id)) onSelect([id])
      return
    }
    // 슬라이드 전체를 덮는 배경과 잠근 요소는 끌면 선택 상자를 그리게 무대로 넘긴다
    const element = byId(id)
    if (isPinned(element)) return
    if (element && coversCanvas(element, canvas) && !(isChosen(id) && chosen.length > 1)) return
    event.stopPropagation()
    // Shift를 누르고 누르면 선택에 더하거나 뺀다
    if (event.shiftKey) return onSelect(toggled(id))
    // 여러 요소를 고른 채 그중 하나를 누르면 고른 요소를 함께 옮긴다
    // 묶음에 든 요소를 누르면 묶음을 함께 옮긴다
    const many = isChosen(id) && chosen.length > 1
    const ids = many ? chosen : withGroups([id], slide.elements)
    if (!many) onSelect(ids)
    const blocked = ids.some(locked)
    if (blocked && ids.length === 1) return
    event.currentTarget.setPointerCapture(event.pointerId)
    setDrag({ ids, startX: event.clientX, startY: event.clientY, dx: 0, dy: 0, moved: 0, guides: [], collapse: ids.length > 1 ? id : undefined, blocked })
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!drag) return
    // 화면에서 움직인 거리를 현재 배율로 나눠 문서 좌표로 바꾼다
    const delta = deltaToDoc(event.clientX - drag.startX, event.clientY - drag.startY, scale)
    const group = drag.ids.flatMap((id) => byId(id)?.geometry ?? [])
    const moved = Math.abs(delta.x) + Math.abs(delta.y)
    if (drag.blocked) {
      if (moved >= 2) {
        setDrag(undefined)
        onBlocked?.()
      }
      return
    }
    // Alt를 누르고 끌면 맞추지 않고 그대로 옮긴다
    if (group.length === 0 || event.altKey) {
      setDrag({ ...drag, dx: delta.x, dy: delta.y, moved, guides: [] })
      return
    }
    // 여러 요소는 모두를 감싸는 상자로 맞춘다
    const area = union(group)
    const others = elements.filter((element) => !drag.ids.includes(element.id)).map((element) => element.geometry)
    const fit = snap({ ...area, x: area.x + delta.x, y: area.y + delta.y }, others, canvas, snapDistance / scale)
    setDrag({ ...drag, dx: delta.x + fit.dx, dy: delta.y + fit.dy, moved, guides: fit.guides })
  }

  function onPointerUp() {
    pressed.current = undefined
    if (!drag) return
    setDrag(undefined)
    // 거의 움직이지 않았으면 클릭으로 본다. 맞춤으로 줄어든 이동은 그대로 저장한다
    if (drag.moved < 2) {
      if (drag.collapse) onSelect([drag.collapse])
      return
    }
    if (drag.blocked) return
    // 맞춘 축은 계산한 좌표를 그대로 두고 나머지 축만 정수로 맞춘다. 홀수 크기 요소도 가운데에 놓인다
    const cents = (value: number) => Math.round(value * 100) / 100
    const place = (value: number, axis: Guide['axis']) =>
      drag.guides.some((guide) => guide.axis === axis) ? cents(value) : Math.round(value)
    const group = drag.ids.flatMap((id) => byId(id)?.geometry ?? [])
    if (group.length === 0) return
    // 묶음을 감싼 상자로 이동량을 한 번만 맞추고 모든 요소에 같게 더해 요소 사이 간격을 지킨다
    const area = union(group)
    const dx = cents(place(area.x + drag.dx, 'x') - area.x)
    const dy = cents(place(area.y + drag.dy, 'y') - area.y)
    const changes = drag.ids.flatMap((id) => {
      const geometry = byId(id)?.geometry
      if (!geometry) return []
      const x = cents(geometry.x + dx)
      const y = cents(geometry.y + dy)
      // 좌표 항목은 통째로 보낸다
      return x === geometry.x && y === geometry.y ? [] : [{ id, patch: { geometry: { ...geometry, x, y } } }]
    })
    // 놓는 순간 한 번의 명령으로 저장한다
    save(changes, true)
  }

  // 끄는 동안 팀원이 잠갔을 수 있어 보내기 직전에 다시 보고 잠긴 요소는 빼고 알린다
  function save(changes: { id: string; patch: { geometry: Geometry } }[], commit: boolean) {
    const open = changes.filter(({ id }) => !locked(id))
    if (open.length < changes.length) onBlocked?.()
    if (open.length === 0) return
    onChangeMany(open)
    if (commit) for (const { id } of open) onCommit(id)
  }

  function frame() {
    return stage.current?.firstElementChild?.getBoundingClientRect()
  }

  // 손잡이로 바꾼 좌표 가운데 달라진 것만 보낸다. commit이면 한 번의 조작으로 저장한다
  // 끌기는 끌어 옮기기처럼 바꾼 만큼만 최신 좌표에 더해 그사이 들어온 팀원 변경을 지킨다
  function applyTransform(next: Record<string, Geometry>, commit: boolean, base?: Record<string, Geometry>) {
    const same = (a: Geometry, b: Geometry) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && a.rotation === b.rotation
    const changes = Object.entries(next).flatMap(([id, value]) => {
      const current = byId(id)?.geometry
      const geometry = current && base?.[id] ? rebased(current, base[id], value) : value
      return current && !same(current, geometry) ? [{ id, patch: { geometry } }] : []
    })
    save(changes, commit)
  }

  // 빈 곳이나 배경에서 끌기 시작하면 선택 상자를 그린다. Shift를 누르면 원래 선택에 더한다
  function startMarquee(event: PointerEvent<HTMLDivElement>) {
    // 우클릭은 메뉴가 선택을 정한다
    if (event.button !== 0) return
    const hit = event.target instanceof Element ? event.target.closest('[data-element]')?.getAttribute('data-element') ?? undefined : undefined
    const press = hit && !isPinned(byId(hit)) ? hit : undefined
    if (!event.shiftKey) onSelect([])
    const box = frame()
    if (!box) return
    const point = clientToDoc(event.clientX, event.clientY, box, scale)
    event.currentTarget.setPointerCapture?.(event.pointerId)
    setMarquee({ start: point, end: point, base: event.shiftKey ? chosen : [], press })
  }

  function finishMarquee() {
    if (!marquee) return
    setMarquee(undefined)
    const area = boxFrom(marquee.start, marquee.end)
    // 거의 끌지 않았으면 누른 것으로 본다. 배경을 눌렀으면 배경을 고른다
    if (area.width + area.height < 2 / scale) {
      const { press } = marquee
      if (press) onSelect(toggleGroup(marquee.base, press, slide.elements))
      return
    }
    const hits = touching(area, elements).filter((id) => !marquee.base.includes(id))
    if (hits.length === 0) return
    onSelect([...marquee.base, ...hits])
    // 방향키와 단축키로 이어서 다룰 수 있게 고른 요소로 포커스를 옮긴다
    const first = stage.current?.querySelector<HTMLElement>(`[data-element="${hits[0]}"]`)
    requestAnimationFrame(() => first?.focus())
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>, element: Element) {
    if ((event.key === 'Enter' || event.key === ' ') && event.shiftKey) {
      event.preventDefault()
      // 포커스가 고른 선택이 그대로일 때만 그 전 선택에 더한다. 전체 선택처럼 그 뒤 바뀌었으면 지금 선택에서 더하거나 뺀다
      const own = withGroups([element.id], slide.elements)
      const kept = chosen.length === own.length && own.every(isChosen)
      const before = kept && beforeFocus.current?.id === element.id ? beforeFocus.current.ids : undefined
      beforeFocus.current = undefined
      onSelect(before ? [...before.filter((id) => id !== element.id), element.id] : toggled(element.id))
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onSelect([element.id])
      if (event.key === 'Enter' && element.type === 'text' && !locked(element.id)) {
        onEditingChange(element.id)
      }
      return
    }
    if (event.key === 'Escape') {
      onSelect([])
      return
    }
    const arrow = arrows[event.key]
    // 고른 요소에서 누르면 고른 요소를 함께, 고르지 않은 요소에서 누르면 그 요소만 옮긴다
    const ids = isChosen(element.id) ? chosen : withGroups([element.id], slide.elements)
    // Cmd나 Ctrl과 함께 누르면 앞뒤 순서를 바꾸는 단축키다
    if (!arrow || event.metaKey || event.ctrlKey) return
    if (ids.some(locked)) {
      if (ids.length > 1) onBlocked?.()
      return
    }
    // 끌기 대신 방향키로 옮긴다. Shift를 누르면 10씩 옮긴다
    event.preventDefault()
    const step = event.shiftKey ? 10 : 1
    if (!isChosen(element.id)) onSelect(ids)
    onChangeMany(ids.flatMap((id) => {
      const geometry = byId(id)?.geometry
      return geometry ? [{ id, patch: { geometry: { ...geometry, x: geometry.x + arrow[0] * step, y: geometry.y + arrow[1] * step } } }] : []
    }))
  }

  const editing = editingId ? byId(editingId) : undefined
  // 손잡이는 고른 요소 가운데 맨 위 요소 바로 뒤에 두어 탭 한 번에 닿게 한다. 글을 고치는 중이나 잠긴 요소가 있으면 두지 않는다
  const cropping = crop && chosen.length === 1 && chosen[0] === crop.id ? byId(crop.id) : undefined
  const framed = !editingId && !cropping && chosen.length > 0 && !chosen.some(locked) ? elements.filter((element) => isChosen(element.id)) : []
  const frameAfter = framed.at(-1)?.id

  return (
    <div
      ref={stage}
      className={styles.stage}
      onPointerDown={startMarquee}
      onPointerMove={(event) => {
        const box = frame()
        if (!box) return
        const point = clientToDoc(event.clientX, event.clientY, box, scale)
        onPointer?.(point)
        if (marquee) setMarquee({ ...marquee, end: point })
      }}
      onPointerUp={finishMarquee}
      onPointerCancel={() => setMarquee(undefined)}
      onPointerLeave={() => onPointer?.(null)}
    >
      <SlideRenderer canvas={canvas} slide={shown} scale={scale} hiddenElementId={editingId ?? cropping?.id} />
      {/* 선택 표시와 손잡이는 슬라이드 밖으로 조금 나가도 보이게 슬라이드를 자르는 틀 밖의 층에 그린다 */}
      <div className={styles.overlay}>
        <div className={styles.layer} style={{ width: canvas.width, height: canvas.height, transform: `scale(${scale})` }}>
          {elements.map(moved).map((element) => {
            const { x, y, width, height, rotation } = element.geometry
            return (
              <Fragment key={element.id}>
                <div
                  role="button"
                  tabIndex={0}
                  aria-label={failed(element.id) ? `${describeElement(element)}, 저장 실패` : describeElement(element)}
                  aria-pressed={isChosen(element.id)}
                  data-element={element.id}
                  className={[styles.hit, isChosen(element.id) ? styles.selected : '', failed(element.id) ? styles.failed : '']
                    .filter(Boolean)
                    .join(' ')}
                  style={
                    {
                      left: x,
                      top: y,
                      width,
                      height,
                      transform: rotation ? `rotate(${rotation}deg)` : undefined,
                      // 선택 표시 굵기가 배율에 따라 달라지지 않게 한다
                      '--stage-scale': scale,
                    } as CSSProperties
                  }
                  onPointerDown={(event) => onPointerDown(event, element.id)}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={() => {
                    pressed.current = undefined
                    setDrag(undefined)
                  }}
                  onDoubleClick={() => {
                    if (element.type === 'text' && !locked(element.id)) onEditingChange(element.id)
                  }}
                  onKeyDown={(event) => onKeyDown(event, element)}
                  // Tab으로 옮겨 온 요소를 선택해 단축키가 포커스된 요소에 적용되게 한다
                  // 여러 요소를 고른 동안에는 포커스만 옮기고 선택은 그대로 둔다. Shift와 Enter로 더하거나 뺀다
                  onFocus={() => {
                    if (pressed.current === element.id) return
                    if (chosen.length > 1 || isChosen(element.id)) return
                    beforeFocus.current = { id: element.id, ids: chosen }
                    onSelect([element.id])
                  }}
                  onBlur={() => {
                    if (beforeFocus.current?.id === element.id) beforeFocus.current = undefined
                  }}
                />
                {cropping?.type === 'image' && element.id === cropping.id && crop && (
                  <CropFrame element={cropping} frame={crop.frame} scale={scale} onFrame={onCropFrame} onApply={onCropApply} onCancel={onCropCancel} />
                )}
                {element.id === frameAfter && (
                  <TransformFrame elements={framed.map(moved)} canvas={canvas} scale={scale} origin={frame} onPreview={setPreview} onApply={applyTransform}
                    onExit={() => stage.current?.querySelector<HTMLElement>(`[data-element="${element.id}"]`)?.focus()} />
                )}
              </Fragment>
            )
          })}
          {box && (
            <CornerHandle element={moved(box) as ShapeElement} scale={scale} drag={activeRadius} setDrag={setRadiusDrag}
              onCommit={(value) => finishRadius(box, value)} />
          )}
          {marquee && (
            <div
              className={styles.marquee}
              data-marquee
              style={(({ x, y, width, height }) => ({ left: x, top: y, width, height, '--stage-scale': scale }))(boxFrom(marquee.start, marquee.end)) as CSSProperties}
            />
          )}
          {drag?.guides.map((guide) => (
            <div
              key={`${guide.axis}${guide.at}`}
              className={guide.axis === 'x' ? styles.guideX : styles.guideY}
              data-guide={guide.axis}
              style={
                {
                  left: guide.axis === 'x' ? guide.at : 0,
                  top: guide.axis === 'y' ? guide.at : 0,
                  width: guide.axis === 'y' ? canvas.width : 0,
                  height: guide.axis === 'x' ? canvas.height : 0,
                  '--stage-scale': scale,
                } as CSSProperties
              }
            />
          ))}
          {cursors.map((cursor) => (
            <div
              key={cursor.userId}
              className={styles.cursor}
              data-cursor={cursor.userId}
              style={
                {
                  translate: `${cursor.x}px ${cursor.y}px`,
                  scale: 1 / scale,
                  '--cursor-color': colorOf(cursor.userId),
                } as CSSProperties
              }
            >
              <svg width="18" height="20" viewBox="0 0 18 20" aria-hidden="true">
                <path d="M1.5 1.5 L16 9.2 L9.3 10.6 L6.1 17.8 Z" />
              </svg>
              <span>{cursor.name}</span>
            </div>
          ))}
          {editing?.type === 'text' && (
            <TextEditor
              key={editing.id}
              element={editing}
              readOnly={locked(editing.id)}
              onInput={(value, composing) =>
                onChange(editing.id, { content: withText(editing.content, value) }, { composing })
              }
              onDone={(escaped) => {
                onCommit(editing.id)
                onEditingChange(undefined)
                if (!escaped) return
                const hit = stage.current?.querySelector<HTMLElement>(`[data-element="${editing.id}"]`)
                requestAnimationFrame(() => hit?.focus())
              }}
            />
          )}
        </div>
      </div>
    </div>
  )
}

function CornerHandle({ element, scale, drag, setDrag, onCommit }: {
  element: ShapeElement
  scale: number
  drag?: RadiusDrag
  setDrag: (next?: RadiusDrag) => void
  onCommit: (value: number) => void
}) {
  const { x, y, width, height, rotation } = element.geometry
  const maximum = Math.min(width, height) / 2
  const clamp = (value: number) => Math.max(0, Math.min(maximum, value))
  const radius = clamp(drag?.value ?? element.style.cornerRadius ?? 0)
  // 크기 손잡이와 겹치지 않게 모서리에서 띄운다
  const inset = Math.min(20 / scale, width / 4, height / 4)
  function projected(event: PointerEvent<HTMLButtonElement>, start: RadiusDrag) {
    const radians = rotation * Math.PI / 180
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    return clamp(Math.round(start.initial + (dx * Math.cos(radians) + dy * Math.sin(radians)) / scale))
  }
  return (
    <div className={styles.cornerFrame} style={{ left: x, top: y, width, height, transform: `rotate(${rotation}deg)` }}>
      <button type="button" className={styles.cornerHandle} role="slider" aria-label="모서리 반경 조절"
        title="끌어서 모서리 반경 조절" aria-valuemin={0} aria-valuemax={maximum} aria-valuenow={radius}
        aria-valuetext={`${radius}px`} data-radius={drag ? `${radius}px` : undefined}
        style={{ left: inset + radius, top: inset, transform: `translate(-50%, -50%) scale(${1 / scale})` }}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return
          event.stopPropagation()
          event.currentTarget.setPointerCapture(event.pointerId)
          setDrag({ id: element.id, version: element.version, pointerId: event.pointerId,
            x: event.clientX, y: event.clientY, initial: radius, value: radius })
        }}
        onPointerMove={(event) => {
          if (drag?.pointerId === event.pointerId) setDrag({ ...drag, value: projected(event, drag) })
        }}
        onPointerUp={(event) => {
          if (drag?.pointerId !== event.pointerId) return
          const value = projected(event, drag)
          setDrag(undefined)
          if (value !== drag.initial) onCommit(value)
        }}
        onPointerCancel={() => setDrag(undefined)}
        onLostPointerCapture={() => setDrag(undefined)}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 10 : 1
          const values: Record<string, number> = { ArrowLeft: radius - step, ArrowDown: radius - step,
            ArrowRight: radius + step, ArrowUp: radius + step, Home: 0, End: maximum }
          if (event.key === 'Escape') {
            setDrag(undefined)
            return
          }
          if (!(event.key in values)) return
          event.preventDefault()
          event.stopPropagation()
          onCommit(clamp(values[event.key]))
        }} />
    </div>
  )
}
