import { useEffect, useId, useRef, useState } from 'react'
import { ApiError, TransportError } from '../../../shared/api/client.ts'
import type { Capabilities } from '../../../shared/api/contract.ts'
import { saveBlob } from '../../../shared/lib/saveBlob.ts'
import { Button } from '../../../shared/ui/Button.tsx'
import { Modal } from '../../../shared/ui/Modal.tsx'
import { errorMessage } from '../../../shared/ui/errorMessage.ts'
import type { EditorSession } from '../session.ts'
import styles from './SlideEditor.module.css'

type Format = Capabilities['formats'][number]

const labels: Record<Format, string> = { pptx: 'PowerPoint (.pptx)', pdf: 'PDF (.pdf)' }
const notes: Record<Format, string[]> = {
  pptx: ['PowerPoint에 없는 글꼴은 다른 글꼴로 보일 수 있어요', '불러오지 못한 이미지는 자리 표시로 들어가요'],
  pdf: ['글꼴은 모두 Pretendard로 들어가요', '이모지와 한자처럼 Pretendard에 없는 글자는 파일에서 빠져요', '불러오지 못한 이미지는 자리 표시로 들어가요'],
}

type Failure = { text: string; retryAt?: number }

function failureOf(error: unknown): Failure {
  if (error instanceof ApiError) {
    const tooLarge = (field: string) => error.fieldErrors.some((item) => item.field === field && item.code === 'TOO_LARGE')
    if (tooLarge('images')) return { text: '이미지 크기 합이 100MB를 넘어 파일을 만들지 못했어요. 큰 이미지를 줄이거나 지운 뒤 다시 시도해 주세요' }
    if (tooLarge('presentation')) return { text: '슬라이드와 요소, 글 줄이 너무 많아 파일을 만들지 못했어요. 일부를 줄인 뒤 다시 시도해 주세요' }
    if (error.code === 'RATE_LIMITED') {
      return { text: '지금 파일을 만드는 요청이 많아요. 잠시 뒤 다시 시도해 주세요', retryAt: Date.now() + (error.retryAfterSeconds ?? 10) * 1000 }
    }
    if (error.code === 'NOT_FOUND' || error.code === 'ACCESS_DENIED') return { text: '이 발표를 내려받을 권한이 없거나 발표를 찾을 수 없어요' }
  }
  if (error instanceof ApiError || error instanceof TransportError) return { text: errorMessage(error) }
  return { text: error instanceof Error ? error.message : '파일을 만들지 못했어요. 다시 시도해 주세요' }
}

// 머리 줄의 내려받기 버튼과 진행 창. 서버가 알려 준 형식만 고를 수 있다
export function ExportButton({ session, formats, projectName }: { session: EditorSession; formats: Format[]; projectName: string }) {
  const [open, setOpen] = useState(false)
  const [chosen, setChosen] = useState<Format>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<Failure>()
  // 서버가 알려 준 다시 시도할 수 있는 시각. 창을 닫았다 열어도 지킨다
  const [retryAt, setRetryAt] = useState<number>()
  const [now, setNow] = useState(0)
  const request = useRef<AbortController>(undefined)
  const name = useId()
  const format = chosen && formats.includes(chosen) ? chosen : formats[0]

  // 화면을 떠나면 받던 요청을 끊는다
  useEffect(() => () => request.current?.abort(), [])
  // 서버가 알려 준 대기 시간이 지나야 다시 시도할 수 있다
  useEffect(() => {
    if (!retryAt) return
    const timer = window.setInterval(() => {
      const at = Date.now()
      setNow(at)
      if (at >= retryAt) setRetryAt(undefined)
    }, 500)
    return () => window.clearInterval(timer)
  }, [retryAt])
  const wait = retryAt ? Math.max(0, Math.ceil((retryAt - now) / 1000)) : 0

  if (formats.length === 0) return null

  function close() {
    // 만드는 중에 닫으면 요청을 끊는다. 다시 열어 새로 내보낼 수 있다
    request.current?.abort()
    request.current = undefined
    setBusy(false)
    setFailure(undefined)
    setOpen(false)
  }

  async function start() {
    if (request.current || wait > 0) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setFailure(undefined)
    try {
      const { blob, fileName } = await session.exportFile(format, controller.signal)
      saveBlob(blob, fileName ?? `${projectName}.${format}`)
      close()
    } catch (error) {
      if (controller.signal.aborted) return
      const next = failureOf(error)
      setNow(Date.now())
      setFailure(next)
      if (next.retryAt) setRetryAt(next.retryAt)
      request.current = undefined
      setBusy(false)
    }
  }

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>내려받기</Button>
      <Modal open={open} title="발표 자료 내려받기" size="confirm" onClose={close}
        description="저장하지 않은 수정을 먼저 저장한 뒤 지금 저장된 발표로 파일을 만들어요"
        footer={<>
          <Button variant="secondary" onClick={close}>취소</Button>
          <Button loading={busy} aria-disabled={wait > 0} onClick={() => void start()}>
            {wait > 0 ? `${wait}초 뒤 다시 시도` : failure ? '다시 시도' : '내려받기'}
          </Button>
        </>}>
        <div className={styles.export}>
          {formats.length > 1 && (
            <fieldset disabled={busy}>
              <legend>파일 형식</legend>
              {formats.map((item) => (
                <label key={item}>
                  <input type="radio" name={name} checked={format === item} onChange={() => setChosen(item)} />
                  {labels[item]}
                </label>
              ))}
            </fieldset>
          )}
          <ul aria-label="알아 둘 점">
            {notes[format].map((note) => <li key={note}>{note}</li>)}
          </ul>
          {busy && <p role="status">파일을 만들고 있어요. 이미지가 많으면 시간이 걸릴 수 있어요</p>}
          {failure && <p role="alert" className={styles.exportError}>{failure.text}</p>}
        </div>
      </Modal>
    </>
  )
}
