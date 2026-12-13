import { useEffect, useEffectEvent } from 'react'
import { createPortal } from 'react-dom'
import { SlideRenderer } from '../../../entities/presentation/SlideRenderer.tsx'
import type { Presentation, Slide } from '../../../entities/presentation/schema.ts'
import styles from './Present.module.css'

// 가로 한 쪽의 그리는 크기. A4와 레터 가로에서 모두 들어가게 둘 중 작은 쪽에 맞춘다
const pageWidth = 1056
const pageHeight = 793
const imageWaitMs = 3000

// 인쇄용 슬라이드 모음. 편집 도구 없이 슬라이드마다 한 쪽씩 그리고 그림이 준비되면 브라우저 인쇄를 연다
export function PrintSheet({ canvas, slides, onDone }: { canvas: Presentation['canvas']; slides: Slide[]; onDone: () => void }) {
  const scale = Math.min(pageWidth / canvas.width, pageHeight / canvas.height)
  // 다시 그려져도 그림 대기와 인쇄 예약이 취소되지 않게 효과는 처음 한 번만 돌린다
  const done = useEffectEvent(() => onDone())

  useEffect(() => {
    document.body.dataset.printing = 'slides'
    let cancelled = false
    const finish = () => { delete document.body.dataset.printing; done() }
    window.addEventListener('afterprint', finish, { once: true })
    const images = Array.from(document.querySelectorAll<HTMLImageElement>('[data-print-sheet] img')).filter((image) => !image.complete)
    const loaded = Promise.race([
      Promise.all(images.map((image) => new Promise<void>((resolve) => {
        image.addEventListener('load', () => resolve(), { once: true })
        image.addEventListener('error', () => resolve(), { once: true })
      }))),
      new Promise((resolve) => window.setTimeout(resolve, imageWaitMs)),
    ])
    void loaded.then(() => {
      if (cancelled) return
      // 그린 뒤 한 프레임을 기다려 인쇄 미리보기에 빈 쪽이 없게 한다
      requestAnimationFrame(() => { if (!cancelled) window.print() })
    })
    return () => {
      cancelled = true
      window.removeEventListener('afterprint', finish)
      delete document.body.dataset.printing
    }
  }, [])

  return createPortal(
    <div data-print-sheet className={styles.print} aria-hidden="true">
      {slides.map((slide) => (
        <section key={slide.id} className={styles.page}>
          <SlideRenderer canvas={canvas} slide={slide} scale={scale} />
        </section>
      ))}
    </div>,
    document.body,
  )
}
