import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '../../../shared/ui/Button.tsx'
import styles from './SlideEditor.module.css'

// sub는 다른 메뉴를 여는 항목이다
export type MenuAction = { label: string; keys?: string; disabled?: boolean; sub?: boolean; run: () => void }

// 요소를 우클릭하거나 더 보기로 여는 메뉴. 연 자리에 띄우고 화면 밖으로 넘치면 안으로 당긴다
// 열면 첫 항목으로 가고 위아래 방향키로 오가며 Esc나 Tab, 항목 실행으로 닫으면 연 곳으로 포커스를 돌린다
export function ElementMenu({ at, label = '요소 메뉴', actions, onClose }: {
  at: { x: number; y: number }
  label?: string
  actions: MenuAction[]
  onClose: (back: boolean) => void
}) {
  const list = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState(at)
  const items = () => [...list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? []]

  useLayoutEffect(() => {
    const box = list.current?.getBoundingClientRect()
    if (box) setPlace({
      x: Math.max(8, Math.min(at.x, window.innerWidth - box.width - 8)),
      y: Math.max(8, Math.min(at.y, window.innerHeight - box.height - 8)),
    })
    // 쓸 수 있는 항목이 없으면 메뉴 자체로 옮겨 Esc와 바깥 클릭으로 닫히게 한다
    ;(items()[0] ?? list.current)?.focus()
  }, [at])

  return createPortal(
    <div ref={list} role="menu" aria-label={label} tabIndex={-1} className={styles.menu} style={{ left: place.x, top: place.y }}
      onContextMenu={(event) => event.preventDefault()}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) onClose(false) }}
      onKeyDown={(event) => {
        const all = items()
        const at = all.indexOf(document.activeElement as HTMLElement)
        const go = (index: number) => {
          event.preventDefault()
          all[(index + all.length) % all.length]?.focus()
        }
        if (event.key === 'ArrowDown') return go(at + 1)
        if (event.key === 'ArrowUp') return go(at < 0 ? -1 : at - 1)
        if (event.key === 'Home') return go(0)
        if (event.key === 'End') return go(-1)
        if (event.key === 'Escape' || event.key === 'Tab') {
          event.preventDefault()
          onClose(true)
        }
      }}>
      {actions.map((action) => (
        <Button key={action.label} variant="text" role="menuitem" tabIndex={-1} disabled={action.disabled} aria-haspopup={action.sub ? 'menu' : undefined}
          onClick={() => {
            onClose(true)
            action.run()
          }}>
          {action.label}
          {action.keys && <kbd aria-hidden="true">{action.keys}</kbd>}
        </Button>
      ))}
    </div>,
    document.body,
  )
}
