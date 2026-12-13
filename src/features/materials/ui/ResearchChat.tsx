import { useCallback, useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import { Button } from '../../../shared/ui/Button.tsx'
import { RequestError } from '../../../shared/ui/RequestError.tsx'
import { TransportError } from '../../../shared/api/client.ts'
import { useSession } from '../../../entities/session/sessionContext.ts'
import { materialsApi } from '../../../entities/material/api.ts'
import { isAccessLoss, isGone, isUncertain } from '../../../entities/material/errors.ts'
import { formatWhen, limits } from '../../../entities/material/model.ts'
import type { Job, Material } from '../../../entities/material/model.ts'
import { parseResearchResult, quoteMax, quoteText, researchApi, researchTopic, topicMax } from '../../../entities/material/research.ts'
import type { ResearchImage, ResearchQuote } from '../../../entities/material/research.ts'
import Markdown from './Markdown.tsx'
import styles from './ResearchChat.module.css'

const running = (job: Job) => job.status === 'queued' || job.status === 'running'
const resultOf = (job?: Job) => { const parsed = job?.status === 'succeeded' ? parseResearchResult(job) : undefined; return parsed?.success ? parsed.data : undefined }
const actionOf = (job?: Job) => { const result = resultOf(job); return result && (result.action ?? 'research') }
const operationLabels = { append: '내용 추가', revise: '내용 수정', organize: '내용 정리' } as const

// AI 탭의 조사 대화. 대화는 팀원 모두 읽고 질문한 팀원만 이어 묻고 자료로 추가한다
// quote를 주면 입력창 위에 인용 상자로 붙이고 다음 질문과 함께 보낸다. 지우거나 보내면 onQuoteClear로 알린다
export function ResearchChat({ projectId, threadId, quote: initialQuote, onQuoteClear, onThread, onAdded, onOpenMaterial, onDirtyChange, onError }: {
  projectId: string; threadId: string | null; quote?: ResearchQuote; onQuoteClear?: () => void; onThread: (id: string | null, sent?: boolean) => void
  onAdded: (material?: Material) => void; onOpenMaterial: (id: string) => void
  onDirtyChange: (dirty: boolean) => void; onError: (reason: unknown) => void
}) {
  const me = useSession().user?.id
  const [thread, setThread] = useState<{ id: string; jobs: Job[] }>()
  const [threads, setThreads] = useState<{ items: Job[]; nextCursor: string | null }>()
  const [loadError, setLoadError] = useState<unknown>()
  const [reload, setReload] = useState(0)
  const [draft, setDraft] = useState('')
  const [quote, setQuote] = useState(initialQuote && { ...initialQuote, ...quoteText(initialQuote.text) })
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<unknown>()
  const sendRetry = useRef<{ intent: string; key: string } | null>(null)
  const lock = useRef(false)
  const watching = useRef(new Set<string>())
  // 마지막으로 읽은 대화. 처음 읽을 때는 지켜보던 요청이 없어도 추가된 자료를 알린다
  const opened = useRef<string | null>(null)
  const log = useRef<HTMLDivElement>(null)
  // 맨 아래를 보고 있으면 새 내용을 따라 내려가고 위를 읽는 중이면 그대로 둔다
  const follow = useRef(true)
  const lastTop = useRef(0)
  const placed = useRef(false)
  const [above, setAbove] = useState(false)
  const inputId = useId()
  const jobs = thread?.id === threadId ? thread.jobs : undefined
  // 새 대화가 아니면 질문한 팀원으로 확인된 뒤에만 이어 묻기를 연다
  const owner = !threadId || jobs?.[0]?.research?.requester?.id === me
  const pending = jobs?.some(running) ?? false

  useEffect(() => { onDirtyChange(!!draft.trim()) }, [draft, onDirtyChange])
  useEffect(() => () => onDirtyChange(false), [onDirtyChange])
  const addedBySaying = useEffectEvent(() => onAdded())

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
        // 말로 추가한 요청이 끝나면 자료 목록을 다시 읽게 한다. 떠났다가 다시 열면 지켜보던 요청이 비어 처음 읽은 결과로 알린다
        const first = opened.current !== threadId
        opened.current = threadId
        const added = next.some(job => (first || watching.current.has(job.id)) && job.status === 'succeeded' && job.research?.appliedMaterialId)
        watching.current = new Set(next.filter(running).map(job => job.id))
        setThread({ id: threadId!, jobs: next }); setLoadError(undefined)
        if (added) addedBySaying()
        // 두 조회는 따로 읽어 추가 완료를 다르게 볼 수 있으니 추가를 알아채면 한 번 더 읽는다
        if (added || next.some(running)) timer = setTimeout(() => void read(), added ? 0 : 2000)
      } catch (reason) {
        if (controller.signal.aborted) return
        setLoadError(reason); onError(reason)
        // 대화가 없으면 다시 읽어도 찾을 수 없으니 다시 불러오기를 기다린다
        if (!isAccessLoss(reason) && !isGone(reason)) timer = setTimeout(() => void read(), 5000)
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
  useEffect(() => {
    const element = log.current
    if (!element || !count) return
    // 처음 열 때는 바로 맨 아래에 두고 그 뒤로는 CSS의 부드러운 스크롤을 따른다
    if (!placed.current || follow.current) element.scrollTo?.({ top: element.scrollHeight, behavior: placed.current ? 'auto' : 'instant' })
    placed.current = true
  }, [count, lastStatus])
  // 위쪽 띠가 생기거나 창 크기가 바뀌어 대화 영역 높이가 달라져도 맨 아래를 보던 중이면 바로 맨 아래에 남는다
  useEffect(() => {
    const element = log.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (placed.current && follow.current) element.scrollTo?.({ top: element.scrollHeight, behavior: 'instant' })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const onLogScroll = () => {
    const element = log.current!
    if (element.scrollTop < lastTop.current - 1) follow.current = false
    if (element.scrollHeight - element.scrollTop - element.clientHeight < 48) follow.current = true
    lastTop.current = element.scrollTop
    setAbove(!follow.current)
  }
  const toBottom = () => {
    const element = log.current!
    follow.current = true; setAbove(false)
    // 내려간 다음 할 일은 입력이라 입력 칸으로 보낸다. 입력 칸이 없거나 막혀 있으면 대화로 보낸다
    const input = document.getElementById(inputId) as HTMLTextAreaElement | null
    ;(input && !input.disabled ? input : element).focus({ preventScroll: true })
    element.scrollTo?.({ top: element.scrollHeight })
  }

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
    const quoted = quote && { materialId: quote.materialId, text: quote.text }
    const intent = JSON.stringify([topic, followUp?.id, quoted])
    if (sendRetry.current?.intent !== intent) sendRetry.current = { intent, key: crypto.randomUUID() }
    try {
      const queued = await researchApi.start(projectId, topic, sendRetry.current.key, followUp ? { followUpJobId: followUp.id } : undefined, quoted)
      if (queued.type !== 'material_research') throw new TransportError('invalid_response')
      sendRetry.current = null
      watching.current.add(queued.id)
      setDraft('')
      follow.current = true
      if (quote) { setQuote(undefined); onQuoteClear?.() }
      const root = queued.research?.threadId ?? queued.id
      if (followUp && threadId === root) setThread(current => current?.id === root ? { id: root, jobs: [...current.jobs, queued] } : current)
      onDirtyChange(false)
      if (root !== threadId) onThread(root, true); else setReload(value => value + 1)
    } catch (reason) {
      if (!isUncertain(reason)) sendRetry.current = null
      throw reason
    }
  })

  // 형태만 바꾼 답변은 그 앞에 조사한 질문을 자료 제목으로 쓴다
  const add = (job: Job) => guarded(job.id, async () => {
    const asked = actionOf(job) === 'rewrite' ? jobs?.slice(0, jobs.indexOf(job)).findLast(item => actionOf(item) === 'research') ?? job : job
    const applied = await researchApi.apply(projectId, job.id, { title: researchTopic(asked).slice(0, limits.title) || '자료 조사' })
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
      <h2>자료 조사</h2>
      <p>{threadId && author ? (owner ? (followUp ? '내 대화예요. 이어서 묻거나 자료에 추가해 달라고 말해 보세요' : '내 대화예요. 결과를 보고 이어서 물어보세요.') : `${author.name} 님의 대화예요. 읽기만 할 수 있어요.`)
        : '궁금한 주제를 물어보면 웹에서 찾아 출처와 함께 정리해요.'}</p>
    </div>
    {threadId && <div className={styles.headerActions}>
      <Button variant="secondary" onClick={() => onThread(null)}>대화 목록</Button>
    </div>}
  </div>

  const composer = owner && <form className={styles.composer} onSubmit={(event) => { event.preventDefault(); void send() }}>
    {quote && <div className={styles.quoteBox}>
      <figure>
        <figcaption>인용한 글</figcaption>
        <blockquote tabIndex={0}><Markdown quote>{quote.text}</Markdown></blockquote>
        {quote.cut && <p className={styles.note} role="status">글이 길어 앞의 {quoteMax.toLocaleString()}자만 보내요</p>}
      </figure>
      <Button variant="text" disabled={busy === 'send'} onClick={() => { setQuote(undefined); onQuoteClear?.(); document.getElementById(inputId)?.focus() }}>인용 지우기</Button>
    </div>}
    <label htmlFor={inputId} className={styles.hidden}>{followUp ? '이어서 묻거나 요청하기' : '조사할 주제'}</label>
    {/* 보내는 동안 막아도 초점은 남겨 한도 안내 같은 창이 닫히면 입력창으로 돌아오게 한다 */}
    <textarea id={inputId} data-autofocus={initialQuote ? true : undefined} rows={2} maxLength={topicMax} value={draft} readOnly={busy === 'send'}
      placeholder={quote ? '예: 이 부분을 더 자세히 조사해 줘' : followUp ? '예: 두 번째 내용을 더 알려 줘, 표로 정리해서 자료에 추가해 줘' : '예: 배열과 연결 리스트의 삽입 비용을 예시로 비교'}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send() }
      }} />
    <Button type="submit" loading={busy === 'send'} disabled={!draft.trim() || pending}>{followUp ? '보내기' : '조사 시작'}</Button>
  </form>

  if (!threadId) return <section className={styles.chat} aria-label="자료 조사">
    {header}
    <div className={styles.threads}>
      <h3>지난 대화</h3>
      <RequestError error={loadError} action={<Button variant="text" onClick={() => setReload(value => value + 1)}>다시 불러오기</Button>} />
      {!threads && !loadError && <Placeholder rows={3} />}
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

  return <section className={styles.chat} aria-label="자료 조사">
    {header}
    <div className={styles.logArea}>
    <div className={styles.log} role="log" aria-live="polite" tabIndex={-1} ref={log} onScroll={onLogScroll}>
      {!jobs && !loadError && <Placeholder rows={2} />}
      <RequestError error={loadError} action={<Button variant="text" onClick={() => setReload(value => value + 1)}>다시 불러오기</Button>} />
      {jobs?.map(job => <Turn key={job.id} job={job} prior={jobs.find(item => item.id === job.research?.followUpJobId)}
        mine={job.research?.requester?.id === me} busy={busy === job.id}
        onAdd={() => void add(job)} onCancel={() => void cancel(job)} onOpen={onOpenMaterial} />)}
    </div>
    {above && <Button variant="secondary" className={styles.toBottom} onClick={toBottom}>맨 아래로</Button>}
    </div>
    <RequestError error={error} />
    {owner && (pending ? <p className={styles.note}>조사가 끝나면 이어서 물어볼 수 있어요.</p>
      : followUp && <p className={styles.note}>자료에 추가해 달라고 말하면 마지막 답변을 자료로 추가해요. 표로 정리해 달라고 함께 말할 수 있어요</p>)}
    {composer}
  </section>
}

// 질문과 답변 한 쌍. 말로 자료에 추가한 답변은 추가 결과를 맨 위에 두고 추가한 내용을 접어 둘 수 있다
function Turn({ job, prior, mine, busy, onAdd, onCancel, onOpen }: {
  job: Job; prior?: Job; mine: boolean; busy: boolean; onAdd: () => void; onCancel: () => void; onOpen: (id: string) => void
}) {
  const research = job.research
  const operation = research?.operation ?? 'new'
  const asked = !!research?.followUpJobId
  const parsed = job.status === 'succeeded' ? parseResearchResult(job) : undefined
  const result = parsed?.success ? parsed.data : undefined
  const action = result?.action ?? 'research'
  // 앞선 답변을 그대로 추가했으면 접고, 표로 정리하는 것처럼 본문이 달라졌으면 펼친 채로 시작한다
  const [unfolded, setUnfolded] = useState<boolean>()
  const shown = unfolded ?? resultOf(prior)?.markdown !== result?.markdown
  const bodyId = useId()
  // 처음 그릴 때 없던 추가 결과가 생기면 잠깐 표시해 완료를 알린다
  const [addedBefore] = useState(!!research?.appliedMaterialId)
  const fresh = !addedBefore && !!research?.appliedMaterialId
  // 말로 추가한 자료의 지금 확인 상태. 읽지 못하거나 검증 대상이 아니면 아무것도 그리지 않는다
  const savedId = action === 'save' ? research?.appliedMaterialId : undefined
  const [checked, setChecked] = useState<boolean>()
  useEffect(() => {
    if (!savedId) return
    const controller = new AbortController()
    materialsApi.get(savedId, controller.signal)
      .then((material) => setChecked(material.verification ? material.verification.status === 'verified' : undefined))
      .catch(() => undefined)
    return () => controller.abort()
  }, [savedId])
  const sources = result && <>
    {result.images.length > 0 && <>
      <p className={styles.sourcesTitle}>찾은 이미지 {result.images.length}개</p>
      <ul className={styles.images}>{result.images.map((image) => <FoundImage key={image.url} image={image} />)}</ul>
    </>}
    <p className={styles.sourcesTitle}>출처 {result.sources.length}개</p>
    <ol className={styles.sources}>{result.sources.map(source => <li key={source.url}>
      <a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a>
    </li>)}</ol>
  </>
  return <>
    <div className={styles.question}>
      {research?.quote && <blockquote className={styles.quoted} aria-label="인용한 글" tabIndex={0}><Markdown quote>{research.quote.text}</Markdown></blockquote>}
      <p>{researchTopic(job)}</p>
      <small>{research?.requester?.name ?? '팀원'} · {formatWhen(job.createdAt)}
        {operation !== 'new' && research?.materialTitle && ` · ${research.materialTitle}에 ${operationLabels[operation]}`}
        {action === 'rewrite' && ' · 형태만 바꿈'}{action === 'save' && ' · 자료에 추가'}</small>
    </div>
    <div className={fresh ? `${styles.answer} ${styles.fresh}` : styles.answer}>
      {running(job) && <div className={styles.progress}>
        <span className={styles.bar} aria-hidden="true" />
        <p role="status">{job.cancelRequestedAt ? '조사를 취소하고 있어요' : asked ? '요청을 확인하고 있어요'
          : job.status === 'queued' ? '조사를 준비하고 있어요' : '웹에서 자료를 찾고 정리하는 중이에요'}</p>
        {mine && <Button variant="text" loading={busy} disabled={!!job.cancelRequestedAt} onClick={onCancel}>조사 취소</Button>}
      </div>}
      {job.status === 'failed' && <p role="alert">{asked
        ? `${job.error?.message ?? '요청을 처리하지 못했어요.'} 자료는 추가되지 않았어요. 같은 내용을 다시 보내 보세요`
        : `${job.error?.message ?? '자료를 조사하지 못했어요.'} 같은 질문을 다시 보내 보세요.`}</p>}
      {job.status === 'canceled' && <p>조사를 취소했어요.</p>}
      {parsed && !parsed.success && <p role="alert">조사 결과의 형식을 읽을 수 없어요.</p>}
      {result && action === 'save' && <>
        <div className={styles.added}>
          <p>자료로 추가했어요{checked === false && <span className={styles.badge}>확인 전</span>}
            {checked && <span className={styles.checked}>확인 완료</span>}</p>
          {research?.appliedMaterialId && <Button variant="secondary" onClick={() => onOpen(research.appliedMaterialId!)}>자료 열기</Button>}
        </div>
        <div className={styles.fold}>
          <Button variant="text" aria-expanded={shown} aria-controls={bodyId} onClick={() => setUnfolded(!shown)}>
            {shown ? '추가한 내용 접기' : '추가한 내용 보기'}</Button>
        </div>
        <div id={bodyId} className={styles.markdown} hidden={!shown}><Markdown>{result.markdown}</Markdown></div>
        {sources}
      </>}
      {result && action !== 'save' && <>
        <div className={styles.markdown}><Markdown>{result.markdown}</Markdown></div>
        {sources}
        {research?.applicationConflict
          ? <p className={styles.note}>선택한 자료가 먼저 바뀌어 결과를 자동으로 반영하지 못했어요.</p>
          : research?.appliedMaterialId
            ? <div className={styles.offer}><p>{operation === 'new' ? '자료로 추가했어요.' : '선택한 자료에 반영했어요.'}</p>
              <Button variant="secondary" onClick={() => onOpen(research.appliedMaterialId!)}>자료 열기</Button></div>
            : operation === 'new' && mine && <>
              <div className={styles.offer}><p>이 내용을 자료로 추가할까요?</p>
                <Button loading={busy} onClick={onAdd}>자료로 추가</Button></div>
              {result.images.length > 0 && <p className={styles.note}>찾은 이미지 {result.images.length}개도 함께 담겨요</p>}
            </>}
      </>}
    </div>
  </>
}

const siteOf = (url: string) => { try { return new URL(url).hostname } catch { return url } }

// 조사가 찾은 웹 이미지. 원래 주소를 이전 주소 없이 그리고 열리지 않으면 대체 글을 보인다. 누르면 출처 페이지를 연다
function FoundImage({ image }: { image: ResearchImage }) {
  const [broken, setBroken] = useState(false)
  const site = siteOf(image.sourceUrl)
  return <li>
    <a href={image.sourceUrl} target="_blank" rel="noopener noreferrer" aria-label={`${image.alt || '출처 사이트 이미지'}, ${site}, 새 탭에서 열기`}>
      {broken ? <span className={styles.imageBroken}>이미지를 열 수 없어요</span>
        : <img src={image.url} alt="" referrerPolicy="no-referrer" loading="lazy" onError={() => setBroken(true)} />}
      <span className={styles.imageSite}>{site}</span>
    </a>
  </li>
}

// 불러오는 동안 대화 모양의 자리 표시. 화면 낭독기에는 글로 알린다
function Placeholder({ rows }: { rows: number }) {
  return <div className={styles.placeholder} role="status">
    <span className={styles.hidden}>대화를 불러오고 있어요.</span>
    {Array.from({ length: rows }, (_, index) => <div key={index} aria-hidden="true">
      <span className={styles.placeholderQuestion} />
      <span className={styles.placeholderAnswer} />
    </div>)}
  </div>
}
