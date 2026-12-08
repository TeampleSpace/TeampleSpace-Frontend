import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Button } from '../../../shared/ui/Button.tsx'
import { RequestError } from '../../../shared/ui/RequestError.tsx'
import { TransportError } from '../../../shared/api/client.ts'
import { useSession } from '../../../entities/session/sessionContext.ts'
import { materialsApi } from '../../../entities/material/api.ts'
import { isAccessLoss, isUncertain } from '../../../entities/material/errors.ts'
import { formatWhen, limits } from '../../../entities/material/model.ts'
import type { Job, Material } from '../../../entities/material/model.ts'
import { parseResearchResult, researchApi, researchTopic, topicMax } from '../../../entities/material/research.ts'
import Markdown from './Markdown.tsx'
import styles from './ResearchChat.module.css'

const running = (job: Job) => job.status === 'queued' || job.status === 'running'
const operationLabels = { append: '내용 추가', revise: '내용 수정', organize: '내용 정리' } as const

// AI 탭의 조사 대화. 대화는 팀원 모두 읽고 질문한 팀원만 이어 묻고 자료로 추가한다
export function ResearchChat({ projectId, threadId, onThread, onAdded, onOpenMaterial, onDirtyChange, onError }: {
  projectId: string; threadId: string | null; onThread: (id: string | null, sent?: boolean) => void
  onAdded: (material: Material) => void; onOpenMaterial: (id: string) => void
  onDirtyChange: (dirty: boolean) => void; onError: (reason: unknown) => void
}) {
  const me = useSession().user?.id
  const [thread, setThread] = useState<{ id: string; jobs: Job[] }>()
  const [threads, setThreads] = useState<{ items: Job[]; nextCursor: string | null }>()
  const [loadError, setLoadError] = useState<unknown>()
  const [reload, setReload] = useState(0)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<unknown>()
  const sendRetry = useRef<{ intent: string; key: string } | null>(null)
  const lock = useRef(false)
  const end = useRef<HTMLDivElement>(null)
  const inputId = useId()
  const jobs = thread?.id === threadId ? thread.jobs : undefined
  const owner = !jobs || jobs[0]?.research?.requester?.id === me
  const pending = jobs?.some(running) ?? false

  useEffect(() => { onDirtyChange(!!draft.trim()) }, [draft, onDirtyChange])
  useEffect(() => () => onDirtyChange(false), [onDirtyChange])

  // 고른 대화의 첫 조사와 이어 묻기를 읽는다. 조사 중이면 끝날 때까지 다시 읽는다
  useEffect(() => {
    if (!threadId) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      try {
        const [root, rest] = await Promise.all([materialsApi.job(threadId!, controller.signal), researchApi.thread(projectId, threadId!, controller.signal)])
        if (controller.signal.aborted) return
        const next = [root, ...rest.items.reverse()]
        setThread({ id: threadId!, jobs: next }); setLoadError(undefined)
        if (next.some(running)) timer = setTimeout(() => void read(), 2000)
      } catch (reason) {
        if (controller.signal.aborted) return
        setLoadError(reason); onError(reason)
        if (!isAccessLoss(reason)) timer = setTimeout(() => void read(), 5000)
      }
    }
    void read()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [projectId, threadId, reload, onError])

  // 대화를 고르지 않았으면 지난 대화 목록을 보여 준다
  useEffect(() => {
    if (threadId) return
    const controller = new AbortController()
    researchApi.threads(projectId, undefined, controller.signal).then((page) => {
      if (!controller.signal.aborted) { setThreads(page); setLoadError(undefined) }
    }).catch((reason) => { if (!controller.signal.aborted) { setLoadError(reason); onError(reason) } })
    return () => controller.abort()
  }, [projectId, threadId, reload, onError])

  const count = jobs?.length ?? 0
  const lastStatus = jobs?.at(-1)?.status
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }) }, [count, lastStatus])

  const guarded = useCallback(async (name: string, work: () => Promise<void>) => {
    if (lock.current) return
    lock.current = true; setBusy(name); setError(undefined)
    try { await work() } catch (reason) { setError(reason); onError(reason) } finally { lock.current = false; setBusy(null) }
  }, [onError])

  // 앞선 답변이 있으면 이어 묻고 없으면 새 대화를 연다
  const followUp = owner ? jobs?.findLast(job => job.status === 'succeeded' && (job.research?.operation ?? 'new') === 'new') : undefined
  const send = () => guarded('send', async () => {
    const topic = draft.trim()
    if (!topic || pending) return
    const intent = JSON.stringify([topic, followUp?.id])
    if (sendRetry.current?.intent !== intent) sendRetry.current = { intent, key: crypto.randomUUID() }
    try {
      const queued = await researchApi.start(projectId, topic, sendRetry.current.key, followUp ? { followUpJobId: followUp.id } : undefined)
      if (queued.type !== 'material_research') throw new TransportError('invalid_response')
      sendRetry.current = null
      setDraft('')
      const root = queued.research?.threadId ?? queued.id
      if (followUp && threadId === root) setThread(current => current?.id === root ? { id: root, jobs: [...current.jobs, queued] } : current)
      onDirtyChange(false)
      if (root !== threadId) onThread(root, true); else setReload(value => value + 1)
    } catch (reason) {
      if (!isUncertain(reason)) sendRetry.current = null
      throw reason
    }
  })

  const add = (job: Job) => guarded(job.id, async () => {
    const applied = await researchApi.apply(projectId, job.id, { title: researchTopic(job).slice(0, limits.title) || '자료 조사' })
    setThread(current => current && { ...current, jobs: current.jobs.map(item => item.id === job.id && item.research
      ? { ...item, research: { ...item.research, appliedMaterialId: applied.material.id } } : item) })
    onAdded(applied.material)
  })
  // 지난 대화는 30개씩 이어 붙인다
  const more = () => guarded('more', async () => {
    if (!threads?.nextCursor) return
    const page = await researchApi.threads(projectId, threads.nextCursor)
    setThreads(current => current && { nextCursor: page.nextCursor,
      items: [...current.items, ...page.items.filter(item => !current.items.some(old => old.id === item.id))] })
  })
  const cancel = (job: Job) => guarded(job.id, async () => {
    await materialsApi.cancelJob(job.id)
    setReload(value => value + 1)
  })

  const author = jobs?.[0]?.research?.requester
  const header = <div className={styles.header}>
    <div>
      <h2>AI 자료 조사</h2>
      <p>{threadId && author ? (owner ? '내 대화예요. 결과를 보고 이어서 물어보세요.' : `${author.name} 님의 대화예요. 읽기만 할 수 있어요.`)
        : '궁금한 주제를 물어보면 웹에서 찾아 출처와 함께 정리해요.'}</p>
    </div>
    {threadId && <div className={styles.headerActions}>
      <Button variant="secondary" onClick={() => onThread(null)}>대화 목록</Button>
    </div>}
  </div>

  const composer = owner && <form className={styles.composer} onSubmit={(event) => { event.preventDefault(); void send() }}>
    <label htmlFor={inputId} className={styles.hidden}>{followUp ? '이어서 물어보기' : '조사할 주제'}</label>
    <textarea id={inputId} rows={2} maxLength={topicMax} value={draft} disabled={busy === 'send'}
      placeholder={followUp ? '예: 두 번째 내용을 사례와 함께 더 자세히 알려 줘' : '예: 배열과 연결 리스트의 삽입 비용을 예시로 비교'}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send() }
      }} />
    <Button type="submit" loading={busy === 'send'} disabled={!draft.trim() || pending}>{followUp ? '이어 묻기' : '조사 시작'}</Button>
  </form>

  if (!threadId) return <section className={styles.chat} aria-label="AI 자료 조사">
    {header}
    <div className={styles.threads}>
      <h3>지난 대화</h3>
      <RequestError error={loadError} action={<Button variant="text" onClick={() => setReload(value => value + 1)}>다시 불러오기</Button>} />
      {!threads && !loadError && <p role="status">대화를 불러오고 있어요.</p>}
      {threads?.items.length === 0 && <p className={styles.note}>아직 대화가 없어요. 아래에 주제를 입력해 시작하세요.</p>}
      {threads && threads.items.length > 0 && <ul>{threads.items.map(job => <li key={job.id}>
        <button type="button" onClick={() => onThread(job.id)}>
          <span>{researchTopic(job) || '주제 조사'}</span>
          <small>{job.research?.requester?.id === me ? '내 대화' : `${job.research?.requester?.name ?? '팀원'} 님`} · {formatWhen(job.createdAt)}</small>
        </button>
      </li>)}</ul>}
      {threads?.nextCursor && <Button variant="secondary" loading={busy === 'more'} onClick={() => void more()}>지난 대화 더 보기</Button>}
    </div>
    <RequestError error={error} />
    {composer}
  </section>

  return <section className={styles.chat} aria-label="AI 자료 조사">
    {header}
    <div className={styles.log} role="log" aria-live="polite">
      {!jobs && !loadError && <p role="status">대화를 불러오고 있어요.</p>}
      <RequestError error={loadError} action={<Button variant="text" onClick={() => setReload(value => value + 1)}>다시 불러오기</Button>} />
      {jobs?.map(job => <Turn key={job.id} job={job} mine={job.research?.requester?.id === me} busy={busy === job.id}
        onAdd={() => void add(job)} onCancel={() => void cancel(job)} onOpen={onOpenMaterial} />)}
      <div ref={end} />
    </div>
    <RequestError error={error} />
    {owner && pending && <p className={styles.note}>조사가 끝나면 이어서 물어볼 수 있어요.</p>}
    {composer}
  </section>
}

function Turn({ job, mine, busy, onAdd, onCancel, onOpen }: {
  job: Job; mine: boolean; busy: boolean; onAdd: () => void; onCancel: () => void; onOpen: (id: string) => void
}) {
  const research = job.research
  const operation = research?.operation ?? 'new'
  const parsed = job.status === 'succeeded' ? parseResearchResult(job) : undefined
  const result = parsed?.success ? parsed.data : undefined
  return <>
    <div className={styles.question}>
      <p>{researchTopic(job)}</p>
      <small>{research?.requester?.name ?? '팀원'} · {formatWhen(job.createdAt)}
        {operation !== 'new' && research?.materialTitle && ` · ${research.materialTitle}에 ${operationLabels[operation]}`}</small>
    </div>
    <div className={styles.answer}>
      {running(job) && <div className={styles.progress}>
        <p role="status">{job.cancelRequestedAt ? '조사를 취소하고 있어요' : job.status === 'queued' ? '조사를 준비하고 있어요' : '웹에서 자료를 찾고 정리하는 중이에요'}</p>
        {mine && <Button variant="text" loading={busy} disabled={!!job.cancelRequestedAt} onClick={onCancel}>조사 취소</Button>}
      </div>}
      {job.status === 'failed' && <p role="alert">{job.error?.message ?? '자료를 조사하지 못했어요.'} 같은 질문을 다시 보내 보세요.</p>}
      {job.status === 'canceled' && <p>조사를 취소했어요.</p>}
      {parsed && !parsed.success && <p role="alert">조사 결과의 형식을 읽을 수 없어요.</p>}
      {result && <>
        <div className={styles.markdown}><Markdown>{result.markdown}</Markdown></div>
        <p className={styles.sourcesTitle}>출처 {result.sources.length}개</p>
        <ol className={styles.sources}>{result.sources.map(source => <li key={source.url}>
          <a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a>
        </li>)}</ol>
        {research?.applicationConflict
          ? <p className={styles.note}>선택한 자료가 먼저 바뀌어 결과를 자동으로 반영하지 못했어요.</p>
          : research?.appliedMaterialId
            ? <div className={styles.offer}><p>{operation === 'new' ? '자료로 추가했어요.' : '선택한 자료에 반영했어요.'}</p>
              <Button variant="secondary" onClick={() => onOpen(research.appliedMaterialId!)}>자료 열기</Button></div>
            : operation === 'new' && mine && <div className={styles.offer}><p>이 내용을 자료로 추가할까요?</p>
              <Button loading={busy} onClick={onAdd}>자료로 추가</Button></div>}
      </>}
    </div>
  </>
}
