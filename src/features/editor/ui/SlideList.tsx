import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { SlideBackground } from '../../../entities/presentation/SlideBackground.tsx'
import type { Presentation, Slide } from '../../../entities/presentation/schema.ts'
import { ApiError, TransportError } from '../../../shared/api/client.ts'
import type { SlideViewer } from '../../../shared/lib/shellContext.ts'
import { Button } from '../../../shared/ui/Button.tsx'
import { Modal } from '../../../shared/ui/Modal.tsx'
import { errorMessage } from '../../../shared/ui/errorMessage.ts'
import { slideName } from '../describe.ts'
import type { EditorSession } from '../session.ts'
import styles from './SlideEditor.module.css'

type Props = {
  session: EditorSession
  canvas: Presentation['canvas']
  slides: Slide[]
  index: number
  base: string
  viewers: SlideViewer[]
  online: boolean
  // 내가 지우는 슬라이드를 먼저 알려 다른 팀원이 지운 것과 구분한다
  onRemove: (id: string) => void
}

const failText = (error: unknown) =>
  error instanceof ApiError || error instanceof TransportError ? errorMessage(error)
    : error instanceof Error ? error.message : '처리하지 못했어요. 다시 시도해 주세요'

// 슬라이드 목록과 추가, 복제, 삭제, 순서 바꾸기. 좁은 화면에서는 가로 줄로 보인다
export function SlideList({ session, canvas, slides, index, base, viewers, online, onRemove }: Props) {
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>()
  // 삭제 확인 대상. 창을 연 뒤 보던 슬라이드가 바뀌어도 처음 고른 슬라이드만 지운다
  const [confirming, setConfirming] = useState<string>()
  const [drag, setDrag] = useState<{ id: string; over?: number }>()
  const current = slides[index]
  const blocked = busy || !online
  const target = slides.findIndex((slide) => slide.id === confirming)
  // 확인하는 사이 다른 팀원이 그 슬라이드를 지웠으면 창을 닫고 알린다
  if (confirming && target < 0) {
    setConfirming(undefined)
    setNotice({ text: '지우려던 슬라이드를 다른 팀원이 먼저 지워 삭제를 멈췄어요', error: true })
  }

  function run(work: () => Promise<string | void>, done?: string) {
    if (blocked) return
    setBusy(true)
    setNotice(undefined)
    work()
      .then((id) => {
        if (id) navigate(`${base}/${id}`)
        if (done) setNotice({ text: done })
      })
      .catch((error: unknown) => setNotice({ text: failText(error), error: true }))
      .finally(() => setBusy(false))
  }

  const move = (id: string, to: number) =>
    run(() => session.moveSlide(id, to), `${Math.max(1, Math.min(to + 1, slides.length))}번째로 옮겼어요`)

  return (
    <>
      <div className={styles.slideActions} role="group" aria-label="슬라이드 목록 편집">
        <Button variant="secondary" aria-disabled={blocked} onClick={() => run(() => session.createSlide(current.id))}>
          슬라이드 추가
        </Button>
        <Button variant="text" aria-disabled={blocked} aria-label="현재 슬라이드 복제"
          onClick={() => run(() => session.createSlide(current.id, current.id))}>복제</Button>
        <Button variant="dangerText" aria-disabled={blocked || slides.length <= 1} aria-label="현재 슬라이드 삭제"
          onClick={() => { if (!blocked && slides.length > 1) setConfirming(current.id) }}>삭제</Button>
        <Button variant="text" aria-disabled={blocked || index === 0} aria-label="현재 슬라이드를 앞으로"
          onClick={() => move(current.id, index - 1)}>앞으로</Button>
        <Button variant="text" aria-disabled={blocked || index === slides.length - 1} aria-label="현재 슬라이드를 뒤로"
          onClick={() => move(current.id, index + 1)}>뒤로</Button>
      </div>
      {notice && <p className={notice.error ? styles.listError : styles.listStatus} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
      <ol>
        {slides.map((candidate, position) => {
          const from = drag ? slides.findIndex((slide) => slide.id === drag.id) : -1
          return (
            <li key={candidate.id}
              draggable={!blocked}
              data-drop={drag?.over === position && from !== position ? 'true' : undefined}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData('text/plain', candidate.id)
                setDrag({ id: candidate.id })
              }}
              onDragOver={(event) => {
                if (!drag) return
                event.preventDefault()
                if (drag.over !== position) setDrag({ ...drag, over: position })
              }}
              onDrop={(event) => {
                event.preventDefault()
                if (drag && from !== position) move(drag.id, position)
                setDrag(undefined)
              }}
              onDragEnd={() => setDrag(undefined)}
            >
              <Link to={`${base}/${candidate.id}`} aria-current={candidate.id === current.id ? 'page' : undefined}>
                <span className={styles.slideSwatch} aria-hidden="true" style={{ aspectRatio: `${canvas.width} / ${canvas.height}` }}>
                  <SlideBackground background={candidate.background} width={canvas.width} height={canvas.height} />
                </span>
                <span>{slideName(candidate, position)}</span>
              </Link>
              {viewers.filter((viewer) => viewer.slideId === candidate.id).map((viewer) => (
                <span className={styles.slideViewer} key={viewer.userId} role="note" aria-label={`${viewer.name}, ${position + 1}페이지 보는 중`}>
                  <i aria-hidden="true" style={{ backgroundColor: viewer.color }} />{viewer.name}
                </span>
              ))}
            </li>
          )
        })}
      </ol>
      <Modal open={target >= 0} size="confirm" title="슬라이드를 지울까요?"
        description={`${target + 1}번 슬라이드와 그 안의 요소를 모두 지워요. 지운 뒤에는 되돌릴 수 없어요`}
        onClose={() => setConfirming(undefined)}
        footer={<>
          <Button variant="secondary" data-autofocus onClick={() => setConfirming(undefined)}>취소</Button>
          <Button variant="danger" onClick={() => {
            const id = confirming
            setConfirming(undefined)
            if (!id) return
            run(() => {
              onRemove(id)
              return session.deleteSlide(id)
            }, '슬라이드를 지웠어요')
          }}>삭제</Button>
        </>} />
    </>
  )
}
