import { useCallback, useRef, useState } from 'react'
import { Button } from '../../../shared/ui/Button.tsx'
import { Modal } from '../../../shared/ui/Modal.tsx'
import type { ResearchQuote } from '../../../entities/material/research.ts'
import { ResearchChat } from './ResearchChat.tsx'
import styles from './Materials.module.css'

type Leave = 'close' | { to: string | null }

// 문서에서 고른 글을 인용해 묻는 창. 보내지 않은 질문이 있으면 닫거나 다른 대화로 옮기기 전에 확인한다
export function AskDialog({ projectId, quote: picked, onClose, onAdded, onOpenMaterial, onDirtyChange, onError }: {
  projectId: string; quote: ResearchQuote; onClose: () => void; onAdded: () => void; onOpenMaterial: (id: string) => void
  onDirtyChange: (dirty: boolean) => void; onError: (reason: unknown) => void
}) {
  const [threadId, setThreadId] = useState<string | null>(null)
  // 지우거나 보낸 인용은 다른 대화를 열어도 다시 붙이지 않는다
  const [quote, setQuote] = useState<ResearchQuote | undefined>(picked)
  // 그리기를 기다리지 않고 바로 누른 이동에도 쓰던 질문을 알도록 참조로 둔다
  const dirty = useRef(false)
  const [leaving, setLeaving] = useState<Leave>()
  const changeDirty = useCallback((value: boolean) => { dirty.current = value; onDirtyChange(value) }, [onDirtyChange])
  const leave = (to: Leave) => { if (to === 'close') onClose(); else setThreadId(to.to) }
  const ask = (to: Leave) => { if (dirty.current) setLeaving(to); else leave(to) }
  // 확인 창을 먼저 닫아야 포커스가 돌아갈 곳을 잃지 않는다
  const discard = (to: Leave) => { setLeaving(undefined); requestAnimationFrame(() => leave(to)) }

  return <>
    <Modal open title="AI에게 묻기" size="viewer" onClose={() => ask('close')}>
      <div className={styles.askChat}>
        <ResearchChat key={threadId ?? ''} projectId={projectId} threadId={threadId} quote={quote} onError={onError} onDirtyChange={changeDirty}
          onQuoteClear={() => setQuote(undefined)}
          onThread={(id, sent) => { if (sent) setThreadId(id); else ask({ to: id }) }}
          onAdded={onAdded} onOpenMaterial={onOpenMaterial} />
      </div>
    </Modal>
    {/* 대화를 옮길 때는 조사 탭의 미저장 확인과 같은 말을 쓴다. 닫힐 때 제목이 바뀌어 보이지 않게 창째로 뺀다 */}
    {leaving && <Modal open size="dialog" title={leaving === 'close' ? '입력한 질문을 닫을까요?' : '저장하지 않은 변경이 있어요'}
      description={leaving === 'close' ? '보내지 않은 질문은 저장되지 않아요.' : '이동하면 입력한 내용이 사라져요'} onClose={() => setLeaving(undefined)}
      footer={<><Button onClick={() => setLeaving(undefined)} data-autofocus>계속 작성</Button>
        <Button variant="secondary" onClick={() => discard(leaving)}>{leaving === 'close' ? '닫기' : '이동'}</Button></>} />}
  </>
}
