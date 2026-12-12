import { useRef, useState } from 'react'
import { Button } from '../../../shared/ui/Button.tsx'
import { RequestError } from '../../../shared/ui/RequestError.tsx'
import { materialsApi } from '../../../entities/material/api.ts'
import type { Material } from '../../../entities/material/model.ts'
import styles from './Materials.module.css'

export function MaterialJob({ material, onChanged, onError }: {
  material: Material; onChanged: (material: Material) => void; onError: (reason: unknown) => void
}) {
  const lock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [requested, setRequested] = useState(false)
  const [error, setError] = useState<unknown>()
  const job = material.job
  if (!job || material.status !== 'processing') return null
  const canceling = requested || Boolean(job.cancelRequestedAt)
  const queued = job.status === 'queued'
  const link = material.kind === 'link'
  const activity = link ? '웹페이지 본문을 가져오고 있어요.' : material.source.mimeType === 'application/pdf' ? 'PDF 본문을 추출하고 있어요.' : '첨부한 파일을 확인하고 있어요.'
  const status = canceling ? '취소 요청을 확인하고 있어요' : queued ? (link ? '본문 읽기 대기 중' : '분석 대기 중') : activity

  async function check() {
    onChanged(await materialsApi.get(material.id))
  }
  async function cancel() {
    if (!job || lock.current || canceling) return
    lock.current = true; setBusy(true); setError(undefined)
    try {
      const result = await materialsApi.cancelJob(job.id)
      setRequested(Boolean(result.cancelRequestedAt) || result.status === 'canceled')
      await check()
    } catch (reason) {
      setError(reason); onError(reason)
      // 응답이 끊겼어도 취소가 반영됐을 수 있다
      try {
        const result = await materialsApi.job(job.id)
        if (result.cancelRequestedAt || result.status === 'canceled') {
          setRequested(true); setError(undefined); await check()
        }
      } catch (latest) { onError(latest) }
    } finally { lock.current = false; setBusy(false) }
  }
  return <div className={styles.job}>
    <div className={styles.jobBar}>
      <div className={styles.jobStatus} role="status">
        <p>{status}</p>
        {!queued && !canceling && job.progress > 0 && <span>{job.progress}%</span>}
      </div>
      {/* ponytail: 작업 응답에 요청자가 없어 소유자와 자료를 추가한 사람에게만 보인다. 다른 팀원이 다시 시도한 작업은 요청자가 계약에 생기면 맞춘다 */}
      {material.canDelete && <Button variant="secondary" loading={busy} aria-disabled={canceling} onClick={() => void cancel()}>{link ? '읽기 취소' : '분석 취소'}</Button>}
    </div>
    <RequestError error={error} />
  </div>
}
