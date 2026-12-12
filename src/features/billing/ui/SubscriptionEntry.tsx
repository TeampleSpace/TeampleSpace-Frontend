import { Link } from 'react-router'
import buttons from '../../../shared/ui/Button.module.css'
import page from '../../../shared/ui/PageLayout.module.css'
import { billingApi } from '../../../entities/billing/api.ts'
import { planName } from '../../../entities/billing/model.ts'
import { useLoad } from './useLoad.ts'

// 내 계정의 구독 줄. 결제 설정이 켜진 서버에서만 그린다
// ponytail: 지금은 모두 무료라 플랜 이름과 플랜 선택만 둔다. 결제가 열리면 다음 결제일과 구독 관리를 더한다
export function SubscriptionEntry() {
  const { loading, data } = useLoad(billingApi.subscription)
  return <section className={page.section} aria-labelledby="account-subscription">
    <h2 id="account-subscription">구독</h2>
    <p>{loading ? '플랜을 확인하고 있어요' : data ? `${planName(data.planKey)} 플랜` : '플랜을 확인하지 못했어요'}</p>
    <div><Link className={`${buttons.button} ${buttons.secondary}`} to="/account/subscription">플랜 선택</Link></div>
  </section>
}
