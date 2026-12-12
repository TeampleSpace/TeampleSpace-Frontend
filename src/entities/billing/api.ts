import { api } from '../session/api.ts'
import { billingPlansSchema, subscriptionSchema } from './model.ts'

export const billingApi = {
  plans: (signal?: AbortSignal) => api.request('/billing/plans', billingPlansSchema, { timeoutMs: 10000, signal }),
  subscription: (signal?: AbortSignal) => api.request('/me/subscription', subscriptionSchema, { timeoutMs: 10000, signal }),
}
