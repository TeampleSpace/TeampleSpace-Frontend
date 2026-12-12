import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { billingApi, unsettled } from '../../../entities/billing/api.ts'
import { changeBlocked, formatDate, formatDay, formatWon, planName } from '../../../entities/billing/model.ts'
import type { Subscription, UpgradeQuote } from '../../../entities/billing/model.ts'
import { useSession } from '../../../entities/session/sessionContext.ts'
import { ApiError } from '../../../shared/api/client.ts'
import { errorMessage } from '../../../shared/ui/errorMessage.ts'
import { Button } from '../../../shared/ui/Button.tsx'
import page from '../../../shared/ui/PageLayout.module.css'
import base from './BillingPage.module.css'
import plansStyles from './PlanSelection.module.css'
import { useLoad } from './useLoad.ts'

type Problem = { kind: 'declined' } | { kind: 'unknown' } | { kind: 'error'; error: unknown }

const plansPath = '/account/subscription'
const managePath = '/account/subscription/manage'
const pollMs = 2000
const giveUpMs = 30000
const noQuote = async () => null
const planTitle = (key: string) => `${planName(key)} 플랜`
const aiLines = [['presentationGeneration', 'PPT 생성은'], ['materialAi', '자료 요약과 조사는']] as const

// 서버 문장은 쓰지 않고 무엇이 안 됐는지와 플랜이 그대로인지 적는다
function problemText(problem: Problem, upgrade: boolean, current: string) {
  if (problem.kind === 'declined') return `차액 결제가 되지 않아 플랜을 바꾸지 못했어요. ${current}은 그대로예요`
  if (problem.kind === 'unknown') return '결제 결과를 아직 확인하지 못했어요. 다시 확인해 주세요'
  const code = problem.error instanceof ApiError ? problem.error.code : undefined
  if (code === 'RATE_LIMITED') return errorMessage(problem.error)
  return ({
    VERSION_CONFLICT: '요금이나 결제 금액이 바뀌어 다시 계산했어요. 확인한 뒤 다시 눌러 주세요',
    BILLING_PAYMENT_METHOD_REQUIRED: '저장한 카드가 없어 결제하지 못했어요. 결제 수단을 다시 등록해 주세요',
    BILLING_CHECKOUT_IN_PROGRESS: '처리 중인 결제가 있어 지금은 바꿀 수 없어요. 결제가 끝난 뒤 다시 시도해 주세요',
    BILLING_SUBSCRIPTION_NOT_ACTIVE: '구독 상태가 바뀌어 플랜을 바꾸지 못했어요. 구독 관리에서 확인해 주세요',
  } as Record<string, string>)[code ?? ''] ?? (unsettled(problem.error)
    // 응답이 끊기거나 서버 오류면 처리됐는지 모른다. 같은 키로 다시 보내면 한 번만 처리된다
    ? `${upgrade ? '차액 결제' : '변경 예약'} 결과를 확인하지 못했어요. 다시 시도해도 한 번만 처리돼요`
    : upgrade ? `차액 결제를 시작하지 못했어요. ${current}은 그대로예요` : `플랜 변경을 예약하지 못했어요. ${current}은 그대로예요`)
}

// 다시 보내도 같은 결과만 받는 경우에만 다시 시도를 둔다
const retryable = (problem: Problem) => problem.kind === 'unknown' || (problem.kind === 'error' && unsettled(problem.error))

function upgradedText(subscription: Subscription | null, key: string) {
  const usage = subscription?.usage.presentationGeneration
  const left = usage && usage.limit !== null ? ` PPT 생성이 ${Math.max(0, usage.limit - usage.used)}회 남았어요` : ''
  return `${planTitle(key)}으로 바꿨어요.${left}`
}

export function PlanChangePage() {
  const { capabilities } = useSession()
  if (capabilities?.featureFlags.billing !== true) return <Navigate to={plansPath} replace />
  return <Change />
}

function Change() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const plans = useLoad(billingApi.plans)
  const subscription = useLoad(billingApi.subscription)
  const mine = subscription.data
  const target = plans.data?.plans.find((plan) => plan.planKey === params.get('plan') && plan.planKey !== mine?.planKey)
  const currentAmount = plans.data?.plans.find((plan) => plan.planKey === mine?.planKey)?.amountMinor ?? 0
  const upgrade = Boolean(target && target.amountMinor > currentAmount)
  const targetKey = upgrade ? target?.planKey : undefined
  const quoteLoader = useCallback((signal: AbortSignal) => targetKey ? billingApi.upgradeQuote(targetKey, signal) : noQuote(), [targetKey])
  const quote = useLoad<UpgradeQuote | null>(quoteLoader)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Problem>()
  const lock = useRef(false)
  // 끊긴 요청과 결과를 아직 모르는 결제는 같은 키로 다시 보내 한 번만 처리되게 한다
  const key = useRef<string | undefined>(undefined)
  const alive = useRef(true)
  // StrictMode는 효과를 정리했다가 다시 실행하니 설정할 때 살아 있다고 되돌린다
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  // 금액을 다시 읽느라 결제 버튼이 잠시 사라지면 다시 그려진 버튼으로 포커스를 돌려놓는다
  const focusPurchase = useRef(false)
  useEffect(() => {
    const button = focusPurchase.current && document.getElementById('change-purchase')
    if (!button) return
    focusPurchase.current = false
    button.focus()
  })

  const header = <header className={base.header}>
    <h1>플랜 변경</h1>
    <Link className={page.back} to={managePath}>구독 관리</Link>
  </header>
  if (plans.loading || subscription.loading) return <div className={base.page}>{header}<p role="status" className={plansStyles.notice}>플랜을 불러오고 있어요</p></div>
  if (!plans.data || !mine) return <div className={base.page}>{header}
    <section role="alert" className={base.narrow}>
      <h2>플랜을 불러오지 못했어요</h2>
      <div className={base.actions}><Button variant="secondary" onClick={() => { plans.retry(); subscription.retry() }}>다시 시도</Button></div>
    </section>
  </div>
  // 구독하지 않았으면 변경이 아니라 시작이다
  if (mine.status === 'free') return <Navigate to={plansPath} replace />
  const current = mine
  const currentName = planTitle(current.planKey)
  const blocked = changeBlocked(current)
  const ends = formatDay(current.currentPeriod.end)
  const pending = current.pendingPlan

  async function run(work: () => Promise<string | undefined>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setProblem(undefined)
    key.current ??= crypto.randomUUID()
    try {
      const said = await work()
      // 기다리는 동안 다른 화면으로 갔으면 끌어오지 않는다
      if (said && alive.current) navigate(managePath, { state: { said } })
    } catch (error) {
      // 서버가 판단해 거절했으면 다음에는 새 요청으로 보내고 바뀐 값을 다시 읽는다
      if (error instanceof ApiError && !unsettled(error)) {
        key.current = undefined
        if (error.code === 'VERSION_CONFLICT') { plans.retry(); quote.retry(); focusPurchase.current = true }
      }
      if (alive.current) setProblem({ kind: 'error', error })
    } finally {
      lock.current = false
      if (alive.current) setBusy(false)
    }
  }

  // 결제가 확인된 뒤에만 요금제가 오른다. 처리 중이면 2초마다 다시 묻는다
  const payDifference = (paying: UpgradeQuote) => run(async () => {
    let result = await billingApi.upgrade({ kind: 'upgrade', planKey: paying.planKey, planVersion: paying.planVersion, expectedAmountMinor: paying.amountDueMinor }, key.current!)
    const started = Date.now()
    while (result.checkout.status === 'processing' || result.checkout.status === 'pending') {
      if (Date.now() - started >= giveUpMs) { setProblem({ kind: 'unknown' }); return undefined }
      await new Promise((resolve) => setTimeout(resolve, pollMs))
      if (!alive.current) return undefined
      // 결제 요청은 이미 받아들여졌다. 조회가 실패해도 앞 결과로 계속 묻고 30초에 결과 모름으로 끝낸다
      const last = result
      result = await billingApi.checkout(last.checkout.id).catch(() => last)
    }
    key.current = undefined
    if (result.checkout.status === 'succeeded') return upgradedText(result.subscription, paying.planKey)
    setProblem({ kind: 'declined' })
    return undefined
  })

  // 무료로 바꾸는 것은 해지 예약이고 낮은 유료 요금제는 다음 결제일부터 바뀌는 예약이다
  const schedule = (planKey: string) => run(async () => {
    await (planKey === 'free' ? billingApi.cancel(key.current!) : billingApi.downgrade({ planKey, planVersion: plans.data!.planVersion }, key.current!))
    key.current = undefined
    return `${ends}부터 ${planTitle(planKey)}으로 바뀌어요`
  })

  const owned = current.usage.ownedProjects
  const ownedLimit = target?.limits.ownedProjects
  const over = !upgrade && target && owned && ownedLimit !== undefined && ownedLimit !== null && owned.used > ownedLimit
  const problemLine = problem && <div role="alert" className={`${plansStyles.notice} ${plansStyles.failed}`}>
    <p>{problemText(problem, upgrade, currentName)}</p>
    {retryable(problem) && <Button variant="text" disabled={busy}
      // 이 안내는 다시 보내는 동안 사라지니 같은 일을 하는 결제 버튼으로 포커스를 먼저 옮긴다
      onClick={() => { document.getElementById('change-purchase')?.focus(); void (upgrade ? quote.data && payDifference(quote.data) : target && schedule(target.planKey)) }}>{problem.kind === 'unknown' ? '다시 확인' : '다시 시도'}</Button>}
  </div>

  return <div className={base.page}>
    {header}
    {(plans.data.testMode || current.testMode) && <p className={plansStyles.notice}><span className={plansStyles.test}>테스트</span>테스트 결제 모드예요. 카드를 등록해도 실제로 결제되지 않아요</p>}
    {blocked ? <section className={base.narrow} aria-labelledby="change-blocked">
      <h2 id="change-blocked">지금은 플랜을 바꿀 수 없어요</h2>
      <p className={base.note}>{blocked}</p>
      <div className={base.actions}><Link className={page.back} to={managePath}>구독 관리</Link></div>
    </section> : <div className={base.columns}>
      <section className={base.plan} aria-labelledby="change-choice">
        <h2 id="change-choice">바꿀 플랜</h2>
        <p className={base.note}>지금은 {currentName}이에요{pending && `. ${formatDay(pending.effectiveAt)}부터 ${planTitle(pending.planKey)}으로 바뀌도록 예약했어요`}</p>
        <fieldset className={base.choices} disabled={busy} aria-labelledby="change-choice">
          {plans.data.plans.filter((plan) => plan.planKey !== current.planKey).map((plan) => <label key={plan.planKey}>
            <input type="radio" name="plan" checked={target?.planKey === plan.planKey}
              onChange={() => { setProblem(undefined); key.current = undefined; setParams({ plan: plan.planKey }, { replace: true }) }} />
            <span>{planTitle(plan.planKey)}</span><span>{formatWon(plan.amountMinor)} 매월</span>
          </label>)}
        </fieldset>
      </section>
      <section className={base.panel} aria-labelledby="change-summary">
        <h2 id="change-summary">변경 요약</h2>
        {!target ? <p className={base.note}>바꿀 플랜을 골라 주세요</p>
          : upgrade ? quote.loading ? <p role="status" className={plansStyles.notice}>결제 금액을 계산하고 있어요</p>
            : !quote.data ? <div role="alert" className={`${plansStyles.notice} ${plansStyles.failed}`}>
              <p>결제 금액을 계산하지 못했어요</p>
              <Button variant="text" onClick={quote.retry}>다시 시도</Button>
            </div>
              : <>
                {problemLine}
                <dl className={base.details}>
                  <div><dt>월 요금 차액</dt><dd>{formatWon(quote.data.amountDiffMinor)}</dd></div>
                  <div><dt>남은 기간</dt><dd>{quote.data.remainingDays}일</dd></div>
                  <div><dt>오늘 결제 금액, 부가세 포함</dt><dd>{formatWon(quote.data.amountDueMinor)}</dd></div>
                </dl>
                <p className={base.caption}>남은 {quote.data.remainingDays}일만큼만 계산한 차액이에요. 등록한 결제 수단으로 결제됩니다</p>
                <ul className={base.lines}>
                  {aiLines.map(([metric, label]) => {
                    const after = quote.data?.usageAfter[metric]
                    if (!after) return null
                    return <li key={metric}>{after.limit === null ? `${label} 제한 없이 쓸 수 있어요`
                      : `${label} 월 ${after.limit}회에서 이번 주기에 쓴 ${after.used}회를 빼고 ${Math.max(0, after.limit - after.used)}회가 남아요`}</li>
                  })}
                  <li>다음 결제일은 {formatDate(current.nextChargeAt ?? current.currentPeriod.end)} 그대로예요</li>
                </ul>
                <Button className={base.purchase} id="change-purchase" loading={busy} onClick={() => void payDifference(quote.data!)}>{busy ? '결제하고 있어요' : '차액 결제하고 변경'}</Button>
              </>
            : <>
              {over && <p className={plansStyles.notice}>지금 프로젝트 {owned.used}개를 소유하고 있어요. {planTitle(target.planKey)}은 {ownedLimit}개까지라 바뀐 뒤에는 새 프로젝트를 만들 수 없어요. 기존 프로젝트는 그대로 쓸 수 있어요</p>}
              {problemLine}
              {pending?.planKey === target.planKey ? <p className={plansStyles.notice}>{formatDay(pending.effectiveAt)}부터 {planTitle(target.planKey)}으로 바뀌도록 이미 예약했어요. 구독 관리의 변경 취소로 되돌릴 수 있어요</p> : <>
                <p>오늘 결제되는 금액은 없어요</p>
                <p className={base.note}>{ends}까지는 {currentName}을 그대로 쓰고 그날부터 {planTitle(target.planKey)}으로 바뀌어요</p>
                <Button className={base.purchase} id="change-purchase" loading={busy} onClick={() => void schedule(target.planKey)}>변경 예약</Button>
              </>}
            </>}
      </section>
    </div>}
  </div>
}
