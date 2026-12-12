import { ApiError } from '../../shared/api/client.ts'
import { api } from '../session/api.ts'
import { billingPlansSchema, checkoutStartSchema, checkoutStatusSchema, subscriptionReplySchema, subscriptionSchema, transactionListSchema, upgradeQuoteSchema } from './model.ts'

// 응답이 끊겼거나 서버 오류, 같은 키의 요청을 아직 처리하는 중이면 결과를 모른다. 키를 남겨 같은 요청으로 다시 보낸다
export const unsettled = (error: unknown) => !(error instanceof ApiError && error.status < 500 && error.code !== 'REQUEST_IN_PROGRESS')

export type CheckoutRequest = { kind: 'subscribe'; planKey: string; planVersion: string; termsVersion: string; termsAccepted: true }

export const billingApi = {
  plans: (signal?: AbortSignal) => api.request('/billing/plans', billingPlansSchema, { timeoutMs: 10000, signal }),
  subscription: (signal?: AbortSignal) => api.request('/me/subscription', subscriptionSchema, { timeoutMs: 10000, signal }),
  // 같은 멱등키로 다시 보내면 처음 결제를 돌려받는다
  startCheckout: (body: CheckoutRequest, key: string) =>
    api.request('/billing/checkouts', checkoutStartSchema, { method: 'POST', body, idempotencyKey: key, timeoutMs: 15000 }),
  // 여러 번 보내도 카드 등록과 승인은 한 번이라 멱등키가 없다
  confirmCheckout: (id: string, body: { authKey: string; customerKey: string }) =>
    api.request(`/billing/checkouts/${encodeURIComponent(id)}/confirm`, checkoutStatusSchema, { method: 'POST', body, timeoutMs: 15000 }),
  // 해지, 되돌리기, 환불, 하위 변경 지우기. 같은 키로 다시 보내면 서버가 처음 응답을 돌려준다
  cancel: (key: string) => api.request('/me/subscription/cancel', subscriptionReplySchema, { method: 'POST', idempotencyKey: key, timeoutMs: 15000 }),
  resume: (key: string) => api.request('/me/subscription/resume', subscriptionReplySchema, { method: 'POST', idempotencyKey: key, timeoutMs: 15000 }),
  refund: (key: string) => api.request('/me/subscription/refund', subscriptionReplySchema, { method: 'POST', idempotencyKey: key, timeoutMs: 15000 }),
  clearDowngrade: (key: string) => api.request('/me/subscription/downgrade', subscriptionReplySchema, { method: 'DELETE', idempotencyKey: key, timeoutMs: 15000 }),
  upgradeQuote: (planKey: string, signal?: AbortSignal) =>
    api.request(`/billing/upgrade-quote?${new URLSearchParams({ planKey })}`, upgradeQuoteSchema, { timeoutMs: 10000, signal }),
  // 저장한 카드로 차액을 결제한다. 응답은 처리 중인 결제이고 상태 조회로 결과를 기다린다
  upgrade: (body: { kind: 'upgrade'; planKey: string; planVersion: string; expectedAmountMinor: number }, key: string) =>
    api.request('/billing/checkouts', checkoutStatusSchema, { method: 'POST', body, idempotencyKey: key, timeoutMs: 15000 }),
  downgrade: (body: { planKey: string; planVersion: string }, key: string) =>
    api.request('/me/subscription/downgrade', subscriptionReplySchema, { method: 'POST', body, idempotencyKey: key, timeoutMs: 15000 }),
  // 결제 수단 변경. 새 카드를 확인한 뒤에만 바뀐다. 대기 중인 변경이 있으면 그 결제를 돌려받는다
  startCardChange: (key: string) =>
    api.request('/billing/checkouts', checkoutStartSchema, { method: 'POST', body: { kind: 'card_change' }, idempotencyKey: key, timeoutMs: 15000 }),
  transactions: (cursor: string | null, signal?: AbortSignal) =>
    api.request(`/billing/transactions?${new URLSearchParams({ limit: '10', ...(cursor ? { cursor } : {}) })}`, transactionListSchema, { timeoutMs: 10000, signal }),
  checkout: (id: string, signal?: AbortSignal) =>
    api.request(`/billing/checkouts/${encodeURIComponent(id)}`, checkoutStatusSchema, { timeoutMs: 10000, signal }),
}
