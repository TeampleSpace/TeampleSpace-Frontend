import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { billingApi } from '../../../entities/billing/api.ts'
import { formatWon, planName } from '../../../entities/billing/model.ts'
import type { CheckoutStart } from '../../../entities/billing/model.ts'
import { useSession } from '../../../entities/session/sessionContext.ts'
import { ApiError } from '../../../shared/api/client.ts'
import { Button } from '../../../shared/ui/Button.tsx'
import buttons from '../../../shared/ui/Button.module.css'
import { Modal } from '../../../shared/ui/Modal.tsx'
import { errorMessage } from '../../../shared/ui/errorMessage.ts'
import page from '../../../shared/ui/PageLayout.module.css'
import { lastCheckout, openCardRegistration, rememberCheckout, returnPath } from '../toss.ts'
import base from './BillingPage.module.css'
import styles from './Checkout.module.css'
import plansStyles from './PlanSelection.module.css'
import { useLoad } from './useLoad.ts'

const plansPath = '/account/subscription'
const primaryLink = `${buttons.button} ${buttons.primary}`
const secondaryLink = `${buttons.button} ${buttons.secondary}`
type Consent = 'renewal' | 'refund'
// 아직 카드 등록 시간이 남은 결제만 다시 쓴다
const unexpired = (start?: CheckoutStart) => start && Date.parse(start.checkout.expiresAt) > Date.now() ? start : undefined

// 고른 플랜의 정기 결제 동의와 결제 요약. 금액은 서버 값만 쓰고 카드는 결제 서비스 화면에서 받는다
export function CheckoutPage() {
  const { capabilities } = useSession()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const plans = useLoad(billingApi.plans)
  const subscription = useLoad(billingApi.subscription)
  const [agreed, setAgreed] = useState<Record<Consent, boolean>>({ renewal: false, refund: false })
  const [viewing, setViewing] = useState<Consent>()
  const [opening, setOpening] = useState(false)
  const [problem, setProblem] = useState<'open' | 'changed'>()
  const [blocked, setBlocked] = useState<'progress' | 'subscribed'>()
  // 응답을 받지 못해 다시 누르면 같은 결제를 돌려받도록 같은 키를 쓴다
  const key = useRef<string>(undefined)
  // 서버가 돌려준 대기 중 결제의 금액이 화면과 달랐던 결제. 그 금액으로 다시 동의받고 이 결제로 등록창을 연다
  const [held, setHeld] = useState<CheckoutStart>()
  // 요청 제한에 걸리면 알려 준 시간 동안 결제를 다시 시작하지 않는다
  const [limited, setLimited] = useState<{ text: string; seconds: number }>()
  const waiting = Boolean(limited?.seconds)
  useEffect(() => {
    if (!limited?.seconds) return
    const timer = window.setTimeout(() => setLimited((current) => current && { ...current, seconds: 0 }), limited.seconds * 1000)
    return () => window.clearTimeout(timer)
  }, [limited])
  // 결제 시도 뒤 화면이 바뀌면 바뀐 안내에서 다음에 누를 곳으로 포커스를 옮긴다. 다시 읽는 중이면 그려질 때까지 기다린다
  const focusTo = useRef<string>(undefined)
  useEffect(() => {
    const target = focusTo.current && document.getElementById(focusTo.current)
    if (!target) return
    focusTo.current = undefined
    target.focus()
  })

  const plan = plans.data?.plans.find((item) => item.planKey === params.get('plan'))
  if (capabilities?.featureFlags.billing !== true) return <Navigate to={plansPath} replace />
  // 모르는 플랜, 무료 플랜, 결제를 열기 전에는 플랜 선택으로 돌아간다
  if (plans.data && (!plan || plan.amountMinor === 0 || !plans.data.checkoutEnabled)) return <Navigate to={plansPath} replace />

  const mine = subscription.data
  const testMode = plans.data?.testMode || mine?.testMode
  const ready = agreed.renewal && agreed.refund
  // 사용자가 보고 동의하는 금액. 실제 청구 금액과 항상 같아야 한다
  const amount = held?.checkout.amountMinor ?? plan?.amountMinor ?? 0
  const terms = capabilities.legalDocuments.find((doc) => doc.type === 'terms')

  // 금액이나 약관이 바뀌었으니 새 값을 읽고 동의를 다시 받는다
  function changed(reload = true) {
    key.current = undefined
    setAgreed({ renewal: false, refund: false })
    setProblem('changed')
    focusTo.current = 'checkout-renewal'
    if (reload) {
      setHeld(undefined)
      plans.retry()
    }
  }

  async function pay() {
    if (!plan || !plans.data || !ready || opening || waiting) return
    setOpening(true)
    setProblem(undefined)
    setLimited(undefined)
    key.current ??= crypto.randomUUID()
    try {
      // 잡아 둔 결제는 다시 시작하지 않고 그대로 쓴다. 만료됐으면 버리고 처음부터 한다
      const start = unexpired(held) ?? await billingApi.startCheckout({
        kind: 'subscribe', planKey: plan.planKey, planVersion: plans.data.planVersion, termsVersion: plans.data.termsVersion, termsAccepted: true,
      }, key.current)
      // 돌려받은 결제의 금액이 동의받은 금액과 다르면 그 결제를 잡아 두고 그 금액으로 다시 동의받는다
      if (start.checkout.planKey !== plan.planKey || start.checkout.amountMinor !== amount) {
        setOpening(false)
        // 다른 요금제의 결제면 잡아 두지 않고 요금제를 다시 읽는다
        if (start.checkout.planKey !== plan.planKey) return changed()
        setHeld(start)
        return changed(false)
      }
      rememberCheckout(start)
      // 결제 서비스 화면으로 옮겨 가는 동안 버튼을 막아 둔다
      await openCardRegistration(start, (path) => navigate(path))
    } catch (error) {
      setOpening(false)
      focusTo.current = 'checkout-retry'
      if (!(error instanceof ApiError)) return setProblem('open')
      key.current = undefined
      if (error.code === 'VERSION_CONFLICT' || error.code === 'REQUIRED_CONSENT') changed()
      else if (error.code === 'BILLING_CHECKOUT_IN_PROGRESS' || error.code === 'BILLING_SUBSCRIPTION_EXISTS') {
        focusTo.current = 'checkout-blocked'
        if (error.code === 'BILLING_CHECKOUT_IN_PROGRESS') setBlocked('progress')
        else {
          setBlocked('subscribed')
          subscription.retry()
        }
      } else {
        if (error.code === 'RATE_LIMITED') setLimited({ text: errorMessage(error), seconds: error.retryAfterSeconds ?? 0 })
        setProblem('open')
      }
    }
  }

  const header = <header className={base.header}>
    <h1>결제 확인</h1>
    <Link className={page.back} to={plansPath}>플랜 선택</Link>
  </header>
  const testNotice = testMode && <p className={plansStyles.notice}><span className={plansStyles.test}>테스트</span>테스트 결제 모드예요. 카드를 등록해도 실제로 결제되지 않아요</p>

  if (blocked === 'progress') {
    const pending = lastCheckout()
    return <div className={base.page}>
      {header}
      <section className={base.narrow} aria-labelledby="checkout-blocked">
        <h2 className={base.resultTitle} id="checkout-blocked" tabIndex={-1}>진행 중인 결제가 있어요</h2>
        <p className={base.note}>다른 창에서 시작한 결제가 아직 끝나지 않았어요. 새로 결제하지 않아도 돼요</p>
        <div className={base.actions}>
          {pending && <Link className={primaryLink} to={returnPath(pending.checkout.id)}>결제 결과 확인</Link>}
          <Link className={secondaryLink} to="/account">내 계정</Link>
        </div>
      </section>
    </div>
  }
  // 이미 구독 중이면 새로 결제하지 않는다
  if (blocked === 'subscribed' || (mine && mine.status !== 'free')) {
    return <div className={base.page}>
      {header}
      <section className={base.narrow} aria-labelledby="checkout-blocked">
        <h2 className={base.resultTitle} id="checkout-blocked" tabIndex={-1}>{mine && mine.planKey !== 'free' ? `이미 ${planName(mine.planKey)} 플랜을 쓰고 있어요` : '이미 구독하고 있어요'}</h2>
        <div className={base.actions}><Link className={primaryLink} to={plansPath}>플랜 보기</Link></div>
      </section>
    </div>
  }

  return <div className={base.page}>
    {header}
    {testNotice}
    {problem === 'changed' && <p role="status" className={plansStyles.notice}>결제 정보가 바뀌었어요. 금액을 다시 확인해 주세요</p>}
    {plans.loading ? <p role="status" className={plansStyles.notice}>결제 정보를 불러오고 있어요</p>
      : !plan ? <div role="alert" className={`${plansStyles.notice} ${plansStyles.failed}`}>
        <p>결제 정보를 불러오지 못했어요</p>
        <Button variant="secondary" onClick={plans.retry}>다시 시도</Button>
      </div>
        : <div className={base.columns}>
          <section className={base.plan} aria-labelledby="checkout-plan">
            <div className={styles.planHead}>
              <h2 id="checkout-plan">{planName(plan.planKey)} 플랜</h2>
              <p className={styles.price}><strong>{formatWon(amount)}</strong>매월</p>
              <p className={base.note}>매월 자동으로 결제되고 언제든 해지할 수 있어요</p>
            </div>
            <fieldset className={styles.consents}>
              <legend>필수 동의</legend>
              {([['renewal', '정기 결제와 자동 갱신에 동의합니다 (필수)'], ['refund', '이용약관과 해지, 환불 안내를 확인했습니다 (필수)']] as const).map(([id, label]) =>
                <div key={id} className={styles.consent}>
                  <label>
                    <input type="checkbox" id={`checkout-${id}`} checked={agreed[id]} disabled={opening}
                      // 값은 누른 때 읽는다. 갱신 함수 안에서 읽으면 그 사이 React가 되돌린 값을 읽을 수 있다
                      onChange={(event) => { const checked = event.target.checked; setAgreed((current) => ({ ...current, [id]: checked })) }} />
                    {label}
                  </label>
                  <Button variant="text" aria-label={`${label} 보기`} onClick={() => setViewing(id)}>보기</Button>
                </div>)}
            </fieldset>
          </section>
          <section className={base.panel} aria-labelledby="checkout-summary">
            <h2 id="checkout-summary">결제 요약</h2>
            {problem === 'open' && <div role="alert" className={`${plansStyles.notice} ${plansStyles.failed}`}>
              <p>{limited ? `${limited.text}. 결제된 금액은 없어요` : '결제창을 열지 못했어요. 결제된 금액은 없어요'}</p>
              <Button variant="text" id="checkout-retry" onClick={() => void pay()} disabled={!ready} aria-disabled={waiting}>다시 시도</Button>
            </div>}
            <dl className={styles.summary}>
              <div><dt>{planName(plan.planKey)} 플랜</dt><dd className={styles.amount}>{formatWon(amount)}</dd></div>
            </dl>
            <p className={base.caption}>오늘 결제 금액, 부가세 포함. 다음 달 같은 날부터 매월 자동으로 결제돼요</p>
            {testMode && <p className={base.caption}>테스트 결제라 실제 금액은 빠져나가지 않아요</p>}
            <Button className={base.purchase} disabled={!ready} aria-disabled={opening || waiting} aria-describedby={ready ? undefined : 'checkout-hint'} onClick={() => void pay()}>
              {opening ? '결제창을 여는 중이에요' : '결제 서비스로 이동'}
            </Button>
            {!ready && <p id="checkout-hint" className={base.caption}>필수 항목에 모두 동의하면 결제할 수 있어요</p>}
            <p className={base.caption}>카드 정보는 결제 서비스 화면에서 입력하고 TeamPleSpace에는 저장하지 않아요</p>
          </section>
        </div>}
    {plan && <Modal open={viewing !== undefined} title={viewing === 'refund' ? '해지와 환불 안내' : '정기 결제와 자동 갱신 안내'} onClose={() => setViewing(undefined)}>
      {/* 법률 검토 전의 초안이고 테스트 결제에만 쓴다 */}
      {viewing === 'refund' ? <>
        <ol className={styles.terms}>
          <li>해지는 구독 관리에서 언제든 예약할 수 있습니다. 해지를 예약해도 결제한 기간이 끝날 때까지 이용할 수 있고 다음 결제는 진행되지 않습니다</li>
          <li>결제 후 7일 안에 AI 호출을 쓰지 않았으면 전액 환불받을 수 있습니다. 그 밖에는 환불되지 않습니다</li>
          <li>무료 플랜으로 바뀌어도 만든 프로젝트와 PPT, 올린 자료는 지워지지 않습니다</li>
          <li>카드 정보는 결제 서비스가 보관하고 TeamPleSpace는 카드 번호를 저장하지 않습니다</li>
        </ol>
        {terms && <a href={terms.url} target="_blank" rel="noreferrer">이용약관 보기</a>}
      </> : <ol className={styles.terms}>
        <li>오늘 {formatWon(amount)}이 결제되고, 다음 달 같은 날부터 매월 같은 금액이 등록한 카드로 자동 결제됩니다</li>
        <li>구독은 해지하기 전까지 매월 자동으로 갱신됩니다</li>
        <li>결제가 되지 않으면 3일 간격으로 최대 3회 다시 시도하고, 끝내 결제되지 않으면 무료 플랜으로 바뀝니다</li>
        <li>표시 금액은 부가세를 포함한 금액입니다</li>
      </ol>}
    </Modal>}
  </div>
}
