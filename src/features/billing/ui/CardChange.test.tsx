// @vitest-environment jsdom
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import sampleCapabilities from '../../../../contracts/examples/capabilities.json'
import samplePlans from '../../../../contracts/examples/billing-plans.json'
import sampleCardChange from '../../../../contracts/examples/checkout-card-change.json'
import sampleCancel from '../../../../contracts/examples/subscription-cancel-scheduled.json'
import samplePastDue from '../../../../contracts/examples/subscription-past-due.json'
import { billingApi } from '../../../entities/billing/api.ts'
import { billingPlansSchema, checkoutStartSchema, subscriptionSchema } from '../../../entities/billing/model.ts'
import type { CheckoutStatus, Subscription } from '../../../entities/billing/model.ts'
import { authCapabilitiesSchema } from '../../../entities/session/model.ts'
import { SessionContext } from '../../../entities/session/sessionContext.ts'
import { ApiError, TransportError } from '../../../shared/api/client.ts'
import { lastCheckout, openCardRegistration, rememberCheckout, returnPath } from '../toss.ts'
import { BillingReturnPage } from './BillingReturn.tsx'
import { SubscriptionManagePage } from './ManagePage.tsx'
import { PlanSelection } from './PlanSelection.tsx'

// 토스 등록창은 열 수 없으니 필요한 테스트에서만 창을 닫은 것처럼 돌아오게 바꾼다
vi.mock('../toss.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../toss.ts')>()
  return { ...original, openCardRegistration: vi.fn(original.openCardRegistration) }
})

const plans = billingPlansSchema.parse({ ...samplePlans, checkoutEnabled: true })
const scheduled = subscriptionSchema.parse(sampleCancel.subscription)
const active: Subscription = { ...scheduled, cancelAtPeriodEnd: false, nextChargeAt: scheduled.currentPeriod.end }
const pastDue = subscriptionSchema.parse(samplePastDue)
const start = checkoutStartSchema.parse({ ...sampleCardChange, toss: { ...sampleCardChange.toss, authUrl: 'http://127.0.0.1:18200/auth' } })
const id = start.checkout.id
const status = (checkout: Partial<CheckoutStatus['checkout']>, subscription: Subscription | null = active): CheckoutStatus =>
  ({ checkout: { ...start.checkout, ...checkout }, subscription })
const apiError = (status: number, code: string) => new ApiError(status, { error: { code, message: code, retryable: false }, requestId: 'r' })
const back = `/billing/return?checkoutId=${id}&authKey=a&customerKey=${start.toss.customerKey}`

let assign: ReturnType<typeof vi.fn>
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  assign = vi.fn()
  vi.stubGlobal('location', { ...window.location, origin: 'http://localhost:5173', assign })
  vi.spyOn(billingApi, 'plans').mockResolvedValue(plans)
  vi.spyOn(billingApi, 'transactions').mockResolvedValue({ items: [], nextCursor: null })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear() })

// 구독 관리로 돌아온 알림만 보는 자리
function Said() {
  const { state } = useLocation()
  return <p>{(state as { said?: string } | null)?.said ?? '알림 없음'}</p>
}

function mount(path: string, manage = <SubscriptionManagePage />) {
  const capabilities = authCapabilitiesSchema.parse({ ...sampleCapabilities, featureFlags: { billing: true } })
  const router = createMemoryRouter([
    { path: '/billing/return', element: <BillingReturnPage /> },
    { path: '/account/subscription', element: <PlanSelection /> },
    { path: '/account/subscription/manage', element: manage },
  ], { initialEntries: [path] })
  render(<StrictMode><SessionContext value={{ user: null, setUser: vi.fn(), refresh: vi.fn(), capabilities, loading: false, error: undefined }}>
    <RouterProvider router={router} />
  </SessionContext></StrictMode>)
  return router
}

test('결제 재시도 중에는 결제 수단 줄에만 변경 버튼을 두고 구독 관리와 플랜 선택에서 변경을 한 번만 시작해 카드 등록창으로 간다', async () => {
  vi.spyOn(billingApi, 'subscription').mockResolvedValue(pastDue)
  const begin = vi.spyOn(billingApi, 'startCardChange').mockResolvedValue(start)
  mount('/account/subscription/manage')
  const notice = within(await screen.findByRole('region', { name: '이번 달 결제에 실패했어요' }))
  expect(notice.queryByRole('button', { name: '결제 수단 변경' })).toBeNull()
  const button = screen.getByRole('button', { name: '결제 수단 변경' })
  fireEvent.click(button)
  fireEvent.click(button)
  await waitFor(() => expect(assign).toHaveBeenCalledOnce())
  expect(begin).toHaveBeenCalledOnce()
  expect(String(assign.mock.calls[0][0])).toContain('http://127.0.0.1:18200/auth?')
  expect(lastCheckout()?.checkout.kind).toBe('card_change')
  cleanup()

  mount('/account/subscription')
  fireEvent.click(await screen.findByRole('button', { name: '결제 수단 변경' }))
  await waitFor(() => expect(begin).toHaveBeenCalledTimes(2))
  // 다음 변경은 새 결제로 시작한다
  expect(begin.mock.calls[1][0]).not.toBe(begin.mock.calls[0][0])
})

test('해지 예정이면 결제 수단 변경을 숨기고 시작이 끊기면 같은 키로, 서버가 거절하면 이유와 최신 상태를 보인다', async () => {
  const read = vi.spyOn(billingApi, 'subscription').mockResolvedValue(scheduled)
  mount('/account/subscription/manage')
  expect(await screen.findByRole('heading', { level: 2, name: '일반 플랜' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: '결제 수단 변경' })).toBeNull()
  cleanup()

  read.mockResolvedValue(active)
  const begin = vi.spyOn(billingApi, 'startCardChange')
    .mockRejectedValueOnce(new TransportError('timeout'))
    .mockRejectedValueOnce(apiError(409, 'BILLING_SUBSCRIPTION_NOT_ACTIVE'))
  mount('/account/subscription/manage')
  fireEvent.click(await screen.findByRole('button', { name: '결제 수단 변경' }))
  expect(await screen.findByText('카드 등록창을 열지 못했어요. 기존 카드는 그대로예요')).toBeTruthy()
  const reads = read.mock.calls.length
  fireEvent.click(screen.getByRole('button', { name: '결제 수단 변경' }))
  expect(await screen.findByText('구독 상태가 바뀌어 결제 수단을 바꿀 수 없어요. 기존 카드는 그대로예요')).toBeTruthy()
  expect(begin.mock.calls[1][0]).toBe(begin.mock.calls[0][0])
  await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(reads))
  expect(assign).not.toHaveBeenCalled()
})

test('새 카드를 확인하면 구독 관리로 돌아가 바꿨다고 알리고 밀린 결제를 했으면 그대로인 결제일을 알린다', async () => {
  rememberCheckout(start)
  vi.spyOn(billingApi, 'confirmCheckout').mockResolvedValue(status({ status: 'succeeded' }))
  const router = mount(back, <Said />)
  expect(await screen.findByText('결제 수단을 바꿨어요. 다음 결제부터 새 카드로 결제돼요')).toBeTruthy()
  expect(router.state.location.pathname).toBe('/account/subscription/manage')
  cleanup()

  rememberCheckout(start)
  vi.mocked(billingApi.confirmCheckout).mockResolvedValue(status({ status: 'succeeded', amountMinor: 3500 }))
  mount(back, <Said />)
  expect(await screen.findByText('새 카드로 결제했어요. 다음 결제일은 그대로 1월 12일이에요')).toBeTruthy()
})

test('카드는 바뀌었지만 밀린 결제가 거절되면 두 사실을 나눠 알리고 다른 카드로 다시 바꿀 수 있다', async () => {
  rememberCheckout(start)
  vi.spyOn(billingApi, 'confirmCheckout').mockResolvedValue(status({
    status: 'succeeded', amountMinor: 3500, failure: { code: 'BILLING_CARD_DECLINED', message: 'x', retryable: true },
  }, pastDue))
  const begin = vi.spyOn(billingApi, 'startCardChange').mockResolvedValue(start)
  mount(back)
  const title = await screen.findByRole('heading', { name: '새 카드로도 결제되지 않았어요' })
  expect(screen.getByText('카드는 새 카드로 바뀌었어요. 결제는 1월 15일에 다시 시도해요')).toBeTruthy()
  expect(title.className).not.toMatch(/resultSuccess/)
  expect(screen.getByRole('link', { name: '구독 관리' }).getAttribute('href')).toBe('/account/subscription/manage')
  fireEvent.click(screen.getByRole('button', { name: '다른 카드로 변경' }))
  await waitFor(() => expect(begin).toHaveBeenCalledOnce())
})

test('결과를 받기 전과 카드를 등록하지 못한 뒤에는 카드 변경 문구로 안내하고 기존 카드는 그대로라고 적는다', async () => {
  rememberCheckout(start)
  let finish: (value: CheckoutStatus) => void = () => undefined
  vi.spyOn(billingApi, 'confirmCheckout').mockImplementation(() => new Promise((resolve) => { finish = resolve }))
  mount(back)
  expect(await screen.findByRole('heading', { name: '새 카드를 확인하고 있어요' })).toBeTruthy()
  finish(status({ status: 'failed', failure: { code: 'BILLING_CARD_REGISTRATION_FAILED', message: 'x', retryable: true } }))
  expect(await screen.findByRole('heading', { name: '새 카드를 등록하지 못했어요' })).toBeTruthy()
  expect(screen.getByText('기존 카드는 그대로예요. 다른 카드로 다시 시도해 주세요')).toBeTruthy()
  expect(screen.getByRole('button', { name: '다시 시도' })).toBeTruthy()
})

test('같은 키의 요청을 처리 중이라는 응답에는 같은 키로 다시 보내고 기다리는 동안 화면을 떠나면 등록창으로 가지 않는다', async () => {
  vi.spyOn(billingApi, 'subscription').mockResolvedValue(active)
  const begin = vi.spyOn(billingApi, 'startCardChange').mockRejectedValueOnce(apiError(409, 'REQUEST_IN_PROGRESS'))
  let finish: (value: typeof start) => void = () => undefined
  begin.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
  const router = mount('/account/subscription/manage')
  fireEvent.click(await screen.findByRole('button', { name: '결제 수단 변경' }))
  expect(await screen.findByText('카드 등록창을 열지 못했어요. 기존 카드는 그대로예요')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '결제 수단 변경' }))
  await waitFor(() => expect(begin).toHaveBeenCalledTimes(2))
  expect(begin.mock.calls[1][0]).toBe(begin.mock.calls[0][0])
  await act(() => router.navigate('/account/subscription'))
  await act(async () => finish(start))
  expect(assign).not.toHaveBeenCalled()
  expect(lastCheckout()).toBeUndefined()
})

test('복귀 화면에서 다른 카드로 바꾸다 등록창을 닫으면 새 결제 기준으로 취소를 안내한다', async () => {
  rememberCheckout(start)
  vi.spyOn(billingApi, 'confirmCheckout').mockResolvedValue(status({
    status: 'succeeded', amountMinor: 3500, failure: { code: 'BILLING_CARD_DECLINED', message: 'x', retryable: true },
  }, pastDue))
  const next = { ...start, checkout: { ...start.checkout, id: 'next-change' } }
  vi.spyOn(billingApi, 'startCardChange').mockResolvedValue(next)
  const ask = vi.spyOn(billingApi, 'checkout').mockResolvedValue(status({ id: 'next-change', status: 'pending' }))
  vi.mocked(openCardRegistration).mockImplementationOnce(async (opened, go) => go(returnPath(opened.checkout.id, { code: 'PAY_PROCESS_CANCELED' })))
  mount(back)
  fireEvent.click(await screen.findByRole('button', { name: '다른 카드로 변경' }))
  expect(await screen.findByRole('heading', { name: '카드 변경을 취소했어요' })).toBeTruthy()
  expect(ask).toHaveBeenCalledWith('next-change', expect.anything())
})
