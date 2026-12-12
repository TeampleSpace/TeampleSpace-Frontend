import { z } from 'zod'

// 백엔드 계약 billing.schema.json을 옮긴 것이다
// 한도 이름은 서버 설정이라 이름을 키로 하는 객체로 받고 모르는 이름은 화면에서 무시한다
const limit = z.number().int().min(0).nullable()
const dateText = z.string().refine((value) => !Number.isNaN(Date.parse(value)))
export const billingPlansSchema = z.object({
  planVersion: z.string().min(1), termsVersion: z.string().min(1), currency: z.literal('KRW'), checkoutEnabled: z.boolean(), testMode: z.boolean(),
  plans: z.array(z.object({
    planKey: z.string().min(1), amountMinor: z.number().int().min(0), interval: z.literal('month'), limits: z.record(z.string(), limit),
  })).min(1),
})
export type BillingPlans = z.infer<typeof billingPlansSchema>
export type BillingPlan = BillingPlans['plans'][number]
export const subscriptionSchema = z.object({
  planKey: z.string().min(1), status: z.string().min(1),
  // 날짜로 읽을 수 없는 값은 받지 않는다. 그리는 중에 날짜 포맷이 오류를 던지기 때문이다
  currentPeriod: z.object({ start: dateText, end: dateText }),
  cancelAtPeriodEnd: z.boolean(), testMode: z.boolean(),
  // 다음 결제 시각. 재시도 중이면 다음 재시도 시각이다
  nextChargeAt: dateText.nullable(),
  // 카드사 앱에서 자동결제를 해지하면 구독 중이어도 null이다
  paymentMethod: z.object({ cardCompany: z.string(), last4: z.string() }).nullable(),
  retry: z.object({ attempt: z.number().int(), maxAttempts: z.number().int(), nextAttemptAt: dateText }).nullable(),
  pendingPlan: z.object({ planKey: z.string(), effectiveAt: dateText }).nullable(),
  // 환불 판단. 구독 중이 아니면 null이다. reason은 환불할 수 없는 이유, status는 처리 중이거나 실패했을 때만 있다
  refund: z.object({ eligible: z.boolean(), reason: z.string().nullable(), deadline: dateText, status: z.string().nullable() }).nullable(),
  lastEnded: z.object({ reason: z.string(), at: dateText }).nullable(),
  usage: z.record(z.string(), z.object({ used: z.number().int().min(0), limit })),
})
export type Subscription = z.infer<typeof subscriptionSchema>
export const subscriptionReplySchema = z.object({ subscription: subscriptionSchema })

// 결제 한 건. 실패하면 failure.code로 이유를 가른다
export const checkoutSchema = z.object({
  id: z.string().min(1), kind: z.string(), status: z.enum(['pending', 'processing', 'succeeded', 'failed', 'expired']),
  planKey: z.string(), planVersion: z.string(), amountMinor: z.number().int().min(0), currency: z.literal('KRW'),
  orderName: z.string(), expiresAt: dateText,
  failure: z.object({ code: z.string(), message: z.string(), retryable: z.boolean() }).nullable(),
})
export type Checkout = z.infer<typeof checkoutSchema>
// authUrl이 있으면 로컬 대역의 카드 등록 화면이다
export const checkoutStartSchema = z.object({
  checkout: checkoutSchema,
  toss: z.object({ clientKey: z.string().min(1), customerKey: z.string().min(1), authUrl: z.string().nullable() }),
})
export type CheckoutStart = z.infer<typeof checkoutStartSchema>
export const checkoutStatusSchema = z.object({ checkout: checkoutSchema, subscription: subscriptionSchema.nullable() })
export type CheckoutStatus = z.infer<typeof checkoutStatusSchema>
// 상위 변경 견적. 오늘 낼 금액과 바꾼 뒤 한도로 본 이번 기간 사용량이다
export const upgradeQuoteSchema = z.object({
  planKey: z.string().min(1), planVersion: z.string().min(1), amountDiffMinor: z.number().int().min(0),
  remainingDays: z.number().int().min(0), periodDays: z.number().int().min(1), amountDueMinor: z.number().int().min(0),
  usageAfter: subscriptionSchema.shape.usage,
})
export type UpgradeQuote = z.infer<typeof upgradeQuoteSchema>
// 결제 내역. 결제와 환불을 따로 적고 최근 순이다. nextCursor가 null이면 끝이다
export const transactionSchema = z.object({
  id: z.string().min(1), kind: z.enum(['payment', 'refund']), description: z.string().nullable(), amountMinor: z.number().int().min(0),
  currency: z.string(), status: z.enum(['done', 'failed', 'canceled']), occurredAt: dateText, receiptUrl: z.string().nullable(), testMode: z.boolean(),
})
export type Transaction = z.infer<typeof transactionSchema>
export const transactionListSchema = z.object({ items: z.array(transactionSchema), nextCursor: z.string().nullable() })

// 화면에 그리는 한도와 순서. 여기에 없는 이름은 그리지 않는다
export const metrics = [
  { key: 'presentationGeneration', label: 'PPT 생성', planLabel: 'PPT 생성', unit: '회' },
  { key: 'materialAi', label: '자료 요약과 조사', planLabel: '자료 요약과 조사', unit: '회' },
  { key: 'ownedProjects', label: '직접 만든 프로젝트', planLabel: '직접 만드는 프로젝트', unit: '개' },
  { key: 'uploadBytes', label: '자료 업로드', planLabel: '자료 업로드', unit: 'bytes' },
] as const
export type Metric = (typeof metrics)[number]

export const planNames: Record<string, { name: string; lead: string }> = {
  free: { name: '무료', lead: '팀원이 만든 PPT를 함께 수정할 때' },
  basic: { name: '일반', lead: '한 학기 팀플을 직접 이끌 때' },
  pro: { name: '프로', lead: '발표 자료를 자주 만들 때' },
}
export const planName = (key: string) => planNames[key]?.name ?? key

export const formatWon = (amount: number) => `${amount.toLocaleString('ko-KR')}원`

// 100MB, 2GB처럼 쓴다. 10MB보다 작으면 소수 한 자리까지 둔다
export function formatSize(bytes: number) {
  const gb = bytes / 1024 ** 3
  if (gb >= 1) return `${Number(gb.toFixed(1))}GB`
  const mb = bytes / 1024 ** 2
  if (bytes > 0 && mb < 0.1) return `${Math.ceil(bytes / 1024)}KB`
  return `${mb >= 10 ? Math.round(mb) : Number(mb.toFixed(1))}MB`
}

export const formatAmount = (metric: Metric, value: number) => metric.unit === 'bytes' ? formatSize(value) : `${value}${metric.unit}`

// 기간은 한국 시간 달력 월이고 end는 다음 기간의 시작이다
const day = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' })
const date = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric' })
export const formatDay = (value: string) => day.format(new Date(value))

// 플랜을 바꾸지 못하는 이유. 해지 예정, 결제 재시도, 환불 처리 중에는 바꾸지 않는다
export function changeBlocked(subscription?: Subscription | null) {
  if (subscription?.cancelAtPeriodEnd) return `${formatDay(subscription.currentPeriod.end)}에 구독이 끝날 예정이에요. 플랜을 바꾸려면 먼저 해지를 취소해 주세요`
  if (subscription?.status === 'past_due') return '결제가 되지 않아 다시 시도하고 있어요. 결제 수단을 바꾼 뒤 플랜을 변경할 수 있어요'
  if (subscription?.refund?.status === 'processing') return '환불을 처리하고 있어 플랜을 바꿀 수 없어요'
  return undefined
}
export const formatDate = (value: string) => date.format(new Date(value))
export const formatLastDay = (end: string) => day.format(new Date(new Date(end).getTime() - 1))
