import { api } from '../session/api.ts'
import { billingPlansSchema, checkoutStartSchema, checkoutStatusSchema, subscriptionSchema } from './model.ts'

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
  checkout: (id: string, signal?: AbortSignal) =>
    api.request(`/billing/checkouts/${encodeURIComponent(id)}`, checkoutStatusSchema, { timeoutMs: 10000, signal }),
}
