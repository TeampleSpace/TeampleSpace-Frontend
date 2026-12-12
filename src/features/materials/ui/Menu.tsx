import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { Button } from '../../../shared/ui/Button.tsx'
import styles from './Materials.module.css'

// 버튼으로 여는 작은 메뉴. 바깥을 누르거나 포커스가 나가면 닫고 Esc로 닫으면 버튼으로 돌아간다
// 열면 첫 항목으로 가고 위아래 방향키로 쓸 수 있는 항목 사이를 오간다
// onOpen은 메뉴를 열 때 한 번 메뉴 상자를 받아 자리를 맞춘다
// 항목이 창을 열면 close(true)로 버튼에 포커스를 둬 창을 닫을 때 돌아올 곳으로 남긴다
export function Menu({ label, button, className = styles.menu, onOpen, children }: {
  label: ReactNode; button?: ComponentProps<typeof Button>; className?: string
  onOpen?: (menu: HTMLElement) => void; children: (close: (back?: boolean) => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const menuId = useId()
  const buttonId = useId()
  const items = () => [...list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? []]
  useLayoutEffect(() => {
    if (!open || !list.current) return
    onOpen?.(list.current)
    items()[0]?.focus()
  }, [open, onOpen])
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  const close = (back = false) => {
    setOpen(false)
    if (back) document.getElementById(buttonId)?.focus()
  }
  return <div className={className} ref={root}
    onKeyDown={(event) => {
      if (!open) return
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const all = items()
        const at = all.indexOf(document.activeElement as HTMLElement)
        const down = event.key === 'ArrowDown'
        all[at < 0 && !down ? all.length - 1 : (at + (down ? 1 : -1) + all.length) % all.length]?.focus()
        return
      }
      if (event.key !== 'Escape') return
      // 창 안의 메뉴면 Esc가 창 닫기까지 가지 않게 막는다
      event.preventDefault(); event.stopPropagation(); close(true)
    }}
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) close() }}>
    <Button variant="text" {...button} id={buttonId} aria-haspopup="menu" aria-expanded={open} aria-controls={menuId} onClick={() => setOpen((value) => !value)}>{label}</Button>
    {open && <div id={menuId} ref={list} role="menu" className={styles.menuList}>{children(close)}</div>}
  </div>
}
