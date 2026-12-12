import { useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Button } from '../../../shared/ui/Button.tsx'
import buttons from '../../../shared/ui/Button.module.css'
import { billingApi } from '../../../entities/billing/api.ts'
import {
  changeBlocked, formatAmount, formatDate, formatDay, formatLastDay, formatSize, formatWon, metrics, planName, planNames,
} from '../../../entities/billing/model.ts'
import type { BillingPlan, Metric, Subscription } from '../../../entities/billing/model.ts'
import base from './BillingPage.module.css'
import styles from './PlanSelection.module.css'
import { useCardChange } from '../cardChange.ts'
import { useLoad } from './useLoad.ts'

const managePath = '/account/subscription/manage'
const manageLink = `${buttons.button} ${buttons.text} ${styles.manage}`

// 결제 설정이 켜진 서버의 요금제와 내 사용량. 금액과 한도는 서버 값만 쓴다
export function PlanSelection() {
  const plans = useLoad(billingApi.plans)
  const subscription = useLoad(billingApi.subscription)
  const noticeId = useId()
  // 다시 시도 버튼이 사라져도 포커스가 그 자리에 남게 한다
  const usageSlot = useRef<HTMLDivElement>(null)
  const plansSlot = useRef<HTMLDivElement>(null)
  const testMode = plans.data?.testMode || subscription.data?.testMode
  const cardChange = useCardChange(subscription.retry)
  const mine = subscription.data
  const blocked = changeBlocked(mine)
  return <div className={base.page}>
    <header className={base.header}>
      <h1>플랜 선택</h1>
      <div><Link className={`${buttons.button} ${buttons.secondary}`} to="/account">내 계정</Link></div>
    </header>
    {testMode && <p className={styles.notice}><span className={styles.test}>테스트</span>테스트 결제 모드예요. 카드를 등록해도 실제로 결제되지 않아요</p>}
    <p className={base.note}>구독은 내 계정에만 적용돼요. 초대받은 프로젝트의 PPT 수정은 플랜과 관계없이 할 수 있어요</p>

    <div ref={usageSlot} tabIndex={-1} className={styles.slot}>
    {subscription.loading ? <p role="status" className={styles.notice}>사용량을 불러오고 있어요</p>
      : subscription.data ? <Usage subscription={subscription.data}>
        {subscription.data.status !== 'free' && <Link className={manageLink} to={managePath}>구독 관리</Link>}
      </Usage>
        : <div role="alert" className={`${styles.notice} ${styles.failed}`}>
          <p>사용량을 불러오지 못했어요</p>
          <Button variant="text" onClick={() => { usageSlot.current?.focus(); subscription.retry() }}>다시 시도</Button>
        </div>}
    </div>

    <div ref={plansSlot} tabIndex={-1} className={styles.slot}>
    {plans.loading ? <p role="status" className={styles.notice}>요금제를 불러오고 있어요</p>
      : plans.data ? <>
        {!plans.data.checkoutEnabled ? <p id={noticeId} className={styles.notice}>결제는 준비 중이에요. 지금은 요금제와 내 사용량만 볼 수 있어요</p>
          : blocked && <div className={styles.notice}>
            <p id={noticeId}>{blocked}</p>
            <span className={styles.manage}>
              {mine?.status === 'past_due' && <Button variant="text" loading={cardChange.opening} onClick={() => void cardChange.start()}>결제 수단 변경</Button>}
              <Link className={`${buttons.button} ${buttons.text}`} to={managePath}>구독 관리</Link>
            </span>
          </div>}
        {cardChange.problem && <p role="alert" className={`${styles.notice} ${styles.failed}`}>{cardChange.problem}</p>}
        <ul className={styles.plans}>
          {plans.data.plans.map((plan) => <PlanCard key={plan.planKey} plan={plan} mine={mine?.planKey} pending={mine?.pendingPlan}
            mineAmount={plans.data?.plans.find((item) => item.planKey === mine?.planKey)?.amountMinor ?? 0}
            closed={!plans.data?.checkoutEnabled || Boolean(blocked)} reasonId={noticeId} />)}
        </ul>
      </>
        : <div role="alert" className={`${styles.notice} ${styles.failed}`}>
          <p>요금제를 불러오지 못했어요</p>
          <Button variant="secondary" onClick={() => { plansSlot.current?.focus(); plans.retry() }}>다시 시도</Button>
        </div>}
    </div>

    <section className={styles.counting} aria-labelledby={`${noticeId}-counting`}>
      <h2 id={`${noticeId}-counting`}>횟수는 이렇게 세요</h2>
      <p>PPT 생성 한 건이 1회예요. 자료 요약, 조사, 출처 대조, 발표 대본 만들기는 자료 요약과 조사에서 한 건에 1회를 써요. 목차 만들기와 슬라이드 AI 수정은 세지 않아요. 실패하거나 취소된 작업은 차감하지 않고, 남은 횟수는 다음 달로 넘어가지 않아요.</p>
      <p>표시 가격은 부가세를 포함한 금액이에요. 월 구독만 있고 생성 한 건은 최대 30장까지 만들 수 있어요.</p>
    </section>
  </div>
}

// 구독 관리에서는 좁은 칸에 한 줄씩 쌓는다
export function Usage({ subscription, title = '이번 달 사용량', stacked, children }: { subscription: Subscription; title?: string; stacked?: boolean; children?: ReactNode }) {
  const titleId = useId()
  const { planKey, currentPeriod, usage } = subscription
  return <section className={styles.usage} aria-labelledby={titleId}>
    <div className={styles.usageHead}>
      <h2 id={titleId}>{title}</h2>
      <p>{planName(planKey)} 플랜, {formatDay(currentPeriod.start)}부터 {formatLastDay(currentPeriod.end)}까지</p>
      {children}
    </div>
    <ul className={styles.meters} data-stacked={stacked || undefined}>
      {metrics.filter((metric) => usage[metric.key]).map((metric) => <Meter key={metric.key} metric={metric} {...usage[metric.key]} />)}
    </ul>
    <p className={styles.caption}>횟수는 {formatDate(currentPeriod.end)}에 다시 채워져요</p>
  </section>
}

function Meter({ metric, used, limit }: { metric: Metric; used: number; limit: number | null }) {
  const full = limit !== null && used >= limit
  const usedText = metric.unit === 'bytes' ? formatSize(used) : String(used)
  return <li className={styles.meter}>
    <p className={styles.meterHead}>
      <span>{metric.label}</span>
      <span>{limit === null ? formatAmount(metric, used) : `${usedText} / ${formatAmount(metric, limit)}`}</span>
    </p>
    {limit !== null && <div className={styles.bar} aria-hidden="true">
      <span data-full={full || undefined} style={{ width: `${limit ? Math.min(100, (used / limit) * 100) : 100}%` }} />
    </div>}
    <p className={styles.left} data-full={full || undefined}>
      {limit === null ? '제한 없음' : full ? '모두 썼어요' : `${formatAmount(metric, limit - used)} 남음`}
    </p>
  </li>
}

function limitLine(metric: Metric, limit: number | null) {
  if (limit === null) return `${metric.planLabel} 무제한`
  if (metric.unit === 'bytes') return `${metric.planLabel} ${formatSize(limit)}`
  if (metric.unit === '회') return `${metric.planLabel} 월 ${limit}회`
  return `${metric.planLabel} ${limit}개${limit > 1 ? '까지' : ''}`
}

// 일반으로, 프로로처럼 받침에 맞춰 조사를 붙인다
function toPlan(name: string) {
  const code = name.charCodeAt(name.length - 1) - 0xac00
  const final = code >= 0 && code < 11172 ? code % 28 : 0
  return `${name}${final && final !== 8 ? '으로' : '로'}`
}

// mine은 내 플랜이다. 사용량을 읽지 못하면 모르는 채로 두고 시작 버튼을 보인다. 이미 구독 중이면 결제 확인에서 알린다
// pending은 다음 결제일부터 바뀌도록 예약한 플랜이다. 같은 예약을 다시 누르지 않게 버튼 대신 예정일을 적는다
function PlanCard({ plan, mine, pending, mineAmount, closed, reasonId }: {
  plan: BillingPlan; mine?: string; pending?: Subscription['pendingPlan']; mineAmount: number; closed: boolean; reasonId: string
}) {
  const titleId = useId()
  const name = planName(plan.planKey)
  const current = plan.planKey === mine
  const start = !mine || mine === 'free'
  const label = start ? `${name} 시작하기` : `${toPlan(name)} 변경`
  // 시작과 상위 변경은 주요 버튼, 하위 변경은 보조 버튼이다
  const variant = start || plan.amountMinor > mineAmount ? 'primary' : 'secondary'
  return <li className={styles.card} aria-labelledby={titleId}>
    <div className={styles.cardHead}>
      <h2 id={titleId}>{name}</h2>
      <p className={styles.price}><strong>{formatWon(plan.amountMinor)}</strong>매월</p>
      {planNames[plan.planKey] && <p className={base.note}>{planNames[plan.planKey].lead}</p>}
    </div>
    <ul className={styles.features}>
      {metrics.filter((metric) => metric.key in plan.limits).map((metric) => <li key={metric.key}>{limitLine(metric, plan.limits[metric.key])}</li>)}
      {/* 모든 플랜에 같은 기능이라 서버 값 없이 적는다. 템플릿 수는 서버 값이 생기면 더한다 */}
      <li>PPT 수정과 PPTX, PDF 내보내기</li>
    </ul>
    {current ? <p className={styles.current}>현재 플랜</p>
      : pending?.planKey === plan.planKey ? <p className={styles.current}>{formatDay(pending.effectiveAt)}부터 변경 예정</p>
      : start && plan.amountMinor === 0 ? null
      // 결제를 열기 전이나 플랜을 바꾸지 못하는 동안에는 버튼을 막는다
      : !closed ? <Link className={`${buttons.button} ${buttons[variant]} ${styles.start}`}
        to={`/account/subscription/${start ? 'checkout' : 'change'}?${new URLSearchParams({ plan: plan.planKey })}`}>{label}</Link>
        : <Button className={styles.start} variant={variant} disabled aria-describedby={reasonId}>{label}</Button>}
  </li>
}
