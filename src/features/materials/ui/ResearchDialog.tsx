import { useEffect, useId, useRef, useState } from 'react'
import { TransportError } from '../../../shared/api/client.ts'
import { Button } from '../../../shared/ui/Button.tsx'
import { Field } from '../../../shared/ui/Field.tsx'
import { Modal } from '../../../shared/ui/Modal.tsx'
import { RequestError } from '../../../shared/ui/RequestError.tsx'
import type { Project } from '../../../entities/project/model.ts'
import { materialsApi } from '../../../entities/material/api.ts'
import { isAccessLoss, isUncertain } from '../../../entities/material/errors.ts'
import { limits } from '../../../entities/material/model.ts'
import type { Job, Material } from '../../../entities/material/model.ts'
import { researchApi, researchResultSchema, researchTopic, topicMax } from '../../../entities/material/research.ts'
import type { ResearchOperation, ResearchTarget } from '../../../entities/material/research.ts'
import Markdown from './Markdown.tsx'
import styles from './Materials.module.css'
import own from './ResearchDialog.module.css'

const running = (job?: Job) => job?.status === 'queued' || job?.status === 'running'
const operationLabels = { append: '내용 추가', revise: '내용 수정', organize: '내용 정리' } as const
const operations = Object.keys(operationLabels) as ResearchOperation[]

export function ResearchDialog({ project, material, initialOperation = 'new', initialJob, onClose, onDone, onDirtyChange, onError }: {
  project: Project; material?: Material; initialOperation?: ResearchOperation | 'new'; initialJob?: Job
  onClose: () => void; onDone: (material: Material) => void
  onDirtyChange: (dirty: boolean) => void; onError: (reason: unknown) => void
}) {
  const [job, setJob] = useState(initialJob)
  const [topic, setTopic] = useState(initialJob ? researchTopic(initialJob) : '')
  const [operation, setOperation] = useState(initialJob?.research?.operation ?? initialOperation)
  const [title, setTitle] = useState(initialJob ? researchTopic(initialJob).slice(0, limits.title) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const [pollError, setPollError] = useState<unknown>()
  const [poll, setPoll] = useState(0)
  const [confirmClose, setConfirmClose] = useState(false)
  const startRetry = useRef<{ key: string; intent: string; target?: ResearchTarget } | null>(null)
  const lock = useRef(false)
  const topicId = useId()
  const metadata = job?.research
  const targetId = initialJob ? initialJob.research?.materialId : material?.id
  const targetTitle = initialJob ? initialJob.research?.materialTitle : material?.title
  const targeted = operation !== 'new'
  const parsed = job?.status === 'succeeded' ? researchResultSchema.safeParse(job.resultRef) : undefined
  const result = parsed?.success ? parsed.data : undefined
  const dirty = !job && !!topic.trim()
  useEffect(() => { onDirtyChange(dirty) }, [dirty, onDirtyChange])
  useEffect(() => () => onDirtyChange(false), [onDirtyChange])

  const pollId = running(job) ? job?.id : undefined
  useEffect(() => {
    if (!pollId) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function check() {
      let delay = 2000
      try {
        const latest = await materialsApi.job(pollId!, controller.signal)
        if (controller.signal.aborted) return
        setPollError(undefined)
        setJob(current => current?.id === latest.id && running(current)
          && !(current?.cancelRequestedAt && !latest.cancelRequestedAt && running(latest)) ? latest : current)
        if (!running(latest)) return
      } catch (reason) {
        if (controller.signal.aborted) return
        onError(reason); setPollError(reason)
        if (isAccessLoss(reason)) return
        delay = 4000
      }
      timer = setTimeout(() => void check(), delay)
    }
    timer = setTimeout(() => void check(), 1000)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [pollId, poll, onError])

  async function guarded(work: () => Promise<void>) {
    if (lock.current) return
    lock.current = true; setBusy(true); setError(undefined)
    try { await work() } catch (reason) { onError(reason); setError(reason) } finally { lock.current = false; setBusy(false) }
  }

  const start = () => guarded(async () => {
    const value = topic.trim()
    if (!value || (targeted && !targetId)) return
    const intent = JSON.stringify([value, targetId, operation])
    try {
      if (startRetry.current?.intent !== intent) {
        let target: ResearchTarget | undefined
        if (targetId && operation !== 'new') {
          const current = await materialsApi.get(targetId)
          if (!current.currentRevision || current.status !== 'ready') {
            setError('조사할 수 있는 최신 자료를 찾지 못했어요. 자료 상태를 확인해 주세요.')
            return
          }
          target = { materialId: targetId, operation, expectedVersion: current.version }
          if (current.kind === 'memo') {
            const { researchMemoBaseline, MemoResearchConflict } = await import('../researchMemo.ts')
            try { Object.assign(target, await researchMemoBaseline(targetId, current.currentRevision.id)) }
            catch (reason) {
              if (reason instanceof MemoResearchConflict) { setError(reason.message); return }
              throw reason
            }
          }
        }
        startRetry.current = { key: crypto.randomUUID(), intent, target }
      }
      const queued = await researchApi.start(project.id, value, startRetry.current.key, startRetry.current.target)
      if (queued.type !== 'material_research') throw new TransportError('invalid_response')
      startRetry.current = null
      setTitle(value.slice(0, limits.title)); setPollError(undefined); setJob(queued)
    } catch (reason) {
      if (!isUncertain(reason)) startRetry.current = null
      throw reason
    }
  })

  const save = () => guarded(async () => {
    if (!job || !result) return
    if (metadata?.appliedMaterialId) {
      onDone(await materialsApi.get(metadata.appliedMaterialId))
      return
    }
    if (targeted) return
    const applied = await researchApi.apply(project.id, job.id, { title: title.trim() })
    onDone(applied.material)
  })
  function again() {
    setJob(undefined); setError(undefined); setPollError(undefined)
  }
  const atTopic = !job
  useEffect(() => { if (atTopic) document.getElementById(topicId)?.focus() }, [atTopic, topicId])
  function requestClose() {
    if (busy) return
    if (dirty) setConfirmClose(true); else onClose()
  }

  const failed = job?.status === 'failed' || job?.status === 'canceled'
  const footer = job?.status === 'succeeded'
    ? <><Button variant="secondary" disabled={busy} onClick={again}>새로 조사</Button>
      {result && (!targeted || metadata?.appliedMaterialId) && <Button loading={busy} disabled={!targeted && !metadata?.appliedMaterialId && !title.trim()} onClick={() => void save()}>
        {metadata?.appliedMaterialId ? '반영한 자료 열기' : '자료로 추가'}</Button>}</>
    : running(job)
      ? <><Button variant="secondary" disabled={busy || !!job?.cancelRequestedAt} onClick={() => void guarded(async () => {
        if (job) setJob(await materialsApi.cancelJob(job.id))
      })}>{job?.cancelRequestedAt ? '취소 요청 중' : '조사 취소'}</Button>
        <Button onClick={requestClose} disabled={busy}>창 닫기</Button></>
      : failed
        ? <><Button variant="secondary" disabled={busy} onClick={again}>주제 바꾸기</Button>
          <Button loading={busy} disabled={!topic.trim()} onClick={() => void start()}>다시 조사</Button></>
        : <><Button variant="secondary" disabled={busy} onClick={requestClose}>취소</Button>
          <Button loading={busy} disabled={!topic.trim()} onClick={() => void start()}>조사 시작</Button></>

  return <>
    <Modal open size="form" title="AI 자료 조사" description={project.name} onClose={requestClose} footer={footer}>
      {!job && <div className={styles.form}>
        {targetId && <label className={own.mode}>조사 결과 사용 방법
          <select value={operation} disabled={busy} onChange={event => setOperation(event.target.value as typeof operation)}>
            <option value="new">새 자료 만들기</option>
            {operations.map(value => <option key={value} value={value}>{targetTitle}에 {operationLabels[value]}</option>)}
          </select>
        </label>}
        <Field id={topicId} data-autofocus label="조사할 주제" placeholder="예: 배열과 연결 리스트의 삽입 비용을 예시로 비교"
          maxLength={topicMax} value={topic} disabled={busy} onChange={event => setTopic(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) void start() }} />
        <p className={styles.guide}>{targeted
          ? `선택한 자료의 내용과 요청을 AI에 보내요. 조사가 끝나면 결과를 ${(metadata?.materialKind ?? material?.kind) === 'memo' ? '메모 본문' : '원본에 딸린 팀 메모'}에 자동으로 반영해요.`
          : '입력한 주제로 웹에서 자료를 찾아 출처와 함께 정리해요.'}</p>
      </div>}
      {job && <p className={own.heading}>{researchTopic(job) || topic || '자료 조사'}{targeted && targetTitle && ` · ${targetTitle}에 ${operationLabels[operation]}`}</p>}
      {running(job) && <div className={styles.form}>
        <p role="status" className={own.progress}>{job?.status === 'queued' ? '조사를 준비하고 있어요' : '웹에서 자료를 찾고 정리하는 중이에요'}</p>
        <p className={styles.guide}>창을 닫아도 조사는 계속돼요. 자료조사 현황에서 진행 상태와 결과를 다시 볼 수 있어요.</p>
        <RequestError error={pollError} action={<Button variant="text" onClick={() => setPoll(value => value + 1)}>상태 다시 확인</Button>} />
      </div>}
      {failed && <p role="alert">{job?.status === 'canceled' ? '조사를 취소했어요.' : job?.error?.message ?? '자료를 조사하지 못했어요.'}</p>}
      {parsed && !parsed.success && <p role="alert">조사 결과의 형식을 읽을 수 없어요.</p>}
      {result && <div className={styles.form}>
        <p className={own.label}>{metadata?.applicationConflict ? '조사 중 자료가 변경되어 반영하지 않았어요. 아래 결과를 확인하거나 최신 자료로 새로 조사하세요.'
          : metadata?.appliedMaterialId ? '팀 자료에 반영한 결과예요.' : targeted ? '조사 결과를 확인하세요.'
          : '출처에서 사실을 확인한 뒤 자료로 추가하세요.'}</p>
        <div className={own.result}><Markdown>{result.markdown}</Markdown></div>
        <section aria-labelledby="research-sources">
          <h3 id="research-sources" className={own.heading}>출처 {result.sources.length}개</h3>
          <ol className={own.sources}>{result.sources.map(source => <li key={source.url}>
            <a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a>
          </li>)}</ol>
        </section>
        {!targeted && !metadata?.appliedMaterialId && <Field label="자료 이름" maxLength={limits.title} value={title} disabled={busy} onChange={event => setTitle(event.target.value)} />}
      </div>}
      {typeof error === 'string' ? <p role="alert">{error}</p> : <RequestError error={error} />}
    </Modal>
    <Modal open={confirmClose} size="dialog" onClose={() => setConfirmClose(false)} title="입력한 주제를 닫을까요?" description="시작하지 않은 조사 요청은 저장되지 않아요."
      footer={<><Button onClick={() => setConfirmClose(false)} data-autofocus>계속 작성</Button>
        <Button variant="secondary" onClick={onClose}>닫기</Button></>} />
  </>
}
