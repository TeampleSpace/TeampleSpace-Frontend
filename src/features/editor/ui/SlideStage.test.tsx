// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { exampleSnapshot } from '../../../mocks/example.ts'
import { SlideStage } from './SlideStage.tsx'

const presentation = exampleSnapshot.presentation!
const slide = presentation.slides[0]
// 다른 요소와 겹치는 선이 없는 아래쪽 글상자를 끈다
const target = slide.elements.find((element) => element.geometry.width === 600)!

beforeAll(() => {
  // jsdom에는 포인터 고정이 없다
  HTMLElement.prototype.setPointerCapture = () => undefined
})
afterEach(cleanup)

function mount() {
  const onChange = vi.fn()
  const view = render(<SlideStage canvas={presentation.canvas} slide={slide} scale={1} locked={() => false}
    onSelect={vi.fn()} onEditingChange={vi.fn()} onChange={vi.fn()} onChangeMany={onChange} onCommit={vi.fn()} />)
  const hit = view.container.querySelector<HTMLElement>(`[data-element="${target.id}"]`)!
  return { ...view, hit, onChange }
}

// 끌어 옮긴 요소 하나의 저장할 좌표
const savedGeometry = (mock: ReturnType<typeof vi.fn>) => mock.mock.calls[0][0][0].patch.geometry

// 요소 가운데가 슬라이드 가로 가운데에서 3만큼 벗어나도록 끄는 거리
const offCenter = presentation.canvas.width / 2 - (target.geometry.x + target.geometry.width / 2) + 3

test('끄는 동안 가까운 기준선을 안내선으로 보여 주고 놓으면 그 선에 맞춰 저장한다', () => {
  const { container, hit, onChange } = mount()
  fireEvent.pointerDown(hit, { clientX: 0, clientY: 0, pointerId: 1 })
  fireEvent.pointerMove(hit, { clientX: offCenter, clientY: 0, pointerId: 1 })
  const guide = container.querySelector<HTMLElement>('[data-guide="x"]')
  expect(guide?.style.left).toBe(`${presentation.canvas.width / 2}px`)
  fireEvent.pointerUp(hit, { pointerId: 1 })
  expect(container.querySelector('[data-guide]')).toBeNull()
  const saved = savedGeometry(onChange)
  expect(saved.x + target.geometry.width / 2).toBe(presentation.canvas.width / 2)
})

test('Alt를 누르고 끌면 맞추지 않고 옮긴 그대로 저장한다', () => {
  const { container, hit, onChange } = mount()
  fireEvent.pointerDown(hit, { clientX: 0, clientY: 0, pointerId: 1 })
  fireEvent.pointerMove(hit, { clientX: offCenter, clientY: 0, pointerId: 1, altKey: true })
  expect(container.querySelector('[data-guide]')).toBeNull()
  fireEvent.pointerUp(hit, { pointerId: 1 })
  expect(savedGeometry(onChange).x).toBe(Math.round(target.geometry.x + offCenter))
})

test('맞춤으로 이동 거리가 줄어도 끌어서 놓았으면 맞춘 위치를 저장한다', () => {
  // 가운데에서 1만큼 벗어난 자리까지 Alt로 옮겨 둔 상태를 만든다
  const { hit, onChange, unmount } = mount()
  const nearCenter = presentation.canvas.width / 2 - (target.geometry.x + target.geometry.width / 2) - 1
  fireEvent.pointerDown(hit, { clientX: 0, clientY: 0, pointerId: 1 })
  fireEvent.pointerMove(hit, { clientX: nearCenter, clientY: 0, pointerId: 1, altKey: true })
  fireEvent.pointerUp(hit, { pointerId: 1 })
  const placed = savedGeometry(onChange)
  unmount()

  const moved = { ...slide, elements: slide.elements.map((element) => element.id === target.id ? { ...element, geometry: placed } : element) }
  const save = vi.fn()
  const view = render(<SlideStage canvas={presentation.canvas} slide={moved} scale={1} locked={() => false}
    onSelect={vi.fn()} onEditingChange={vi.fn()} onChange={vi.fn()} onChangeMany={save} onCommit={vi.fn()} />)
  const again = view.container.querySelector<HTMLElement>(`[data-element="${target.id}"]`)!
  // 가운데 쪽으로 4만큼 끌면 맞춤으로 실제 이동은 1이다
  fireEvent.pointerDown(again, { clientX: 0, clientY: 0, pointerId: 1 })
  fireEvent.pointerMove(again, { clientX: 4, clientY: 0, pointerId: 1 })
  fireEvent.pointerUp(again, { pointerId: 1 })
  expect(savedGeometry(save).x + target.geometry.width / 2).toBe(presentation.canvas.width / 2)
})

test('폭이 홀수인 요소도 가운데에 맞춘 소수 좌표 그대로 저장한다', () => {
  const odd = { ...slide, elements: slide.elements.map((element) => element.id === target.id
    ? { ...element, geometry: { ...element.geometry, width: 201 } } : element) }
  const save = vi.fn()
  const view = render(<SlideStage canvas={presentation.canvas} slide={odd} scale={1} locked={() => false}
    onSelect={vi.fn()} onEditingChange={vi.fn()} onChange={vi.fn()} onChangeMany={save} onCommit={vi.fn()} />)
  const hit = view.container.querySelector<HTMLElement>(`[data-element="${target.id}"]`)!
  const distance = presentation.canvas.width / 2 - (target.geometry.x + 201 / 2) + 3
  fireEvent.pointerDown(hit, { clientX: 0, clientY: 0, pointerId: 1 })
  fireEvent.pointerMove(hit, { clientX: distance, clientY: 0, pointerId: 1 })
  fireEvent.pointerUp(hit, { pointerId: 1 })
  expect(savedGeometry(save).x).toBe(539.5)
})

test('회전하고 축소한 박스에서 반경을 끌어 미리 보고 한 번 저장한다', () => {
  const shape = slide.elements.find((element) => element.type === 'shape')!
  const box = { ...shape, content: { shape: 'rect' as const }, style: { ...shape.style, cornerRadius: 8 },
    geometry: { ...shape.geometry, width: 160, height: 80, rotation: 90 } }
  const onChange = vi.fn()
  const onCommit = vi.fn()
  const view = render(<SlideStage canvas={presentation.canvas} slide={{ ...slide, elements: [box] }} scale={0.5}
    selectedIds={[box.id]} locked={() => false} onSelect={vi.fn()} onEditingChange={vi.fn()}
    onChange={onChange} onChangeMany={vi.fn()} onCommit={onCommit} />)
  const handle = view.getByRole('slider', { name: '모서리 반경 조절' })
  const pointer = { pointerId: 1, isPrimary: true, button: 0, clientX: 50 }
  fireEvent.pointerDown(handle, { ...pointer, clientY: 40 })
  fireEvent.pointerMove(handle, { ...pointer, clientY: 50 })
  expect(view.container.querySelector('rect')?.getAttribute('rx')).toBe('28')
  expect(onChange).not.toHaveBeenCalled()
  fireEvent.pointerUp(handle, { ...pointer, clientY: 50 })
  expect(onChange).toHaveBeenCalledExactlyOnceWith(box.id, { style: { ...box.style, cornerRadius: 28 } })
  expect(onCommit).toHaveBeenCalledExactlyOnceWith(box.id)
  fireEvent.pointerDown(handle, { ...pointer, clientY: 40 })
  fireEvent.pointerMove(handle, { ...pointer, clientY: 60 })
  fireEvent.pointerCancel(handle, pointer)
  expect(view.container.querySelector('rect')?.getAttribute('rx')).toBe('8')
  expect(onChange).toHaveBeenCalledTimes(1)
  fireEvent.keyDown(handle, { key: 'End' })
  expect(onChange).toHaveBeenLastCalledWith(box.id, { style: { ...box.style, cornerRadius: 40 } })
})

// 위쪽 제목 글상자와 아래쪽 글상자. 배경 도형과 가운데 글상자는 고르지 않는다
const title = slide.elements.find((element) => element.geometry.y === 64)!

function mountMany(selectedIds: string[] = [], locked: (id: string) => boolean = () => false) {
  const onSelect = vi.fn()
  const onChangeMany = vi.fn()
  const onCommit = vi.fn()
  const view = render(<SlideStage canvas={presentation.canvas} slide={slide} scale={1} selectedIds={selectedIds} locked={locked}
    onSelect={onSelect} onEditingChange={vi.fn()} onChange={vi.fn()} onChangeMany={onChangeMany} onCommit={onCommit} />)
  const hitOf = (id: string) => view.container.querySelector<HTMLElement>(`[data-element="${id}"]`)!
  return { ...view, onSelect, onChangeMany, onCommit, hitOf, root: view.container.firstElementChild as HTMLElement }
}

test('빈 곳에서 끈 상자에 닿는 요소를 모두 고르고 Shift를 누르면 원래 선택에 더한다', () => {
  const { root, onSelect, container } = mountMany([title.id])
  // 아래 글상자의 왼쪽 위 모서리만 덮는 상자
  const { x, y } = target.geometry
  fireEvent.pointerDown(root, { clientX: x - 30, clientY: y - 30, button: 0, pointerId: 1 })
  expect(onSelect).toHaveBeenLastCalledWith([])
  fireEvent.pointerMove(root, { clientX: x + 5, clientY: y + 5, pointerId: 1 })
  expect(container.querySelector('[data-marquee]')).not.toBeNull()
  fireEvent.pointerUp(root, { pointerId: 1 })
  expect(container.querySelector('[data-marquee]')).toBeNull()
  expect(onSelect).toHaveBeenLastCalledWith([target.id])

  onSelect.mockClear()
  fireEvent.pointerDown(root, { clientX: x - 30, clientY: y - 30, button: 0, pointerId: 1, shiftKey: true })
  expect(onSelect).not.toHaveBeenCalled()
  fireEvent.pointerMove(root, { clientX: x + 5, clientY: y + 5, pointerId: 1 })
  fireEvent.pointerUp(root, { pointerId: 1 })
  expect(onSelect).toHaveBeenLastCalledWith([title.id, target.id])
})

test('Shift를 누른 채 누르거나 Shift와 Enter를 누르면 선택에 더하고 뺀다', () => {
  const { hitOf, onSelect } = mountMany([title.id])
  fireEvent.pointerDown(hitOf(target.id), { clientX: 0, clientY: 0, pointerId: 1, shiftKey: true })
  expect(onSelect).toHaveBeenLastCalledWith([title.id, target.id])
  fireEvent.keyDown(hitOf(title.id), { key: 'Enter', shiftKey: true })
  expect(onSelect).toHaveBeenLastCalledWith([])
})

test('고른 요소 중 하나를 끌면 모두 같은 거리만큼 옮기고 누르기만 하면 그 요소 하나만 고른다', () => {
  const { hitOf, onSelect, onChangeMany, onCommit, getAllByRole } = mountMany([title.id, target.id])
  expect(getAllByRole('button', { pressed: true })).toHaveLength(2)
  fireEvent.pointerDown(hitOf(target.id), { clientX: 0, clientY: 0, pointerId: 1 })
  fireEvent.pointerMove(hitOf(target.id), { clientX: 40, clientY: 30, pointerId: 1, altKey: true })
  fireEvent.pointerUp(hitOf(target.id), { pointerId: 1 })
  expect(onSelect).not.toHaveBeenCalled()
  const changes = onChangeMany.mock.calls[0][0] as { id: string; patch: { geometry: { x: number; y: number } } }[]
  expect(changes.map(({ id, patch }) => [id, patch.geometry.x, patch.geometry.y])).toEqual([
    [title.id, title.geometry.x + 40, title.geometry.y + 30],
    [target.id, target.geometry.x + 40, target.geometry.y + 30],
  ])
  expect(onCommit.mock.calls.map(([id]) => id)).toEqual([title.id, target.id])

  fireEvent.pointerDown(hitOf(target.id), { clientX: 0, clientY: 0, pointerId: 1 })
  fireEvent.pointerUp(hitOf(target.id), { pointerId: 1 })
  expect(onSelect).toHaveBeenLastCalledWith([target.id])
})

test('방향키는 고른 요소를 함께 옮기고 편집을 받지 않는 요소가 섞여 있으면 옮기지 않는다', () => {
  const { hitOf, onChangeMany, unmount } = mountMany([title.id, target.id])
  fireEvent.keyDown(hitOf(title.id), { key: 'ArrowDown', shiftKey: true })
  const changes = onChangeMany.mock.calls[0][0] as { id: string; patch: { geometry: { y: number } } }[]
  expect(changes.map(({ id, patch }) => [id, patch.geometry.y])).toEqual([[title.id, title.geometry.y + 10], [target.id, target.geometry.y + 10]])
  unmount()

  const blocked = mountMany([title.id, target.id], (id) => id === target.id)
  fireEvent.keyDown(blocked.hitOf(title.id), { key: 'ArrowDown' })
  fireEvent.pointerDown(blocked.hitOf(title.id), { clientX: 0, clientY: 0, pointerId: 1 })
  fireEvent.pointerMove(blocked.hitOf(title.id), { clientX: 40, clientY: 0, pointerId: 1 })
  fireEvent.pointerUp(blocked.hitOf(title.id), { pointerId: 1 })
  expect(blocked.onChangeMany).not.toHaveBeenCalled()
})

test('슬라이드 전체를 덮는 배경에서 끌면 배경을 옮기지 않고 선택 상자로 고르며 누르기만 하면 배경을 고른다', () => {
  const background = { ...slide.elements[0], id: 'background', geometry: { ...slide.elements[0].geometry, x: 0, y: 0, width: presentation.canvas.width, height: presentation.canvas.height, z: -1 } }
  const onSelect = vi.fn()
  const onChangeMany = vi.fn()
  const view = render(<SlideStage canvas={presentation.canvas} slide={{ ...slide, elements: [background, ...slide.elements] }} scale={1} locked={() => false}
    onSelect={onSelect} onEditingChange={vi.fn()} onChange={vi.fn()} onChangeMany={onChangeMany} onCommit={vi.fn()} />)
  const hit = view.container.querySelector<HTMLElement>('[data-element="background"]')!
  const { x, y } = target.geometry
  fireEvent.pointerDown(hit, { clientX: x - 10, clientY: y - 10, button: 0, pointerId: 1 })
  fireEvent.pointerMove(hit, { clientX: x + 5, clientY: y + 5, pointerId: 1 })
  fireEvent.pointerUp(hit, { pointerId: 1 })
  expect(onChangeMany).not.toHaveBeenCalled()
  expect(onSelect).toHaveBeenLastCalledWith([target.id])

  fireEvent.pointerDown(hit, { clientX: 5, clientY: 5, button: 0, pointerId: 1 })
  fireEvent.pointerUp(hit, { pointerId: 1 })
  expect(onSelect).toHaveBeenLastCalledWith(['background'])
})

test('Tab으로 옮겨 가며 고른 요소도 Shift와 Enter로 앞서 고른 요소에 더한다', () => {
  const onSelect = vi.fn()
  const stage = (selectedIds: string[]) => (
    <SlideStage canvas={presentation.canvas} slide={slide} scale={1} selectedIds={selectedIds} locked={() => false}
      onSelect={onSelect} onEditingChange={vi.fn()} onChange={vi.fn()} onChangeMany={vi.fn()} onCommit={vi.fn()} />
  )
  const view = render(stage([target.id]))
  const other = view.container.querySelector<HTMLElement>(`[data-element="${title.id}"]`)!
  fireEvent.focus(other)
  expect(onSelect).toHaveBeenLastCalledWith([title.id])
  view.rerender(stage([title.id]))
  fireEvent.keyDown(other, { key: 'Enter', shiftKey: true })
  expect(onSelect).toHaveBeenLastCalledWith([target.id, title.id])
  view.rerender(stage([target.id, title.id]))
  fireEvent.keyDown(other, { key: 'Enter', shiftKey: true })
  expect(onSelect).toHaveBeenLastCalledWith([target.id])
})

test('Tab으로 고른 뒤 전체 선택하고 Shift와 Enter를 누르면 그 요소만 뺀다', () => {
  const onSelect = vi.fn()
  const stage = (selectedIds: string[]) => (
    <SlideStage canvas={presentation.canvas} slide={slide} scale={1} selectedIds={selectedIds} locked={() => false}
      onSelect={onSelect} onEditingChange={vi.fn()} onChange={vi.fn()} onChangeMany={vi.fn()} onCommit={vi.fn()} />
  )
  const view = render(stage([]))
  const other = view.container.querySelector<HTMLElement>(`[data-element="${title.id}"]`)!
  fireEvent.focus(other)
  expect(onSelect).toHaveBeenLastCalledWith([title.id])
  // 포커스는 그대로 두고 전체 선택으로 선택만 바뀐다
  const all = slide.elements.map((element) => element.id)
  view.rerender(stage(all))
  fireEvent.keyDown(other, { key: 'Enter', shiftKey: true })
  expect(onSelect).toHaveBeenLastCalledWith(all.filter((id) => id !== title.id))
})

test('충돌한 요소가 섞인 묶음은 끌거나 방향키로 옮기려 할 때 옮기지 않고 알린다', () => {
  const onChangeMany = vi.fn()
  const onBlocked = vi.fn()
  const onSelect = vi.fn()
  const view = render(<SlideStage canvas={presentation.canvas} slide={slide} scale={1} selectedIds={[target.id, title.id]}
    locked={(id) => id === title.id} onSelect={onSelect} onEditingChange={vi.fn()} onChange={vi.fn()} onChangeMany={onChangeMany}
    onCommit={vi.fn()} onBlocked={onBlocked} />)
  const hit = view.container.querySelector<HTMLElement>(`[data-element="${target.id}"]`)!
  const { x, y } = target.geometry
  // 누르기만 하고 떼면 알리지 않고 그 요소 하나로 좁힌다
  fireEvent.pointerDown(hit, { clientX: x + 5, clientY: y + 5, button: 0, pointerId: 1 })
  fireEvent.pointerUp(hit, { pointerId: 1 })
  expect(onBlocked).not.toHaveBeenCalled()
  expect(onSelect).toHaveBeenLastCalledWith([target.id])

  fireEvent.pointerDown(hit, { clientX: x + 5, clientY: y + 5, button: 0, pointerId: 1 })
  fireEvent.pointerMove(hit, { clientX: x + 40, clientY: y + 5, pointerId: 1 })
  fireEvent.pointerUp(hit, { pointerId: 1 })
  expect(onBlocked).toHaveBeenCalledTimes(1)
  expect(onChangeMany).not.toHaveBeenCalled()

  fireEvent.keyDown(hit, { key: 'ArrowRight' })
  expect(onBlocked).toHaveBeenCalledTimes(2)
  expect(onChangeMany).not.toHaveBeenCalled()

  // 잠긴 요소 하나만 옮기려 할 때는 따로 알리지 않는다
  const locked = view.container.querySelector<HTMLElement>(`[data-element="${title.id}"]`)!
  view.rerender(<SlideStage canvas={presentation.canvas} slide={slide} scale={1} selectedIds={[title.id]}
    locked={(id) => id === title.id} onSelect={onSelect} onEditingChange={vi.fn()} onChange={vi.fn()} onChangeMany={onChangeMany}
    onCommit={vi.fn()} onBlocked={onBlocked} />)
  fireEvent.keyDown(locked, { key: 'ArrowRight' })
  expect(onBlocked).toHaveBeenCalledTimes(2)
})

test('정수와 소수 좌표가 섞인 묶음을 끌어도 모든 요소를 같은 거리만큼 옮겨 간격을 지킨다', () => {
  const a = { ...target, id: 'a', geometry: { ...target.geometry, x: 0.5 } }
  const b = { ...title, id: 'b', geometry: { ...title.geometry, x: 100 } }
  const onChangeMany = vi.fn()
  const view = render(<SlideStage canvas={presentation.canvas} slide={{ ...slide, elements: [a, b] }} scale={1} selectedIds={['a', 'b']} locked={() => false}
    onSelect={vi.fn()} onEditingChange={vi.fn()} onChange={vi.fn()} onChangeMany={onChangeMany} onCommit={vi.fn()} />)
  const hit = view.container.querySelector<HTMLElement>('[data-element="a"]')!
  fireEvent.pointerDown(hit, { clientX: 10, clientY: a.geometry.y + 5, button: 0, pointerId: 1 })
  // Alt를 눌러 맞춤 없이 10만큼 옮긴다
  fireEvent.pointerMove(hit, { clientX: 20, clientY: a.geometry.y + 5, pointerId: 1, altKey: true })
  fireEvent.pointerUp(hit, { pointerId: 1 })
  const [changes] = onChangeMany.mock.calls[0] as [{ id: string; patch: { geometry: { x: number } } }[]]
  const x = Object.fromEntries(changes.map((change) => [change.id, change.patch.geometry.x]))
  expect(x.b - x.a).toBe(b.geometry.x - a.geometry.x)
  expect(x).toEqual({ a: 11, b: 110.5 })
})

test('손잡이를 끄는 동안 화면에서만 크기를 바꾸고 놓으면 배율만큼 나눈 거리로 한 번 저장한다', () => {
  const onChangeMany = vi.fn()
  const onCommit = vi.fn()
  const view = render(<SlideStage canvas={presentation.canvas} slide={slide} scale={0.5} selectedIds={[target.id]} locked={() => false}
    onSelect={vi.fn()} onEditingChange={vi.fn()} onChange={vi.fn()} onChangeMany={onChangeMany} onCommit={onCommit} />)
  const corner = view.getByRole('button', { name: '오른쪽 아래 크기 조절' })
  const hit = view.container.querySelector<HTMLElement>(`[data-element="${target.id}"]`)!
  const pointer = { pointerId: 1, isPrimary: true, button: 0 }
  fireEvent.pointerDown(corner, { ...pointer, clientX: 0, clientY: 0 })
  fireEvent.pointerMove(corner, { ...pointer, clientX: 20, clientY: 10 })
  expect(hit.style.width).toBe(`${target.geometry.width + 40}px`)
  expect(onChangeMany).not.toHaveBeenCalled()
  fireEvent.pointerUp(corner, { ...pointer, clientX: 20, clientY: 10 })
  expect(onChangeMany).toHaveBeenCalledExactlyOnceWith([{ id: target.id,
    patch: { geometry: { ...target.geometry, width: target.geometry.width + 40, height: target.geometry.height + 20 } } }])
  expect(onCommit).toHaveBeenCalledExactlyOnceWith(target.id)

  // Shift를 누르면 비율을 지키고 방향키는 저장 묶음을 닫지 않고 1씩 바꾼다
  fireEvent.pointerDown(corner, { ...pointer, clientX: 0, clientY: 0 })
  fireEvent.pointerUp(corner, { ...pointer, clientX: 0, clientY: 50, shiftKey: true })
  const { width, height } = onChangeMany.mock.lastCall![0][0].patch.geometry
  expect(width / height).toBeCloseTo(target.geometry.width / target.geometry.height, 1)
  fireEvent.keyDown(view.getByRole('button', { name: '오른쪽 크기 조절' }), { key: 'ArrowRight' })
  expect(onChangeMany.mock.lastCall![0][0].patch.geometry.width).toBe(target.geometry.width + 1)
  expect(onCommit).toHaveBeenCalledTimes(2)
})

test('손잡이를 끄는 도중 팀원이 옮긴 요소는 놓을 때 그 자리를 지키고 바꾼 크기만 더한다', () => {
  const onChangeMany = vi.fn()
  const stage = (current: typeof slide) => <SlideStage canvas={presentation.canvas} slide={current} scale={1} selectedIds={[target.id]} locked={() => false}
    onSelect={vi.fn()} onEditingChange={vi.fn()} onChange={vi.fn()} onChangeMany={onChangeMany} onCommit={vi.fn()} />
  const view = render(stage(slide))
  const edge = view.getByRole('button', { name: '오른쪽 크기 조절' })
  const pointer = { pointerId: 1, isPrimary: true, button: 0 }
  fireEvent.pointerDown(edge, { ...pointer, clientX: 0, clientY: 0 })
  fireEvent.pointerMove(edge, { ...pointer, clientX: 30, clientY: 0 })
  const moved = { ...target.geometry, x: target.geometry.x + 50, y: target.geometry.y - 20 }
  view.rerender(stage({ ...slide, elements: slide.elements.map((element) => element.id === target.id ? { ...element, geometry: moved } : element) }))
  fireEvent.pointerUp(edge, { ...pointer, clientX: 30, clientY: 0 })
  expect(onChangeMany).toHaveBeenCalledExactlyOnceWith([{ id: target.id, patch: { geometry: { ...moved, width: target.geometry.width + 30 } } }])
})

test('작게 보이는 변의 가운데 손잡이는 모서리 손잡이를 덮지 않게 빼고 마주 보는 손잡이는 둘 다 남긴다', () => {
  const thin = { ...slide, elements: slide.elements.map((element) => element.id === target.id ? { ...element, geometry: { ...element.geometry, width: 8 } } : element) }
  const view = render(<SlideStage canvas={presentation.canvas} slide={thin} scale={1} selectedIds={[target.id]} locked={() => false}
    onSelect={vi.fn()} onEditingChange={vi.fn()} onChange={vi.fn()} onChangeMany={vi.fn()} onCommit={vi.fn()} />)
  const names = view.getAllByRole('button', { name: /크기 조절$/ }).map((button) => button.getAttribute('aria-label'))
  expect(names).toEqual(['왼쪽 위 크기 조절', '오른쪽 위 크기 조절', '오른쪽 크기 조절', '오른쪽 아래 크기 조절', '왼쪽 아래 크기 조절', '왼쪽 크기 조절'])
})

test('가운데 손잡이로 줄이다 작게 보이는 변이 되어도 끄는 손잡이는 남아 놓을 때 저장한다', () => {
  const image = { ...target, type: 'image' as const, content: { fileObjectId: 'f1', alt: '그림' }, geometry: { ...target.geometry, width: 600, height: 120 } }
  const onChangeMany = vi.fn()
  const view = render(<SlideStage canvas={presentation.canvas} slide={{ ...slide, elements: [image] }} scale={1} selectedIds={[image.id]}
    locked={() => false} onSelect={vi.fn()} onEditingChange={vi.fn()} onChange={vi.fn()} onChangeMany={onChangeMany} onCommit={vi.fn()} />)
  const edge = view.getByRole('button', { name: '오른쪽 크기 조절' })
  const pointer = { pointerId: 1, isPrimary: true, button: 0 }
  fireEvent.pointerDown(edge, { ...pointer, clientX: 0, clientY: 0 })
  // 비율을 지켜 높이가 12로 줄면 위와 아래 가운데 손잡이는 빠지고 끄는 손잡이만 남는다
  fireEvent.pointerMove(edge, { ...pointer, clientX: -540, clientY: 0 })
  expect(edge.isConnected).toBe(true)
  expect(view.queryByRole('button', { name: '위 크기 조절' })).toBeNull()
  fireEvent.pointerUp(edge, { ...pointer, clientX: -540, clientY: 0 })
  expect(onChangeMany).toHaveBeenCalledOnce()
  expect(onChangeMany.mock.lastCall![0][0].patch.geometry).toMatchObject({ width: 60, height: 12 })
})

test('선은 상자가 얇게 보여도 길이를 바꾸는 양 끝 손잡이만 둔다', () => {
  const line = { ...target, type: 'shape' as const, content: { shape: 'line' as const }, style: { fill: null, stroke: '#000000', strokeWidth: 4 }, geometry: { ...target.geometry, height: 8 } }
  const view = render(<SlideStage canvas={presentation.canvas} slide={{ ...slide, elements: [line] }} scale={1} selectedIds={[line.id]}
    locked={() => false} onSelect={vi.fn()} onEditingChange={vi.fn()} onChange={vi.fn()} onChangeMany={vi.fn()} onCommit={vi.fn()} />)
  expect(view.getAllByRole('button', { name: /크기 조절$/ }).map((button) => button.getAttribute('aria-label'))).toEqual(['오른쪽 크기 조절', '왼쪽 크기 조절'])
})

test('이미지 손잡이는 Shift가 비율을 푼다고 안내한다', () => {
  const image = { ...target, type: 'image' as const, content: { fileObjectId: 'f1', alt: '그림' } }
  const view = render(<SlideStage canvas={presentation.canvas} slide={{ ...slide, elements: [image] }} scale={1} selectedIds={[image.id]}
    locked={() => false} onSelect={vi.fn()} onEditingChange={vi.fn()} onChange={vi.fn()} onChangeMany={vi.fn()} onCommit={vi.fn()} />)
  expect(view.getByRole('button', { name: '오른쪽 아래 크기 조절' }).title).toBe('끌어서 크기 조절, Shift를 누르면 비율을 풀어요')
  view.unmount()
  const text = render(<SlideStage canvas={presentation.canvas} slide={slide} scale={1} selectedIds={[target.id]} locked={() => false}
    onSelect={vi.fn()} onEditingChange={vi.fn()} onChange={vi.fn()} onChangeMany={vi.fn()} onCommit={vi.fn()} />)
  expect(text.getByRole('button', { name: '오른쪽 아래 크기 조절' }).title).toBe('끌어서 크기 조절, Shift를 누르면 비율 유지')
})

test('여러 요소는 감싸는 상자의 손잡이로 함께 바꾸고 잠긴 요소가 섞이면 손잡이를 두지 않는다', () => {
  const { container, getByRole, onChangeMany, onCommit, unmount } = mountMany([title.id, target.id])
  expect(container.querySelector('[data-transform="group"]')).not.toBeNull()
  expect(container.querySelector('[aria-label="회전"]')).toBeNull()
  const left = Math.min(title.geometry.x, target.geometry.x)
  const right = Math.max(title.geometry.x + title.geometry.width, target.geometry.x + target.geometry.width)
  const edge = getByRole('button', { name: '오른쪽 크기 조절' })
  fireEvent.pointerDown(edge, { pointerId: 1, isPrimary: true, button: 0, clientX: 0, clientY: 0 })
  fireEvent.pointerUp(edge, { pointerId: 1, isPrimary: true, button: 0, clientX: right - left, clientY: 0 })
  const changes = onChangeMany.mock.calls[0][0] as { id: string; patch: { geometry: { x: number; width: number } } }[]
  expect(changes.map(({ id, patch }) => [id, patch.geometry.x, patch.geometry.width])).toEqual([
    [title.id, left + (title.geometry.x - left) * 2, title.geometry.width * 2],
    [target.id, left + (target.geometry.x - left) * 2, target.geometry.width * 2],
  ])
  expect(onCommit.mock.calls.map(([id]) => id)).toEqual([title.id, target.id])
  unmount()
  expect(mountMany([title.id, target.id], (id) => id === title.id).container.querySelector('[data-transform]')).toBeNull()
})

test('회전 손잡이는 가운데에서 본 방향만큼 돌리고 Shift면 15도 단위로, 방향키는 1도씩 돌린다', () => {
  const onChangeMany = vi.fn()
  const view = render(<SlideStage canvas={presentation.canvas} slide={slide} scale={1} selectedIds={[target.id]} locked={() => false}
    onSelect={vi.fn()} onEditingChange={vi.fn()} onChange={vi.fn()} onChangeMany={onChangeMany} onCommit={vi.fn()} />)
  const knob = view.getByRole('slider', { name: '회전' })
  const { x, y, width, height } = target.geometry
  const center = { clientX: x + width / 2, clientY: y + height / 2 }
  const pointer = { pointerId: 1, isPrimary: true, button: 0 }
  fireEvent.pointerDown(knob, { ...pointer, clientX: center.clientX, clientY: center.clientY - 100 })
  fireEvent.pointerUp(knob, { ...pointer, clientX: center.clientX + 100, clientY: center.clientY - 90, shiftKey: true })
  expect(onChangeMany.mock.lastCall![0][0].patch.geometry.rotation).toBe(45)
  fireEvent.keyDown(knob, { key: 'ArrowLeft' })
  expect(onChangeMany.mock.lastCall![0][0].patch.geometry.rotation).toBe(359)
})

test('회전 손잡이는 돌린 뒤 화면에서 캔버스 안에 들어오는 쪽에 둔다', () => {
  const near = (rotation: number) => ({ ...slide, elements: slide.elements.map((element) => element.id === target.id
    ? { ...element, geometry: { ...element.geometry, y: presentation.canvas.height - 100, height: 100, rotation } } : element) })
  const line = (rotation: number) => {
    const view = render(<SlideStage canvas={presentation.canvas} slide={near(rotation)} scale={1} selectedIds={[target.id]} locked={() => false}
      onSelect={vi.fn()} onEditingChange={vi.fn()} onChange={vi.fn()} onChangeMany={vi.fn()} onCommit={vi.fn()} />)
    const style = view.container.querySelector<HTMLElement>('[data-transform] > span')!.style
    view.unmount()
    return { top: style.top, bottom: style.bottom }
  }
  // 아래 끝에 붙은 요소는 위쪽에 둔다. 180도 돌리면 요소의 아래쪽이 화면 위가 되므로 아래쪽에 둔다
  expect(line(0)).toEqual({ top: '', bottom: '100%' })
  expect(line(180)).toEqual({ top: '100%', bottom: '' })
})


test('끄는 동안 팀원이 그 요소를 잠그면 놓아도 저장하지 않고 알린다', () => {
  const { hit, onChange, rerender } = mount()
  const onBlocked = vi.fn()
  fireEvent.pointerDown(hit, { clientX: 0, clientY: 0, pointerId: 1 })
  fireEvent.pointerMove(hit, { clientX: 40, clientY: 0, pointerId: 1 })
  rerender(<SlideStage canvas={presentation.canvas} slide={slide} scale={1} locked={(id) => id === target.id}
    onSelect={vi.fn()} onEditingChange={vi.fn()} onChange={vi.fn()} onChangeMany={onChange} onCommit={vi.fn()} onBlocked={onBlocked} />)
  fireEvent.pointerUp(hit, { pointerId: 1 })
  expect(onChange).not.toHaveBeenCalled()
  expect(onBlocked).toHaveBeenCalledTimes(1)
})
