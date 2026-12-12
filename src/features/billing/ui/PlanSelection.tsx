import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Button } from '../../../shared/ui/Button.tsx'
import buttons from '../../../shared/ui/Button.module.css'
import { billingApi } from '../../../entities/billing/api.ts'
import {
  formatAmount, formatDate, formatDay, formatLastDay, formatSize, formatWon, metrics, planName, planNames,
} from '../../../entities/billing/model.ts'
import type { BillingPlan, Metric, Subscription } from '../../../entities/billing/model.ts'
import base from './BillingPage.module.css'
import styles from './PlanSelection.module.css'

// 요청 하나를 읽고 다시 시도할 수 있게 한다. 다시 시도하면 이전 결과를 내린다
function useLoad<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ attempt: number; data?: T; failed?: boolean }>()
  useEffect(() => {
    const controller = new AbortController()
    load(controller.signal).then(
      (data) => setResult({ attempt, data }),
      () => { if (!controller.signal.aborted) setResult({ attempt, failed: true }) },
    )
    return () => controller.abort()
  }, [attempt, load])
  const current = result?.attempt === attempt ? result : undefined
  return { loading: !current, data: current?.data, retry: () => setAttempt((value) => value + 1) }
}

// 결제 설정이 켜진 서버의 요금제와 내 사용량. 금액과 한도는 서버 값만 쓴다
export function PlanSelection() {
  const plans = useLoad(billingApi.plans)
  const subscription = useLoad(billingApi.subscription)
  const noticeId = useId()
  // 다시 시도 버튼이 사라져도 포커스가 그 자리에 남게 한다
  const usageSlot = useRef<HTMLDivElement>(null)
  const plansSlot = useRef<HTMLDivElement>(null)
  const testMode = plans.data?.testMode || subscription.data?.testMode
  return <div className={base.page}>
    <header className={base.header}>
      <h1>플랜 선택</h1>
      <div><Link className={`${buttons.button} ${buttons.secondary}`} to="/account">내 계정</Link></div>
    </header>
    {testMode && <p className={styles.notice}><span className={styles.test}>테스트</span>테스트 결제 모드예요. 카드를 등록해도 실제로 결제되지 않아요</p>}
    <p className={base.note}>구독은 내 계정에만 적용돼요. 초대받은 프로젝트의 PPT 수정은 플랜과 관계없이 할 수 있어요</p>

    <div ref={usageSlot} tabIndex={-1} className={styles.slot}>
    {subscription.loading ? <p role="status" className={styles.notice}>사용량을 불러오고 있어요</p>
      : subscription.data ? <Usage subscription={subscription.data} />
        : <div role="alert" className={`${styles.notice} ${styles.failed}`}>
          <p>사용량을 불러오지 못했어요</p>
          <Button variant="text" onClick={() => { usageSlot.current?.focus(); subscription.retry() }}>다시 시도</Button>
        </div>}
    </div>

    <div ref={plansSlot} tabIndex={-1} className={styles.slot}>
    {plans.loading ? <p role="status" className={styles.notice}>요금제를 불러오고 있어요</p>
      : plans.data ? <>
        {!plans.data.checkoutEnabled && <p id={noticeId} className={styles.notice}>결제는 준비 중이에요. 지금은 요금제와 내 사용량만 볼 수 있어요</p>}
        <ul className={styles.plans}>
          {plans.data.plans.map((plan) => <PlanCard key={plan.planKey} plan={plan} current={plan.planKey === subscription.data?.planKey}
            closed={!plans.data?.checkoutEnabled} reasonId={noticeId} />)}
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

function Usage({ subscription }: { subscription: Subscription }) {
  const titleId = useId()
  const { planKey, currentPeriod, usage } = subscription
  return <section className={styles.usage} aria-labelledby={titleId}>
    <div className={styles.usageHead}>
      <h2 id={titleId}>이번 달 사용량</h2>
      <p>{planName(planKey)} 플랜, {formatDay(currentPeriod.start)}부터 {formatLastDay(currentPeriod.end)}까지</p>
    </div>
    <ul className={styles.meters}>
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

function PlanCard({ plan, current, closed, reasonId }: { plan: BillingPlan; current: boolean; closed: boolean; reasonId: string }) {
  const titleId = useId()
  const name = planName(plan.planKey)
  return <li className={styles.card} aria-labelledby={titleId}>
    <div className={styles.cardHead}>
      <h2 id={titleId}>{name}</h2>
      <p className={styles.price}><strong>{formatWon(plan.amountMinor)}</strong>매월</p>
      {planNames[plan.planKey] && <p className={base.note}>{planNames[plan.planKey].lead}</p>}
    </div>
    <ul className={styles.features}>
      {metrics.filter((metric) => metric.key in plan.limits).map((metric) => <li key={metric.key}>{limitLine(metric, plan.limits[metric.key])}</li>)}
    </ul>
    {current ? <p className={styles.current}>현재 플랜</p>
      // 결제를 열기 전에는 시작 버튼을 막는다
      : <Button className={styles.start} disabled={closed} aria-describedby={closed ? reasonId : undefined}>{name} 시작하기</Button>}
  </li>
}
