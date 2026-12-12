import { Link } from 'react-router'
import buttons from '../../../shared/ui/Button.module.css'
import page from '../../../shared/ui/PageLayout.module.css'
import { formatDate, planName } from '../../../entities/billing/model.ts'
import type { Subscription } from '../../../entities/billing/model.ts'

// 내 계정의 구독 줄. 결제 설정이 켜진 서버에서만 그린다. 구독 중이면 구독 관리로 간다
export function SubscriptionEntry({ loading, data }: { loading: boolean; data?: Subscription | null }) {
  const name = data && `${planName(data.planKey)} 플랜`
  const text = loading ? '플랜을 확인하고 있어요' : !data ? '플랜을 확인하지 못했어요'
    : data.status === 'free' ? name
      : data.status === 'past_due' ? `${name}, 결제 실패`
        : data.cancelAtPeriodEnd ? `${name}, ${formatDate(data.currentPeriod.end)}에 종료`
          : `${name}, 다음 결제일 ${formatDate(data.nextChargeAt ?? data.currentPeriod.end)}`
  const live = data && data.status !== 'free'
  return <section className={page.section} aria-labelledby="account-subscription">
    <h2 id="account-subscription">구독</h2>
    <p style={data?.status === 'past_due' ? { color: 'var(--color-danger)' } : undefined}>{text}</p>
    <div><Link className={`${buttons.button} ${buttons.secondary}`} to={live ? '/account/subscription/manage' : '/account/subscription'}>{live ? '구독 관리' : '플랜 선택'}</Link></div>
  </section>
}
