import { useEffect, useState } from 'react'
import { Button } from '../../../shared/ui/Button.tsx'
import { Modal } from '../../../shared/ui/Modal.tsx'
import { RequestError } from '../../../shared/ui/RequestError.tsx'
import { formatWhen } from '../../../entities/material/model.ts'
import type { Job } from '../../../entities/material/model.ts'
import { researchApi, researchTopic } from '../../../entities/material/research.ts'
import styles from './ResearchDialog.module.css'

const statuses: Record<Job['status'], string> = {
  queued: '대기 중', running: '조사 중', succeeded: '완료', failed: '실패', canceled: '취소됨',
}

export function ResearchHistory({ projectId, onOpen, onClose, onError }: {
  projectId: string; onOpen: (job: Job) => void; onClose: () => void; onError: (reason: unknown) => void
}) {
  const [cursors, setCursors] = useState<string[]>([])
  const cursor = cursors.at(-1)
  const [page, setPage] = useState<{ items: Job[]; nextCursor: string | null; cursor?: string }>()
  const [error, setError] = useState<unknown>()
  const [retry, setRetry] = useState(0)
  const visible = page?.cursor === cursor ? page : undefined

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      try {
        const next = await researchApi.list(projectId, cursor, controller.signal)
        if (controller.signal.aborted) return
        setPage({ ...next, cursor }); setError(undefined)
      } catch (reason) {
        if (controller.signal.aborted) return
        setError(reason); onError(reason)
      }
      timer = setTimeout(() => void read(), 5000)
    }
    void read()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [projectId, cursor, retry, onError])

  return <Modal open size="form" title="자료조사 현황" description="팀에서 요청한 조사와 결과를 확인하세요." onClose={onClose}>
    {!error && !visible && <p role="status">조사 목록을 불러오고 있어요.</p>}
    <RequestError error={error} action={<Button variant="text" onClick={() => setRetry(value => value + 1)}>상태 다시 확인</Button>} />
    {visible?.items.length === 0 && <p>아직 요청한 자료조사가 없어요.</p>}
    {visible && visible.items.length > 0 && <ul className={styles.history}>{visible.items.map(job => <li key={job.id}>
      <button type="button" onClick={() => onOpen(job)}><span>{researchTopic(job) || '주제 조사'}</span>
        <small>{formatWhen(job.createdAt)} · {job.research?.applicationConflict ? '원본 변경으로 미반영' : job.cancelRequestedAt && job.status === 'running' ? '취소 요청 중' : statuses[job.status]}</small></button>
    </li>)}</ul>}
    {(cursor || visible?.nextCursor) && <nav className={styles.pages} aria-label="조사 목록 페이지">
      <Button variant="secondary" disabled={!cursor} onClick={() => setCursors(items => items.slice(0, -1))}>이전</Button>
      <Button variant="secondary" disabled={!visible?.nextCursor} onClick={() => { if (visible?.nextCursor) setCursors(items => [...items, visible.nextCursor!]) }}>다음</Button>
    </nav>}
  </Modal>
}
