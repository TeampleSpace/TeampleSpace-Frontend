import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ApiError, TransportError } from '../../../shared/api/client.ts'
import { Button } from '../../../shared/ui/Button.tsx'
import { RequestError } from '../../../shared/ui/RequestError.tsx'
import { useSession } from '../../../entities/session/sessionContext.ts'
import { materialsApi } from '../../../entities/material/api.ts'
import { isAccessLoss, isUncertain } from '../../../entities/material/errors.ts'
import { formatWhen, normalizeUrl, verificationResultSchema } from '../../../entities/material/model.ts'
import type { Job, Material, VerificationResult } from '../../../entities/material/model.ts'
import { ExternalLink } from './ExternalLink.tsx'
import styles from './Materials.module.css'
import own from './MaterialVerification.module.css'

// 상태 배지. 기본, 주의, 약함 세 가지다
export function Badge({ tone, children }: { tone: 'base' | 'warn' | 'weak'; children: ReactNode }) {
  return <span className={`${own.badge} ${own[tone]}`}>{children}</span>
}

const inProgress = (job?: Job | null) => job?.status === 'queued' || job?.status === 'running'
const resultOf = (job?: Job | null) => job?.status === 'succeeded' ? verificationResultSchema.safeParse(job.resultRef).data : undefined
type Check = { job?: Job; result?: VerificationResult }
// 받은 작업으로 바꾼다. 결과가 없는 작업이면 이전 결과를 남긴다
const applied = (next: Job) => (current: Check): Check => ({ job: next, result: resultOf(next) ?? current.result })
// ponytail: 본문에 웹 주소가 있는지만 본다. 서버의 출처 판정 기준이 정해지면 맞춘다
const hasSource = (markdown: string | null) => /https?:\/\/\S/.test(markdown ?? '')

// 조사로 만든 메모의 팀원 확인과 출처 대조
export function MaterialVerification({ material, onChanged, onError }: {
  material: Material; onChanged: (material: Material) => void; onError: (reason: unknown) => void
}) {
  const enabled = useSession().capabilities?.featureFlags.materialVerification === true
  const verification = material.verification
  const status = verification?.status
  const revisionId = material.currentRevision?.id
  const titleId = useId()
  const noteId = useId()
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<unknown>()
  const [{ job, result }, setCheck] = useState<Check>({})
  const [requesting, setRequesting] = useState(false)
  // 취소 요청을 보내는 동안. 작업이 실제로 멈추기 전에는 cancelRequestedAt으로 취소 중을 보여 준다
  const [canceling, setCanceling] = useState(false)
  const [checkError, setCheckError] = useState<unknown>()
  const [sources, setSources] = useState<{ revisionId: string; found: boolean }>()
  const key = useRef<string | undefined>(undefined)
  const lock = useRef(false)
  // 취소나 다시 대조로 누른 버튼이 사라지면 포커스를 출처 대조 버튼으로 옮긴다
  const checkId = useId()
  const focusCheck = () => document.getElementById(checkId)?.focus()

  // 보는 동안 본문이 바뀌어 확인 전으로 돌아오면 한 번 알린다
  const [seen, setSeen] = useState({ revisionId, status })
  const [reverted, setReverted] = useState(false)
  if (seen.revisionId !== revisionId || seen.status !== status) {
    setSeen({ revisionId, status })
    if (status === 'verified') setReverted(false)
    else if (seen.status === 'verified' && seen.revisionId !== revisionId) setReverted(true)
  }

  // 출처가 없는 본문은 서버가 거절하므로 요청 전에 본문을 보고 안내한다
  useEffect(() => {
    if (!enabled || !revisionId) return
    const controller = new AbortController()
    materialsApi.source(material.id, revisionId, controller.signal)
      .then((source) => setSources({ revisionId, found: hasSource(source.markdown) }))
      .catch(() => undefined) // 읽지 못하면 서버 판정에 맡긴다
    return () => controller.abort()
  }, [enabled, material.id, revisionId])

  // 처음 열 때와 자료를 다시 읽어 올 때 가장 최근 대조 작업을 읽는다. 들고 있는 작업보다 새것만 받는다
  // 가장 최근 작업이 취소나 실패로 끝났으면 그 앞의 성공한 결과를 찾아 함께 보여 준다
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const read = (status?: Job['status']) => materialsApi.latestVerification(material.projectId, material.id, controller.signal, status)
    read().then(async (latest) => {
      if (!latest) return
      setCheck((current) => current.job && current.job.createdAt > latest.createdAt ? current : applied(latest)(current))
      if (latest.status === 'succeeded') return
      // 앞서 마친 결과는 따로 읽는다. 읽지 못해도 최신 작업은 그대로 보여 준다
      const result = resultOf(await read('succeeded').catch(() => undefined))
      if (result) setCheck((current) => current.job?.id === latest.id && !current.result ? { ...current, result } : current)
    }).catch(() => undefined) // 읽지 못하면 들고 있는 작업을 그대로 둔다
    return () => controller.abort()
  }, [enabled, material])

  const pollId = inProgress(job) ? job?.id : undefined
  useEffect(() => {
    if (!pollId) return
    const id = pollId
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    async function poll() {
      let delay = 2000
      try {
        const latest = await materialsApi.job(id, controller.signal)
        if (controller.signal.aborted) return
        // 취소 응답으로 이미 끝난 작업이면 늦게 온 진행 중 응답을 버린다
        setCheck((current) => current.job?.id === latest.id && inProgress(current.job) ? applied(latest)(current) : current)
        if (!inProgress(latest)) return
      } catch (reason) {
        if (controller.signal.aborted) return
        onError(reason)
        if (isAccessLoss(reason)) return
        delay = 4000
      }
      timer = setTimeout(() => void poll(), delay)
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [pollId, onError])

  async function mark(verified: boolean) {
    if (lock.current) return
    lock.current = true
    setSaving(true)
    setSaveError(undefined)
    try {
      onChanged((await materialsApi.verify(material.id, material.version, verified)).material)
    } catch (reason) {
      onError(reason)
      setSaveError(reason)
    } finally {
      lock.current = false
      setSaving(false)
    }
  }

  async function check() {
    if (lock.current || !revisionId || inProgress(job)) return
    lock.current = true
    key.current ??= crypto.randomUUID()
    setRequesting(true)
    setCheckError(undefined)
    try {
      const queued = await materialsApi.verifySources(material.id, revisionId, key.current)
      if (queued.type !== 'material_verification') throw new TransportError('invalid_response')
      key.current = undefined
      setCheck(applied(queued))
    } catch (reason) {
      if (!isUncertain(reason)) key.current = undefined
      if (reason instanceof ApiError && reason.code === 'VALIDATION_FAILED') setSources({ revisionId, found: false })
      else {
        onError(reason)
        setCheckError(reason)
      }
    } finally {
      lock.current = false
      setRequesting(false)
    }
  }

  async function cancel() {
    if (!job) return
    setCanceling(true)
    try {
      // 취소 전에 끝난 작업이면 결과까지 받는다
      setCheck(applied(await materialsApi.cancelJob(job.id)))
      focusCheck()
    } catch (reason) {
      onError(reason)
      setCheckError(reason)
    } finally {
      setCanceling(false)
    }
  }

  if (!verification) return null
  const verified = status === 'verified'
  const running = inProgress(job)
  const failed = job?.status === 'failed' || (job?.status === 'succeeded' && !resultOf(job))
  const noSources = sources?.revisionId === revisionId && sources?.found === false
  const stale = !!result && result.revisionId !== revisionId
  return <section className={styles.summary} aria-labelledby={titleId}>
    <div className={own.head}>
      <h3 id={titleId} className={styles.sectionTitle}>내용 확인</h3>
      <div className={own.buttons}>
        {verified
          ? <Button variant="secondary" loading={saving} onClick={() => void mark(false)}>확인 취소</Button>
          : <Button loading={saving} onClick={() => void mark(true)}>확인 완료</Button>}
        {enabled && <Button id={checkId} variant="secondary" loading={requesting || running} disabled={noSources}
          aria-describedby={noSources ? noteId : undefined} onClick={() => void check()}>{stale ? '다시 대조' : '출처 대조'}</Button>}
      </div>
    </div>
    <RequestError error={saveError} />
    {reverted && <p className={own.reverted}>본문이 바뀌어 확인 전으로 돌아갔어요</p>}
    <p className={styles.listNote}>{verified
      ? `${verification.verifiedBy?.name ?? '팀원'} 님이 ${verification.verifiedAt ? formatWhen(verification.verifiedAt) : ''}에 확인했어요. 본문을 고치면 확인 전으로 돌아가요`
      : 'AI가 추가한 자료예요. 출처와 맞는지 읽어 보고 확인 완료로 표시해 주세요'}</p>
    {enabled && <>
      {noSources ? <p id={noteId} className={own.note}>본문에 출처가 없어 대조할 수 없어요</p>
        : running ? <div className={own.line}>
          <p role="status">{job?.cancelRequestedAt ? '출처 대조를 취소하고 있어요' : '출처와 내용을 대조하고 있어요'}</p>
          <Button variant="text" loading={canceling} disabled={!!job?.cancelRequestedAt} onClick={() => void cancel()}>대조 취소</Button>
        </div>
        : failed ? <div className={own.line}>
          <p role="alert">출처 대조를 마치지 못했어요. 확인 상태는 그대로예요</p>
          <Button variant="secondary" onClick={() => { focusCheck(); void check() }}>다시 대조</Button>
        </div>
        : !result && <p className={own.note}>아직 출처 대조를 하지 않았어요. 출처 대조를 누르면 문장마다 출처와 맞는지 AI가 살펴봐요</p>}
      <RequestError error={checkError} />
      {result && <Claims result={result} stale={stale} />}
    </>}
  </section>
}

const verdicts = {
  supported: { tone: 'base', label: '확인됨', line: '출처' },
  unsupported: { tone: 'warn', label: '확인 안 됨', line: '출처에서 이 내용을 찾지 못했어요' },
  unreachable: { tone: 'weak', label: '출처를 열 수 없음', line: '출처 페이지가 열리지 않아 확인하지 못했어요' },
  inconclusive: { tone: 'weak', label: '판단하지 못함', line: '출처에서 근거를 찾지 못해 판단하지 못했어요' },
} as const

function Claims({ result, stale }: { result: VerificationResult; stale: boolean }) {
  const [open, setOpen] = useState(false)
  const { claims } = result
  if (!claims.length) return <p className={own.note}>대조할 문장을 찾지 못했어요</p>
  const supported = claims.filter((claim) => claim.verdict === 'supported')
  const problems = claims.filter((claim) => claim.verdict !== 'supported')
  const count = (verdict: string) => claims.filter((claim) => claim.verdict === verdict).length
  // 서버는 앞에서부터 정해진 수만 대조한다. 나머지는 판정 없이 수만 알린다
  const total = Math.max(result.totalClaims ?? 0, claims.length)
  const skipped = total - claims.length
  return <div className={own.claims} data-stale={stale || undefined}>
    <p className={own.count}>
      {stale && <Badge tone="weak">오래됨</Badge>}
      문장 {total}개 가운데 확인됨 {count('supported')}개, 확인 안 됨 {count('unsupported')}개, 출처를 열 수 없음 {count('unreachable')}개
      {count('inconclusive') > 0 && `, 판단하지 못함 ${count('inconclusive')}개`}{skipped > 0 && `, 대조하지 않음 ${skipped}개`}
    </p>
    {stale && <p className={own.note}>대조한 뒤 본문이 바뀌었어요. 아래 결과는 이전 본문 기준이에요</p>}
    {skipped > 0 && <p className={own.note}>앞의 문장 {claims.length}개만 대조했어요. 나머지 {skipped}개는 직접 확인해 주세요</p>}
    <p className={own.hint}>AI 판정은 참고용이에요. 확인 완료는 직접 표시해 주세요</p>
    {problems.length ? <ul className={own.list}>{problems.map((claim, index) => <Claim key={index} claim={claim} />)}</ul>
      : <p>{skipped > 0 ? '대조한 문장은 모두 출처에서 확인했어요' : '모든 문장을 출처에서 확인했어요'}</p>}
    {supported.length > 0 && <>
      <Button variant="text" className={own.fold} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? '확인된 문장 접기' : `확인된 문장 ${supported.length}개 보기`}
      </Button>
      {open && <ul className={own.list}>{supported.map((claim, index) => <Claim key={index} claim={claim} />)}</ul>}
    </>}
  </div>
}

function Claim({ claim }: { claim: VerificationResult['claims'][number] }) {
  const verdict = verdicts[claim.verdict]
  // AI가 준 주소라 웹 주소일 때만 링크로 연다
  const href = normalizeUrl(claim.sourceUrl)
  const label = claim.verdict === 'unreachable' ? '원본 열기' : href ? new URL(href).host : claim.sourceUrl
  return <li className={own.claim}>
    <Badge tone={verdict.tone}>{verdict.label}</Badge>
    <p className={own.text}>{claim.text}</p>
    <p className={own.source}>{claim.verdict === 'inconclusive' && claim.note || verdict.line} {href ? <ExternalLink href={href}>{label}</ExternalLink> : claim.sourceUrl}</p>
  </li>
}
