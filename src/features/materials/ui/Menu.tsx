import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { Button } from '../../../shared/ui/Button.tsx'
import styles from './Materials.module.css'

// 버튼으로 여는 작은 메뉴. 바깥을 누르거나 포커스가 나가면 닫고 Esc로 닫으면 버튼으로 돌아간다
// onOpen은 메뉴를 열 때 한 번 메뉴 상자를 받아 자리를 맞춘다
export function Menu({ label, button, className = styles.menu, onOpen, children }: {
  label: ReactNode; button?: ComponentProps<typeof Button>; className?: string
  onOpen?: (menu: HTMLElement) => void; children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const menuId = useId()
  useLayoutEffect(() => { if (open && list.current) onOpen?.(list.current) }, [open, onOpen])
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  const close = () => setOpen(false)
  return <div className={className} ref={root}
    onKeyDown={(event) => {
      if (event.key !== 'Escape' || !open) return
      event.stopPropagation(); close()
      root.current?.querySelector<HTMLElement>('button')?.focus()
    }}
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) close() }}>
    <Button variant="text" {...button} aria-haspopup="menu" aria-expanded={open} aria-controls={menuId} onClick={() => setOpen((value) => !value)}>{label}</Button>
    {open && <div id={menuId} ref={list} role="menu" className={styles.menuList}>{children(close)}</div>}
  </div>
}
