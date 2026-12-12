import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { billingApi } from '../../../entities/billing/api.ts'
import { formatDate, formatDay, planName } from '../../../entities/billing/model.ts'
import type { Checkout, CheckoutStatus, Subscription } from '../../../entities/billing/model.ts'
import { useSession } from '../../../entities/session/sessionContext.ts'
import { ApiError } from '../../../shared/api/client.ts'
import { Button } from '../../../shared/ui/Button.tsx'
import buttons from '../../../shared/ui/Button.module.css'
import { useCardChange } from '../cardChange.ts'
import { forgetCheckout, lastCheckout, openCardRegistration } from '../toss.ts'
import base from './BillingPage.module.css'
import styles from './Checkout.module.css'
import plansStyles from './PlanSelection.module.css'

type State = 'checking' | 'done' | 'declined' | 'canceled' | 'unknown' | 'registration' | 'failed' | 'provider' | 'expired' | 'none'
type View = { state: State; checkout?: Checkout; subscription?: Subscription | null }

const primaryLink = `${buttons.button} ${buttons.primary}`
const secondaryLink = `${buttons.button} ${buttons.secondary}`
const managePath = '/account/subscription/manage'
// 결제창을 닫으면 토스가 보내는 코드. 그 밖의 코드는 카드 등록 실패로 본다
const cancelCodes = ['PAY_PROCESS_CANCELED', 'USER_CANCEL']
const pollMs = 2000
const giveUpMs = 30000
const slowMs = 10000

// 결제 수단을 바꾼 뒤 구독 관리에 보일 결과. 밀린 결제를 새 카드로 했으면 그 결과를 적는다
function cardChangedText({ checkout, subscription }: View) {
  if (!checkout?.amountMinor) return '결제 수단을 바꿨어요. 다음 결제부터 새 카드로 결제돼요'
  const next = subscription?.nextChargeAt ?? subscription?.currentPeriod.end
  return next ? `새 카드로 결제했어요. 다음 결제일은 그대로 ${formatDay(next)}이에요` : '새 카드로 결제했어요'
}

// 결제가 끝난 상태를 화면 상태로 바꾼다. 서버가 확인한 결과만 쓴다
function settle({ checkout, subscription }: CheckoutStatus, code: string | null): View {
  const state: State = checkout.status === 'succeeded' ? 'done'
    : checkout.status === 'expired' ? 'expired'
      : checkout.status === 'pending' ? (code && !cancelCodes.includes(code) ? 'registration' : 'canceled')
        : ({ BILLING_CARD_DECLINED: 'declined', BILLING_CARD_REGISTRATION_FAILED: 'registration', BILLING_PROVIDER_UNAVAILABLE: 'provider' } as Record<string, State>)[checkout.failure?.code ?? ''] ?? 'failed'
  return { state, checkout, subscription }
}

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, ms)
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
})

// 결제 서비스에서 돌아온 화면. 주소의 성공 값만으로 완료를 그리지 않고 서버가 확인할 때까지 기다린다
// 화면 상태는 결제 하나의 것이다. 이 화면에서 새 결제를 시작해 다른 결제로 돌아오면 처음부터 확인한다
export function BillingReturnPage() {
  const { capabilities } = useSession()
  const [params] = useSearchParams()
  // 결제를 끈 서버에서는 결과를 확인할 수 없으니 플랜 선택으로 돌려보낸다
  if (capabilities?.featureFlags.billing !== true) return <Navigate to="/account/subscription" replace />
  return <BillingReturn key={params.get('checkoutId') ?? ''} />
}

function BillingReturn() {
  const { user } = useSession()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const id = params.get('checkoutId')
  // 카드 등록 결과는 처음 들어온 주소에만 있다. 확인을 보낸 뒤 주소에서 지워 새로고침하면 조회만 한다
  // 등록창을 다시 열어 거절되면 새 코드로 바꾼다
  const [entry, setEntry] = useState(() => ({ authKey: params.get('authKey'), customerKey: params.get('customerKey'), code: params.get('code') }))
  const [round, setRound] = useState(0)
  const [view, setView] = useState<View>({ state: id ? 'checking' : 'none' })
  const [slow, setSlow] = useState(false)
  const [reopening, setReopening] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)
  // 확인 응답을 받기 전에 끊기면 다시 확인할 때 확인부터 다시 보낸다. 여러 번 보내도 서버는 한 번만 처리한다
  const confirmed = useRef(false)
  const cardChange = useCardChange()

  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    const { signal } = controller
    const startedAt = Date.now()
    const slowTimer = setTimeout(() => setSlow(true), slowMs)
    async function run(checkoutId: string) {
      const confirming = Boolean(entry.authKey && entry.customerKey)
      let result: CheckoutStatus
      if (confirming && !confirmed.current) {
        result = await billingApi.confirmCheckout(checkoutId, { authKey: entry.authKey!, customerKey: entry.customerKey! })
        confirmed.current = true
        if (!signal.aborted) navigate({ search: `?${new URLSearchParams({ checkoutId })}` }, { replace: true })
      } else result = await billingApi.checkout(checkoutId, signal)
      // 확인을 보낸 뒤의 대기와 처리 중에는 2초마다 다시 묻는다
      while (result.checkout.status === 'processing' || (confirming && result.checkout.status === 'pending')) {
        if (Date.now() - startedAt >= giveUpMs) return { state: 'unknown' } satisfies View
        await wait(pollMs, signal)
        if (signal.aborted) return undefined
        result = await billingApi.checkout(checkoutId, signal)
      }
      return settle(result, entry.code)
    }
    run(id).then((next) => {
      if (!next || signal.aborted) return
      if (next.state !== 'unknown' && next.state !== 'canceled' && next.state !== 'registration') forgetCheckout(id)
      // 카드를 바꿨고 밀린 결제도 없으면 구독 관리로 돌아가 결과를 알린다
      if (next.state === 'done' && next.checkout?.kind === 'card_change' && !next.checkout.failure) {
        navigate(managePath, { replace: true, state: { said: cardChangedText(next) } })
        return
      }
      setView(next)
    }, (error: unknown) => {
      if (signal.aborted) return
      setView({ state: error instanceof ApiError && error.code === 'NOT_FOUND' ? 'none'
        : error instanceof ApiError && error.code === 'BILLING_CHECKOUT_EXPIRED' ? 'expired' : 'unknown' })
    })
    return () => {
      controller.abort()
      clearTimeout(slowTimer)
    }
  }, [id, round, entry, navigate])

  // 상태가 바뀌면 카드 제목으로 초점을 옮긴다
  useEffect(() => { if (view.state !== 'checking') title.current?.focus() }, [view.state])

  const planKey = view.checkout?.planKey
  // 결제 수단 변경인지. 결과를 받기 전에는 시작할 때 적어 둔 결제로 안다
  const stored = lastCheckout()
  const card = (view.checkout?.kind ?? (stored?.checkout.id === id ? stored.checkout.kind : undefined)) === 'card_change'
  const checkoutPath = `/account/subscription/checkout${planKey ? `?${new URLSearchParams({ plan: planKey })}` : ''}`
  function recheck() {
    setView({ state: 'checking' })
    setSlow(false)
    setRound((value) => value + 1)
  }
  // 결제창을 닫았거나 등록하지 못했으면 같은 결제로 등록창을 다시 연다. 동의는 이미 받았다
  async function reopen() {
    const stored = lastCheckout()
    // 다시 열 결제가 없으면 결제 수단 변경은 새로 시작하고 구독 결제는 결제 확인으로 돌아간다
    const restart = () => card ? void cardChange.start() : navigate(checkoutPath)
    if (!stored || stored.checkout.id !== id || Date.parse(stored.checkout.expiresAt) <= Date.now()) return restart()
    setReopening(true)
    try {
      await openCardRegistration(stored, (path) => {
        setReopening(false)
        navigate(path, { replace: true })
        setEntry({ authKey: null, customerKey: null, code: new URLSearchParams(path.slice(path.indexOf('?'))).get('code') })
        recheck()
      })
    } catch {
      setReopening(false)
      restart()
    }
  }

  const retryPay = <Button loading={reopening} onClick={() => void reopen()}>다시 결제하기</Button>
  const toCheckout = (label: string) => <Link className={primaryLink} to={checkoutPath}>{label}</Link>
  const toPlans = (primary: boolean) => <Link className={primary ? primaryLink : secondaryLink} to="/account/subscription">플랜 선택</Link>
  const toAccount = <Link className={secondaryLink} to="/account">내 계정</Link>
  const unchanged = '구독은 시작되지 않았고 결제된 금액도 없어요.'
  const next = view.subscription?.nextChargeAt
  const screens: Record<State, { page: string; title: string; text?: ReactNode; actions?: ReactNode }> = {
    checking: { page: '결제 확인', title: '결제를 확인하고 있어요', text: '잠시만 기다려 주세요. 이 화면을 닫아도 결과는 플랜 선택 화면에서 볼 수 있어요' },
    done: {
      page: '구독 완료', title: `${planName(view.subscription?.planKey ?? planKey ?? '')} 플랜 구독이 시작됐어요`,
      text: <>
        {user?.email ? `${user.email} 계정에 적용됐어요.` : '내 계정에 적용됐어요.'}{next && ` 다음 결제일은 ${formatDate(next)}이에요.`}
        {view.subscription?.testMode && ' 테스트 결제라 실제로는 결제되지 않았어요'}
      </>,
      actions: <><Link className={primaryLink} to="/">프로젝트로 돌아가기</Link><Link className={secondaryLink} to="/account/subscription">플랜과 사용량</Link></>,
    },
    declined: { page: '결제 실패', title: '카드 결제가 승인되지 않았어요', text: `${unchanged} 카드 한도나 유효기간을 확인하거나 다른 카드로 다시 시도해 주세요`, actions: <>{toCheckout('다시 결제하기')}{toPlans(false)}</> },
    canceled: { page: '결제 취소', title: '결제를 취소했어요', text: `${unchanged} 원할 때 다시 진행할 수 있어요`, actions: <>{retryPay}{toAccount}</> },
    unknown: {
      page: '결제 확인', title: '결제 결과를 아직 확인하지 못했어요', text: '결제가 됐는지 확인하다가 연결이 끊겼어요. 새로 결제하지 말고 다시 확인을 눌러 주세요',
      actions: <><Button onClick={recheck}>다시 확인</Button><Link className={secondaryLink} to="/account/subscription">플랜과 사용량</Link></>,
    },
    registration: { page: '결제 실패', title: '카드를 등록하지 못했어요', text: `${unchanged} 카드 정보를 확인하고 다시 시도해 주세요`, actions: <>{view.checkout?.status === 'pending' ? retryPay : toCheckout('다시 결제하기')}{toPlans(false)}</> },
    failed: { page: '결제 실패', title: '결제가 완료되지 않았어요', text: `${unchanged} 잠시 뒤 다시 시도해 주세요`, actions: <>{toCheckout('다시 결제하기')}{toPlans(false)}</> },
    provider: { page: '결제 실패', title: '지금은 결제할 수 없어요', text: '결제 서비스에 문제가 있어 결제하지 못했어요. 결제된 금액은 없어요. 잠시 뒤 다시 시도해 주세요', actions: <>{toPlans(true)}{toAccount}</> },
    expired: { page: '결제 확인', title: '결제 시간이 지났어요', text: '결제된 금액은 없어요. 처음부터 다시 진행해 주세요', actions: <>{toCheckout('처음부터 다시')}{toAccount}</> },
    none: { page: '결제 확인', title: '확인할 결제가 없어요', text: '진행 중인 결제를 찾지 못했어요', actions: toPlans(true) },
  }
  const kept = '기존 카드는 그대로예요.'
  const toManage = (primary: boolean) => <Link className={primary ? primaryLink : secondaryLink} to={managePath}>구독 관리</Link>
  const newCard = (label: string) => <Button loading={cardChange.opening} onClick={() => void cardChange.start()}>{label}</Button>
  const reopenCard = <Button loading={reopening} onClick={() => void reopen()}>다시 시도</Button>
  const retryAt = view.subscription?.retry?.nextAttemptAt
  const notRegistered = { page: '결제 수단 변경', title: '새 카드를 등록하지 못했어요', text: `${kept} 다른 카드로 다시 시도해 주세요`, actions: <>{view.checkout?.status === 'pending' ? reopenCard : newCard('다시 시도')}{toManage(false)}</> }
  const cardScreens: typeof screens = {
    checking: { page: '결제 수단 변경', title: '새 카드를 확인하고 있어요', text: '잠시만 기다려 주세요. 이 화면을 닫아도 결과는 구독 관리에서 볼 수 있어요' },
    // 카드는 바뀌었고 밀린 결제만 되지 않았다. 실패로만 보이지 않게 두 사실을 나눠 적는다
    done: view.checkout?.failure ? {
      page: '결제 수단 변경', title: '새 카드로도 결제되지 않았어요',
      text: `카드는 새 카드로 바뀌었어요. ${retryAt ? `결제는 ${formatDay(retryAt)}에 다시 시도해요` : '결제는 아직 되지 않았어요'}`,
      actions: <>{newCard('다른 카드로 변경')}{toManage(false)}</>,
    } : { page: '결제 수단 변경', title: '결제 수단을 바꿨어요', actions: toManage(true) },
    declined: notRegistered, registration: notRegistered, failed: notRegistered,
    canceled: { page: '결제 수단 변경', title: '카드 변경을 취소했어요', text: `${kept} 원할 때 다시 바꿀 수 있어요`, actions: <>{reopenCard}{toManage(false)}</> },
    unknown: {
      page: '결제 수단 변경', title: '새 카드를 아직 확인하지 못했어요', text: '카드가 바뀌었는지 확인하다가 연결이 끊겼어요. 새로 바꾸지 말고 다시 확인을 눌러 주세요',
      actions: <><Button onClick={recheck}>다시 확인</Button>{toManage(false)}</>,
    },
    provider: { page: '결제 수단 변경', title: '지금은 카드를 바꿀 수 없어요', text: `결제 서비스에 문제가 있어 카드를 바꾸지 못했어요. ${kept} 잠시 뒤 다시 시도해 주세요`, actions: toManage(true) },
    expired: { page: '결제 수단 변경', title: '카드 변경 시간이 지났어요', text: `${kept} 처음부터 다시 진행해 주세요`, actions: <>{newCard('처음부터 다시')}{toManage(false)}</> },
    none: screens.none,
  }
  const screen = (card ? cardScreens : screens)[view.state]
  const success = view.state === 'done' && !(card && view.checkout?.failure)

  return (
    <div className={base.page}>
      <header className={base.header}>
        <h1>{screen.page}</h1>
      </header>
      <section className={base.narrow} role="status" aria-labelledby="billing-result">
        <h2 ref={title} tabIndex={-1} className={`${base.resultTitle} ${styles.result} ${success ? base.resultSuccess : ''}`} id="billing-result">{screen.title}</h2>
        <p className={base.note}>{screen.text}</p>
        {view.state === 'checking' && <>
          <div className={styles.progress} aria-hidden="true" />
          {slow && <p className={base.note}>평소보다 오래 걸리고 있어요</p>}
        </>}
        {screen.actions && <div className={base.actions}>{screen.actions}</div>}
        {cardChange.problem && <p role="alert" className={`${plansStyles.notice} ${plansStyles.failed}`}>{cardChange.problem}</p>}
      </section>
    </div>
  )
}
