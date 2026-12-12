import { useEffect, useId, useRef, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { Button } from '../../../shared/ui/Button.tsx'
import styles from './Materials.module.css'

// 버튼으로 여는 작은 메뉴. 바깥을 누르거나 포커스가 나가면 닫고 Esc로 닫으면 버튼으로 돌아간다
export function Menu({ label, button, className = styles.menu, children }: {
  label: ReactNode; button?: ComponentProps<typeof Button>; className?: string; children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const menuId = useId()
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
    {open && <div id={menuId} role="menu" className={styles.menuList}>{children(close)}</div>}
  </div>
}
