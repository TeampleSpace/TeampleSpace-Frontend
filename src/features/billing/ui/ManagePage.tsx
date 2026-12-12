import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, Navigate, useLocation } from 'react-router'
import { billingApi, unsettled } from '../../../entities/billing/api.ts'
import { formatDate, formatDay, formatWon, planName } from '../../../entities/billing/model.ts'
import type { Subscription } from '../../../entities/billing/model.ts'
import { useSession } from '../../../entities/session/sessionContext.ts'
import { ApiError } from '../../../shared/api/client.ts'
import { errorMessage } from '../../../shared/ui/errorMessage.ts'
import { Button } from '../../../shared/ui/Button.tsx'
import buttons from '../../../shared/ui/Button.module.css'
import { Modal } from '../../../shared/ui/Modal.tsx'
import page from '../../../shared/ui/PageLayout.module.css'
import base from './BillingPage.module.css'
import plansStyles from './PlanSelection.module.css'
import { useCardChange } from '../cardChange.ts'
import { Usage } from './PlanSelection.tsx'
import { TransactionList } from './TransactionList.tsx'
import { useLoad } from './useLoad.ts'

type Action = 'cancel' | 'resume' | 'refund' | 'clearDowngrade'

const plansPath = '/account/subscription'
const primaryLink = `${buttons.button} ${buttons.primary}`
const secondaryLink = `${buttons.button} ${buttons.secondary}`
// 닫은 무료 전환 알림. 끝난 시각을 적어 두고 같은 알림은 다시 보이지 않는다
const seenKey = 'teamplespace.billing.endedSeen'
const pollMs = 2000
const giveUpMs = 30000
const sayMs = 5000

// 무료 플랜은 이름 뒤에 플랜을 붙여 부른다
const planTitle = (key: string) => `${planName(key)} 플랜`
// 카드사 이름에 카드가 없으면 붙인다
const cardText = (card: Subscription['paymentMethod']) =>
  card ? `${card.cardCompany.endsWith('카드') ? card.cardCompany : `${card.cardCompany}카드`} 끝자리 ${card.last4}` : '등록한 카드가 없어요'

function doneText(action: Action, after: Subscription) {
  const name = planTitle(after.planKey)
  if (action === 'cancel') return after.status === 'free' ? '구독을 해지했어요. 무료 플랜으로 바뀌었어요'
    : `해지를 예약했어요. ${formatDay(after.currentPeriod.end)}까지 ${name}을 쓸 수 있어요`
  if (action === 'resume') return `해지를 취소했어요. ${formatDay(after.nextChargeAt ?? after.currentPeriod.end)}에 다음 결제가 진행돼요`
  if (action === 'clearDowngrade') return `플랜 변경을 취소했어요. ${name}이 계속돼요`
  return undefined
}

// 서버가 보낸 문장은 쓰지 않고 무엇이 안 됐는지와 무엇이 그대로인지 적는다
function failureText(action: Action, error: unknown, pastDue: boolean) {
  // 처리됐는지 모르면 그대로라고 단정하지 않는다
  if (unsettled(error)) return `${{ cancel: '해지', resume: '해지 취소', refund: '환불', clearDowngrade: '플랜 변경 취소' }[action]} 결과를 확인하지 못했어요. 다시 시도해도 한 번만 처리돼요`
  const code = error instanceof ApiError ? error.code : undefined
  if (code === 'RATE_LIMITED') return errorMessage(error)
  if (action === 'refund' && code === 'BILLING_REFUND_NOT_ALLOWED') return '환불 조건이 바뀌어 환불하지 못했어요. 구독은 그대로예요'
  if (code === 'BILLING_CHECKOUT_IN_PROGRESS') return '처리 중인 결제가 있어 지금은 할 수 없어요. 결제가 끝난 뒤 다시 시도해 주세요'
  if (code === 'BILLING_SUBSCRIPTION_NOT_ACTIVE') return action === 'resume'
    ? '이용 기간이 끝나 해지를 취소할 수 없어요. 플랜을 다시 골라 주세요'
    : '구독 상태가 바뀌어 처리하지 못했어요. 최신 상태를 다시 불러왔어요'
  return {
    cancel: pastDue ? '해지하지 못했어요. 구독은 그대로예요' : '해지를 예약하지 못했어요. 구독은 그대로예요',
    resume: '해지를 취소하지 못했어요. 해지 예정은 그대로예요',
    refund: '환불을 처리하지 못했어요. 구독은 그대로예요',
    clearDowngrade: '플랜 변경을 취소하지 못했어요. 변경 예정은 그대로예요',
  }[action]
}

// 환불할 수 없는 이유. 모르는 이유는 환불되지 않는다고만 쓴다
function refundText(mine: Subscription) {
  const refund = mine.refund
  if (!refund || refund.status) return undefined
  const until = `${formatDay(mine.currentPeriod.end)}까지 ${planTitle(mine.planKey)}을 그대로 쓸 수 있어요`
  if (refund.eligible) return `결제한 지 7일이 지나지 않았고 AI 기능을 쓰지 않아 ${formatDate(refund.deadline)}까지 전액 환불받을 수 있어요. 환불받으면 바로 무료 플랜으로 바뀌어요`
  const reason = { period_passed: '결제한 지 7일이 지났어요. ', used: '결제한 뒤에 AI 기능을 썼어요. ', canceled: '결제 서비스에서 이미 취소된 결제예요. ' }[refund.reason ?? ''] ?? ''
  return `이번 결제는 환불되지 않아요. ${reason}${mine.status === 'past_due' ? '' : until}`
}

export function SubscriptionManagePage() {
  const { capabilities } = useSession()
  if (capabilities?.featureFlags.billing !== true) return <Navigate to={plansPath} replace />
  return <Manage />
}

function Manage() {
  const loaded = useLoad(billingApi.subscription)
  const plans = useLoad(billingApi.plans)
  // 요청 응답으로 받은 최신 구독. 처음 읽은 값보다 먼저 쓴다
  const [latest, setLatest] = useState<Subscription>()
  const mine = latest ?? loaded.data
  const [modal, setModal] = useState<'confirm' | 'refund'>()
  const [busy, setBusy] = useState<Action>()
  const [failure, setFailure] = useState<{ action: Action; error: unknown }>()
  // 플랜 변경 화면에서 돌아오면 그 결과를 알림 줄로 보인다
  const location = useLocation()
  const [said, setSaid] = useState<string | undefined>(() => (location.state as { said?: string } | null)?.said)
  const [seen, setSeen] = useState(() => localStorage.getItem(seenKey))
  const [poll, setPoll] = useState(0)
  const lock = useRef(false)
  // 끊긴 요청은 같은 키로 다시 보내 서버가 한 번만 처리하게 한다
  const keys = useRef<Partial<Record<Action, string>>>({})
  const card = useRef<HTMLElement>(null)
  // 창을 닫으면 창이 연 버튼으로 포커스를 돌려놓는데 그 버튼이 사라졌을 수 있다. 창이 닫힌 뒤에 구독 카드로 옮긴다
  // 다른 화면에서 결과를 들고 돌아왔을 때도 구독 카드에서 시작한다
  const focusCard = useRef(Boolean(said))
  useEffect(() => {
    if (!focusCard.current || modal || !card.current) return
    focusCard.current = false
    card.current.focus()
  })
  // 서버가 구독 상태 때문에 거절하면 바뀐 상태를 다시 읽는다
  const cardChange = useCardChange(() => void billingApi.subscription().then(setLatest, () => undefined))

  const refreshing = mine?.refund?.status === 'processing'
  // 환불을 처리하는 동안 2초마다 다시 읽어 끝나면 무료 플랜으로 바꿔 그린다. 30초가 지나면 멈추고 다시 확인을 둔다
  const pollFrom = useRef<number | undefined>(undefined)
  const [stalled, setStalled] = useState(false)
  useEffect(() => {
    if (!refreshing) pollFrom.current = undefined
    if (!refreshing || stalled) return
    const from = pollFrom.current ??= Date.now()
    const timer = setTimeout(() => {
      if (Date.now() - from >= giveUpMs) return setStalled(true)
      billingApi.subscription().then(setLatest, () => undefined).finally(() => setPoll((value) => value + 1))
    }, pollMs)
    return () => clearTimeout(timer)
  }, [refreshing, stalled, poll])
  useEffect(() => {
    if (!said) return
    const timer = setTimeout(() => setSaid(undefined), sayMs)
    return () => clearTimeout(timer)
  }, [said])

  if (!mine) return <div className={base.page}>
    {header}
    {loaded.loading ? <p role="status" className={plansStyles.notice}>구독 정보를 불러오고 있어요</p>
      : <section role="alert" className={base.narrow}>
        <h2>구독 정보를 불러오지 못했어요</h2>
        <div className={base.actions}><Button variant="secondary" onClick={loaded.retry}>다시 시도</Button></div>
      </section>}
  </div>
  const current = mine

  async function act(action: Action) {
    if (lock.current) return
    lock.current = true
    setBusy(action)
    setFailure(undefined)
    const key = keys.current[action] ??= crypto.randomUUID()
    try {
      const { subscription } = await billingApi[action](key)
      // 구독이 바뀌었으니 끊긴 다른 요청의 키도 버린다. 옛 키로 저장된 응답이 새 요청을 대신하지 않게 한다
      keys.current = {}
      setLatest(subscription)
      setModal(undefined)
      setSaid(doneText(action, subscription))
      focusCard.current = true
    } catch (error) {
      // 서버가 거절했으면 다음에는 새 요청으로 보낸다. 결과를 모르면 키를 남겨 다시 시도가 한 번만 처리되게 한다
      if (!unsettled(error)) delete keys.current[action]
      billingApi.subscription().then(setLatest, () => undefined)
      setFailure({ action, error })
    } finally {
      lock.current = false
      setBusy(undefined)
    }
  }

  function closeModal() {
    if (busy) return
    setModal(undefined)
    setFailure(undefined)
  }

  const name = planTitle(current.planKey)
  const amount = plans.data?.plans.find((plan) => plan.planKey === current.planKey)?.amountMinor
  const testMode = plans.data?.testMode || current.testMode
  const ending = current.status === 'active' && current.cancelAtPeriodEnd
  const pastDue = current.status === 'past_due'
  const paid = current.status !== 'free'
  const ended = current.status === 'free' && current.lastEnded && current.lastEnded.at !== seen ? current.lastEnded : undefined
  // 환불을 처리하는 동안만 구독을 바꾸지 않는다. 환불이 실패해도 해지는 할 수 있다
  const settled = !refreshing
  const refundable = Boolean(current.refund?.eligible && !current.refund.status)
  const openRefund = () => { setFailure(undefined); setModal('refund') }

  const failureLine = failure && <div role="alert" className={`${plansStyles.notice} ${plansStyles.failed}`}>
    <p>{failureText(failure.action, failure.error, pastDue)}</p>
    {failure.action === 'refund' && failure.error instanceof ApiError && failure.error.code === 'BILLING_REFUND_NOT_ALLOWED'
      ? refundText(current) && <p>{refundText(current)}</p>
      : !(failure.error instanceof ApiError && ['BILLING_SUBSCRIPTION_NOT_ACTIVE', 'BILLING_REFUND_NOT_ALLOWED'].includes(failure.error.code))
        && <Button variant="text" disabled={Boolean(busy)} onClick={() => void act(failure.action)}>다시 시도</Button>}
  </div>

  function dismiss() {
    if (!ended) return
    localStorage.setItem(seenKey, ended.at)
    setSeen(ended.at)
    // 누른 버튼이 사라지니 포커스를 구독 카드로 옮긴다
    card.current?.focus()
  }

  // 머리말 아래 알림은 한 번에 하나만 보인다
  const notice: { title: string; text?: string; action?: ReactNode } | undefined = refreshing
    ? stalled ? {
      title: '환불을 처리하고 있어요', text: '아직 처리 결과를 확인하지 못했어요. 잠시 뒤 다시 확인해 주세요',
      action: <Button variant="secondary" onClick={() => { pollFrom.current = undefined; setStalled(false); card.current?.focus() }}>다시 확인</Button>,
    } : { title: '환불을 처리하고 있어요', text: '끝나면 무료 플랜으로 바뀌어요. 처리하는 동안에는 무료 플랜의 한도로 쓸 수 있어요' }
    : current.refund?.status === 'failed' ? { title: '환불을 처리하지 못했어요', text: `${name}은 그대로예요. 환불은 다시 요청할 수 없어 문의로 처리해요` }
      : ending ? {
        title: `${formatDate(current.currentPeriod.end)}에 구독이 끝나요`,
        text: `그날까지는 ${name}을 그대로 쓸 수 있고 다음 결제는 나가지 않아요. 계속 쓰려면 해지를 취소해 주세요`,
        action: <Button loading={busy === 'resume'} onClick={() => void act('resume')}>해지 취소</Button>,
      }
        : pastDue ? {
          title: '이번 달 결제에 실패했어요',
          // 결제 수단 변경은 구독 카드의 결제 수단 줄에 하나만 둔다
          text: current.retry
            ? `${formatDay(current.retry.nextAttemptAt)}에 다시 시도해요. ${current.retry.maxAttempts}번 중 ${current.retry.attempt}번째 시도예요. 끝까지 결제되지 않으면 무료 플랜으로 바뀌고 그때까지는 ${name}을 그대로 쓸 수 있어요`
            : '결제가 되지 않아 다시 시도하고 있어요',
        }
          : ended ? ended.reason === 'refunded' ? {
            title: '환불하고 무료 플랜으로 바꿨어요', text: '환불 금액은 카드사에 따라 며칠 뒤에 들어올 수 있어요',
            action: <Button variant="secondary" onClick={dismiss}>닫기</Button>,
          } : {
            title: ended.reason === 'payment_failed' ? `결제가 되지 않아 ${formatDay(ended.at)}에 무료 플랜으로 바뀌었어요` : `${formatDay(ended.at)}에 구독이 끝나 무료 플랜으로 바뀌었어요`,
            text: '프로젝트와 PPT, 올린 자료는 그대로 있어요. 무료 한도를 넘는 동안에는 새 프로젝트 만들기와 새 자료 올리기만 할 수 없어요',
            action: <><Link className={primaryLink} to={plansPath}>플랜 선택</Link><Button variant="secondary" onClick={dismiss}>닫기</Button></>,
          } : undefined

  const refund = refundText(current)
  return <div className={base.page}>
    {header}
    {testMode && <p className={plansStyles.notice}><span className={plansStyles.test}>테스트</span>테스트 결제 모드예요. 카드를 등록해도 실제로 결제되지 않아요</p>}
    {notice && <section className={`${base.banner} ${base.split}`} aria-labelledby="manage-notice">
      <div><p className={base.status} id="manage-notice">{notice.title}</p>{notice.text && <p>{notice.text}</p>}</div>
      {notice.action && <div className={base.actions}>{notice.action}</div>}
    </section>}
    {said && <p role="status" className={plansStyles.notice}>{said}</p>}
    {!modal && failureLine}
    {cardChange.problem && <p role="alert" className={`${plansStyles.notice} ${plansStyles.failed}`}>{cardChange.problem}</p>}
    <div className={base.manage}>
      <section ref={card} tabIndex={-1} className={`${base.plan} ${base.focusable}`} aria-labelledby="manage-plan">
        <div className={base.planHead}>
          <h2 id="manage-plan">{name}</h2>
          {pastDue ? <p className={base.badge} data-tone="failed">결제 실패</p>
            : ending ? <p className={base.badge} data-tone="ending">해지 예정</p>
              : paid && <p className={base.badge}>이용 중</p>}
        </div>
        <dl className={base.details}>
          {amount !== undefined && <div><dt>월 요금</dt><dd>{formatWon(amount)}{paid && ', 부가세 포함'}</dd></div>}
          {ending ? <div><dt>이용 종료일</dt><dd>{formatDate(current.currentPeriod.end)}</dd></div>
            : pastDue ? current.retry && <div><dt>다시 시도하는 날</dt><dd>{formatDate(current.retry.nextAttemptAt)}</dd></div>
              : paid && <div><dt>다음 결제일</dt><dd>{formatDate(current.nextChargeAt ?? current.currentPeriod.end)}</dd></div>}
          {current.pendingPlan && <div><dt>변경 예정</dt><dd className={base.split}>
            {formatDay(current.pendingPlan.effectiveAt)}부터 {planTitle(current.pendingPlan.planKey)}
            {settled && <Button variant="text" loading={busy === 'clearDowngrade'} onClick={() => void act('clearDowngrade')}>변경 취소</Button>}
          </dd></div>}
          <div><dt>결제 수단</dt><dd className={base.split}>
            {cardText(current.paymentMethod)}
            {/* 해지 예정과 환불 처리 중에는 바꾸지 않는다 */}
            {paid && !ending && settled && <Button variant="text" loading={cardChange.opening} onClick={() => void cardChange.start()}>결제 수단 변경</Button>}
          </dd></div>
        </dl>
        <div className={base.actions}>
          {!paid ? <Link className={primaryLink} to={plansPath}>플랜 선택</Link>
            : ending ? <>
              <Button variant="secondary" loading={busy === 'resume'} onClick={() => void act('resume')}>해지 취소</Button>
              {/* 해지를 예약한 뒤에도 환불 기한 안이면 바로 환불받을 수 있다 */}
              {refundable && <Button variant="dangerText" disabled={Boolean(busy)} onClick={openRefund}>환불받고 바로 해지</Button>}
            </>
              : settled && <>
                {!pastDue && <Link className={secondaryLink} to={plansPath}>플랜 변경</Link>}
                {/* 결제 재시도 중에는 누르면 바로 해지되니 창과 같은 이름을 쓴다 */}
                <Button variant="text" onClick={() => { setFailure(undefined); setModal('confirm') }}>{pastDue ? '해지' : '해지 예약'}</Button>
              </>}
        </div>
      </section>
      <Usage subscription={current} title="이번 달 이용량" stacked />
    </div>
    {/* 구독이 바뀌면 새 결제나 환불 기록이 생겼을 수 있어 다시 읽는다 */}
    <TransactionList key={`${current.status} ${current.lastEnded?.at ?? ''} ${current.refund?.status ?? ''}`} />

    <Modal open={modal === 'confirm'} size="confirm" onClose={closeModal}
      title={pastDue ? '구독을 해지할까요?' : '구독 해지를 예약할까요?'}
      footer={<>
        <Button disabled={Boolean(busy)} onClick={closeModal}>계속 이용</Button>
        <Button variant="secondary" loading={busy === 'cancel'} onClick={() => void act('cancel')}>{pastDue ? '해지' : '해지 예약'}</Button>
        {refundable && <Button variant="dangerText" className={base.end} disabled={Boolean(busy)} onClick={openRefund}>환불받고 바로 해지</Button>}
      </>}>
      <div className={base.modalText}>
        {pastDue ? <p>결제되지 않은 기간이라 해지하면 바로 무료 플랜으로 바뀌어요</p>
          : <p>{formatDate(current.currentPeriod.end)}까지는 {name}을 그대로 쓸 수 있고 다음 결제는 나가지 않아요</p>}
        <p>만든 프로젝트와 PPT, 올린 자료는 지워지지 않아요. 무료 한도를 넘는 동안에는 새 프로젝트 만들기와 새 자료 올리기만 할 수 없어요</p>
        {!pastDue && <p>해지 예약은 결제일 전까지 구독 관리에서 취소할 수 있어요</p>}
        {refund && <p className={base.divided}>{refund}</p>}
        {modal === 'confirm' && failureLine}
      </div>
    </Modal>
    <Modal open={modal === 'refund'} size="confirm" onClose={closeModal} title="환불하고 지금 해지할까요?"
      description={`환불하면 ${name}의 한도가 바로 사라지고 무료 플랜으로 바뀌어요. 되돌릴 수 없어요`}
      footer={<>
        <Button variant="secondary" data-autofocus disabled={Boolean(busy)} onClick={closeModal}>취소</Button>
        <Button variant="danger" loading={busy === 'refund'} onClick={() => void act('refund')}>{busy === 'refund' ? '환불하고 있어요' : '환불하고 해지'}</Button>
      </>}>
      {modal === 'refund' && failureLine}
    </Modal>
  </div>
}

const header = <header className={base.header}>
  <h1>구독 관리</h1>
  <Link className={page.back} to="/account">내 계정</Link>
</header>
