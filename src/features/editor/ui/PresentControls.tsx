import { useState } from 'react'
import type { Presentation, Slide } from '../../../entities/presentation/schema.ts'
import type { Script } from '../../../entities/presentation/script.ts'
import { Button } from '../../../shared/ui/Button.tsx'
import { ElementMenu } from './ElementMenu.tsx'
import type { MenuAction } from './ElementMenu.tsx'
import { PresentationView } from './PresentationView.tsx'
import { PrintSheet } from './PrintSheet.tsx'

// 머리 줄의 발표하기 메뉴. 처음부터나 지금 슬라이드부터 발표하고 인쇄를 연다
export function PresentControls({ canvas, slides, currentId, script }: {
  canvas: Presentation['canvas']
  slides: Slide[]
  currentId: string
  script?: Script
}) {
  const [menu, setMenu] = useState<{ x: number; y: number; back: HTMLElement }>()
  const [present, setPresent] = useState<string>()
  const [printing, setPrinting] = useState(false)
  const [opener, setOpener] = useState<HTMLElement | null>(null)

  const start = (id: string) => () => { setOpener(menu?.back ?? null); setPresent(id) }
  const actions: MenuAction[] = [
    { label: '처음부터 발표', disabled: slides.length === 0, run: start(slides[0]?.id) },
    { label: '지금 슬라이드부터 발표', disabled: slides.length === 0, run: start(currentId) },
    { label: '인쇄', disabled: slides.length === 0, run: () => setPrinting(true) },
  ]

  return <>
    <Button variant="secondary" aria-haspopup="menu" aria-expanded={Boolean(menu)}
      onClick={(event) => {
        const box = event.currentTarget.getBoundingClientRect()
        setMenu({ x: box.left, y: box.bottom + 4, back: event.currentTarget })
      }}>발표하기</Button>
    {menu && <ElementMenu at={menu} label="발표하기" actions={actions}
      onClose={(back) => { if (back) menu.back.focus(); setMenu(undefined) }} />}
    {present && <PresentationView canvas={canvas} slides={slides} startId={present} scripts={script?.slides}
      onExit={() => { setPresent(undefined); requestAnimationFrame(() => opener?.focus()) }} />}
    {printing && <PrintSheet canvas={canvas} slides={slides} onDone={() => setPrinting(false)} />}
  </>
}
