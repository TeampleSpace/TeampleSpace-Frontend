import type { CheckoutStart } from '../../entities/billing/model.ts'

// 마지막으로 시작한 결제. 같은 결제로 카드 등록창을 다시 열고 다른 탭에서도 결과를 확인한다
const lastCheckoutKey = 'teamplespace.billing.checkout'

export function rememberCheckout(start: CheckoutStart) {
  try { localStorage.setItem(lastCheckoutKey, JSON.stringify(start)) } catch { /* 저장하지 못하면 다시 열 때 결제 확인부터 한다 */ }
}

export function lastCheckout(): CheckoutStart | undefined {
  try {
    const stored = JSON.parse(localStorage.getItem(lastCheckoutKey) ?? 'null') as CheckoutStart | null
    return stored?.checkout?.id && stored.toss?.customerKey ? stored : undefined
  } catch { return undefined }
}

export function forgetCheckout(id: string) {
  try { if (lastCheckout()?.checkout.id === id) localStorage.removeItem(lastCheckoutKey) } catch { /* 지우지 못해도 다음 결제가 덮어쓴다 */ }
}

// 카드 등록 뒤 돌아올 주소. 성공하면 authKey와 customerKey, 실패하면 code와 message가 붙는다
export const returnPath = (checkoutId: string, extra: Record<string, string> = {}) =>
  `/billing/return?${new URLSearchParams({ checkoutId, ...extra })}`

type BillingAuth = { method: 'CARD'; successUrl: string; failUrl: string }
type TossPayments = (clientKey: string) => { payment: (options: { customerKey: string }) => { requestBillingAuth: (options: BillingAuth) => Promise<void> } }

// 토스 SDK는 공식 스크립트를 한 번만 읽는다. 브라우저에는 클라이언트 키만 쓴다
let loading: Promise<TossPayments> | undefined
function loadToss() {
  loading ??= new Promise<TossPayments>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://js.tosspayments.com/v2/standard'
    script.onload = () => {
      const toss = (window as { TossPayments?: TossPayments }).TossPayments
      if (toss) resolve(toss)
      else reject(new Error('토스 SDK를 읽지 못했어요'))
    }
    script.onerror = () => {
      loading = undefined
      script.remove()
      reject(new Error('토스 SDK를 읽지 못했어요'))
    }
    document.head.append(script)
  })
  return loading
}

// 카드 등록창을 연다. 로컬 대역이면 그 주소로 옮긴다. 결과는 돌아온 화면이 서버에 확인한다
// 창을 닫아 SDK가 거절하면 그 코드로 돌아온 화면에 보낸다
export async function openCardRegistration({ checkout, toss }: CheckoutStart, go: (path: string) => void) {
  const url = `${location.origin}${returnPath(checkout.id)}`
  if (toss.authUrl) {
    location.assign(`${toss.authUrl}?${new URLSearchParams({ customerKey: toss.customerKey, successUrl: url, failUrl: url })}`)
    return
  }
  const TossPayments = await loadToss()
  try {
    await TossPayments(toss.clientKey).payment({ customerKey: toss.customerKey }).requestBillingAuth({ method: 'CARD', successUrl: url, failUrl: url })
  } catch (error) {
    const code = (error as { code?: unknown })?.code
    if (typeof code !== 'string') throw error
    go(returnPath(checkout.id, { code }))
  }
}
