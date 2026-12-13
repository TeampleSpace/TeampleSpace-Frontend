import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { SlideRenderer } from '../../../entities/presentation/SlideRenderer.tsx'
import type { Presentation, Slide } from '../../../entities/presentation/schema.ts'
import type { ScriptSlide } from '../../../entities/presentation/script.ts'
import { commandOf, settle, step } from '../present.ts'
import type { Position } from '../present.ts'
import styles from './Present.module.css'

// 막대는 마우스를 움직이면 나타나고 이 시간 동안 움직임이 없으면 숨는다
const barMs = 2500

// 전체 화면 발표. 그리기는 편집 화면과 같은 SlideRenderer를 쓰고 슬라이드가 바뀌면 바로 반영한다
export function PresentationView({ canvas, slides, startId, scripts, onExit }: {
  canvas: Presentation['canvas']
  slides: Slide[]
  // 처음 보일 슬라이드
  startId?: string
  // 슬라이드별 발표 대본. 대본 기능이 꺼져 있으면 없다
  scripts?: ScriptSlide[]
  onExit: () => void
}) {
  const ids = slides.map((slide) => slide.id)
  const [at, setAt] = useState<Position & { id: string }>(() => {
    const index = Math.max(0, ids.indexOf(startId ?? ''))
    return { index, id: ids[index], ended: false }
  })
  const index = settle(ids, at.id, at.index)
  // 보던 슬라이드가 지워졌으면 옮긴 자리를 기억한다
  if (ids[index] !== at.id) setAt({ ...at, index, id: ids[index] })
  const slide = slides[index]
  const [size, setSize] = useState({ width: window.innerWidth, height: window.innerHeight })
  const [bar, setBar] = useState(false)
  const [notes, setNotes] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const timer = useRef<number>(undefined)
  const leave = useEffectEvent(() => onExit())

  const entry = scripts?.find((item) => item.slideId === slide?.id)
  const hasNotes = !!entry && (entry.keywords.length > 0 || !!entry.transition)

  function go(move: 'next' | 'prev' | 'first' | 'last') {
    const next = step({ index, ended: at.ended }, move, slides.length)
    if (next === 'exit') return onExit()
    setAt({ ...next, id: ids[next.index] })
  }
  const goNow = useEffectEvent(go)

  // 전체 화면으로 들어간다. 막히면 화면을 덮는 층으로 둔다. 브라우저가 전체 화면을 끝내면 발표도 끝낸다
  useEffect(() => {
    const element = root.current
    void element?.requestFullscreen?.().catch(() => {})
    element?.focus()
    const onChange = () => { if (!document.fullscreenElement) leave() }
    document.addEventListener('fullscreenchange', onChange)
    const onResize = () => setSize({ width: window.innerWidth, height: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      window.removeEventListener('resize', onResize)
      window.clearTimeout(timer.current)
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    }
  }, [])

  // 편집기 단축키보다 먼저 받아 발표 키로만 쓴다
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
      const command = commandOf(event.key)
      if (!command) return
      // 막대의 단추를 Enter나 Space로 누르는 동작은 단추에 맡긴다
      if ((event.key === 'Enter' || event.key === ' ') && event.target instanceof HTMLButtonElement) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (command === 'exit') return leave()
      if (command === 'notes') return setNotes((shown) => !shown)
      goNow(command)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  function reveal() {
    setBar(true)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setBar(false), barMs)
  }

  const scale = Math.min(size.width / canvas.width, size.height / canvas.height)

  return createPortal(
    <div ref={root} className={styles.stage} tabIndex={-1} role="dialog" aria-modal="true" aria-label="발표 화면"
      onPointerMove={reveal} onClick={() => go('next')}>
      {at.ended || !slide ? (
        <p className={styles.end}>발표가 끝났어요. 한 번 더 넘기면 편집기로 돌아가요</p>
      ) : (
        <>
          <div className={styles.slide} aria-label={`${index + 1}번 슬라이드`} role="img">
            <SlideRenderer canvas={canvas} slide={slide} scale={scale} />
          </div>
          {notes && hasNotes && (
            <div className={styles.notes} role="region" aria-label="발표 대본" onClick={(event) => event.stopPropagation()}>
              {entry.keywords.length > 0 && <ul>{entry.keywords.map((keyword, position) => <li key={position}>{keyword}</li>)}</ul>}
              {entry.transition && <p>{entry.transition}</p>}
            </div>
          )}
        </>
      )}
      <div className={styles.bar} data-visible={bar} onClick={(event) => event.stopPropagation()}
        onFocus={() => setBar(true)} onBlur={reveal}>
        <button type="button" onClick={() => go('prev')}>이전</button>
        <span role="status">{at.ended ? '끝' : `${index + 1} / ${slides.length}`}</span>
        <button type="button" onClick={() => go('next')}>다음</button>
        {hasNotes && <button type="button" aria-pressed={notes} onClick={() => setNotes((shown) => !shown)}>대본</button>}
        <button type="button" onClick={onExit}>끝내기</button>
      </div>
    </div>,
    document.body,
  )
}
