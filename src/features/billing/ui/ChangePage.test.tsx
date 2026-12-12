// @vitest-environment jsdom
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { SessionContext } from '../../../entities/session/sessionContext.ts'
import { authCapabilitiesSchema } from '../../../entities/session/model.ts'
import sampleCapabilities from '../../../../contracts/examples/capabilities.json'
import samplePlans from '../../../../contracts/examples/billing-plans.json'
import sampleCancel from '../../../../contracts/examples/subscription-cancel-scheduled.json'
import sampleDowngrade from '../../../../contracts/examples/subscription-downgrade-scheduled.json'
import sampleRefunding from '../../../../contracts/examples/subscription-refund-processing.json'
import sampleQuote from '../../../../contracts/examples/upgrade-quote.json'
import sampleUpgrade from '../../../../contracts/examples/checkout-upgrade.json'
import { billingApi } from '../../../entities/billing/api.ts'
import { billingPlansSchema, checkoutStatusSchema, subscriptionSchema, upgradeQuoteSchema } from '../../../entities/billing/model.ts'
import type { Subscription } from '../../../entities/billing/model.ts'
import { ApiError, TransportError } from '../../../shared/api/client.ts'
import { PlanChangePage } from './ChangePage.tsx'
import { SubscriptionManagePage } from './ManagePage.tsx'
import { PlanSelection } from './PlanSelection.tsx'

const plans = billingPlansSchema.parse(samplePlans)
const scheduled = subscriptionSchema.parse(sampleCancel.subscription)
const basic: Subscription = { ...scheduled, cancelAtPeriodEnd: false, nextChargeAt: scheduled.currentPeriod.end }
const pro = subscriptionSchema.parse(sampleDowngrade.subscription)
const proActive: Subscription = { ...pro, pendingPlan: null }
const quote = upgradeQuoteSchema.parse(sampleQuote)
const processing = checkoutStatusSchema.parse(sampleUpgrade)
const upgraded: Subscription = { ...basic, planKey: 'pro', usage: { ...basic.usage, presentationGeneration: { used: 3, limit: 30 } } }
const succeeded = { checkout: { ...processing.checkout, status: 'succeeded' as const }, subscription: upgraded }
const failed = { checkout: { ...processing.checkout, status: 'failed' as const, failure: { code: 'BILLING_CARD_DECLINED', message: 'x', retryable: true } }, subscription: null }
const apiError = (status: number, code: string) => new ApiError(status, { error: { code, message: code, retryable: false }, requestId: 'r' })

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers() })

function mount(mine: Subscription, path: string) {
  vi.spyOn(billingApi, 'plans').mockResolvedValue(plans)
  const read = vi.spyOn(billingApi, 'subscription').mockResolvedValue(mine)
  const capabilities = authCapabilitiesSchema.parse({ ...sampleCapabilities, featureFlags: { billing: true } })
  const router = createMemoryRouter([
    { path: '/account/subscription', element: <PlanSelection /> },
    { path: '/account/subscription/change', element: <PlanChangePage /> },
    { path: '/account/subscription/manage', element: <SubscriptionManagePage /> },
  ], { initialEntries: [path] })
  // 앱처럼 StrictMode로 감싸 효과가 두 번 실행되어도 결제 흐름이 끝나는지 본다
  render(<StrictMode><SessionContext value={{ user: null, setUser: vi.fn(), refresh: vi.fn(), capabilities, loading: false, error: undefined }}>
    <RouterProvider router={router} />
  </SessionContext></StrictMode>)
  return { router, read }
}

test('구독 중이면 플랜 선택의 변경 버튼이 플랜 변경으로 가고 구독 관리에 플랜 변경이 있다', async () => {
  mount(basic, '/account/subscription')
  expect((await screen.findByRole('link', { name: '프로로 변경' })).getAttribute('href')).toBe('/account/subscription/change?plan=pro')
  expect(screen.getByRole('link', { name: '무료로 변경' }).getAttribute('href')).toBe('/account/subscription/change?plan=free')
  cleanup()
  mount(basic, '/account/subscription/manage')
  expect((await screen.findByRole('link', { name: '플랜 변경' })).getAttribute('href')).toBe('/account/subscription')
})

test('상위 변경은 서버 견적을 보이고 한 번만 결제한 뒤 결제가 확인되면 구독 관리에 결과를 알린다', async () => {
  const { router, read } = mount(basic, '/account/subscription/change?plan=pro')
  const ask = vi.spyOn(billingApi, 'upgradeQuote').mockResolvedValue(quote)
  const pay = vi.spyOn(billingApi, 'upgrade').mockResolvedValue(processing)
  vi.spyOn(billingApi, 'checkout').mockResolvedValue(succeeded)
  const summary = within(await screen.findByRole('region', { name: '변경 요약' }))
  expect(await summary.findByText('2,580원')).toBeTruthy()
  expect(ask).toHaveBeenCalledWith('pro', expect.anything())
  expect(summary.getByText('4,000원')).toBeTruthy()
  expect(summary.getByText('남은 20일만큼만 계산한 차액이에요. 등록한 결제 수단으로 결제됩니다')).toBeTruthy()
  expect(summary.getByText('다음 결제일은 2027년 1월 12일 그대로예요')).toBeTruthy()
  expect(summary.getByText(/^PPT 생성은 월 \d+회에서 이번 주기에 쓴 \d+회를 빼고 \d+회가 남아요$/)).toBeTruthy()

  fireEvent.click(summary.getByRole('button', { name: '차액 결제하고 변경' }))
  fireEvent.click(summary.getByRole('button', { name: '결제하고 있어요' }))
  read.mockResolvedValue(upgraded)
  expect(await screen.findByText('프로 플랜으로 바꿨어요. PPT 생성이 27회 남았어요', undefined, { timeout: 4000 })).toBeTruthy()
  expect(router.state.location.pathname).toBe('/account/subscription/manage')
  expect(pay).toHaveBeenCalledOnce()
  expect(pay.mock.calls[0][0]).toEqual({ kind: 'upgrade', planKey: 'pro', planVersion: quote.planVersion, expectedAmountMinor: 2580 })
})

test('끊긴 차액 결제는 결과를 모른다고 알리고 같은 키로 다시 보내며 거절되면 플랜이 그대로라고 알린다', async () => {
  mount(basic, '/account/subscription/change?plan=pro')
  vi.spyOn(billingApi, 'upgradeQuote').mockResolvedValue(quote)
  const pay = vi.spyOn(billingApi, 'upgrade')
    .mockRejectedValueOnce(new TransportError('timeout'))
    .mockResolvedValueOnce(failed)
    .mockResolvedValueOnce(failed)
  const summary = within(await screen.findByRole('region', { name: '변경 요약' }))
  fireEvent.click(await summary.findByRole('button', { name: '차액 결제하고 변경' }))
  expect(await summary.findByText('차액 결제 결과를 확인하지 못했어요. 다시 시도해도 한 번만 처리돼요')).toBeTruthy()
  fireEvent.click(summary.getByRole('button', { name: '다시 시도' }))
  expect(await summary.findByText('차액 결제가 되지 않아 플랜을 바꾸지 못했어요. 일반 플랜은 그대로예요')).toBeTruthy()
  // 다시 시도 안내가 사라져도 같은 일을 하는 결제 버튼에 포커스가 남는다
  expect(document.activeElement).toBe(summary.getByRole('button', { name: '차액 결제하고 변경' }))
  expect(pay.mock.calls[1][1]).toBe(pay.mock.calls[0][1])
  expect(summary.queryByRole('button', { name: '다시 시도' })).toBeNull()
  // 거절된 결제 뒤에는 새 결제로 시작한다
  fireEvent.click(summary.getByRole('button', { name: '차액 결제하고 변경' }))
  await waitFor(() => expect(pay).toHaveBeenCalledTimes(3))
  expect(pay.mock.calls[2][1]).not.toBe(pay.mock.calls[0][1])
})

test('금액이 바뀌어 거절되면 견적을 다시 받고 다시 누르게 한다', async () => {
  mount(basic, '/account/subscription/change?plan=pro')
  const ask = vi.spyOn(billingApi, 'upgradeQuote').mockResolvedValue(quote)
  vi.spyOn(billingApi, 'upgrade').mockRejectedValue(apiError(409, 'VERSION_CONFLICT'))
  fireEvent.click(await screen.findByRole('button', { name: '차액 결제하고 변경' }))
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(2))
  expect(await screen.findByText('요금이나 결제 금액이 바뀌어 다시 계산했어요. 확인한 뒤 다시 눌러 주세요')).toBeTruthy()
  expect(screen.queryByText('VERSION_CONFLICT')).toBeNull()
  // 다시 계산하느라 사라졌던 결제 버튼으로 포커스가 돌아온다
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: '차액 결제하고 변경' })))
})

test('하위 변경을 예약했으면 플랜 선택과 변경 화면에 예정을 보이고 같은 예약을 다시 하지 않는다', async () => {
  mount(pro, '/account/subscription')
  expect(await screen.findByText('1월 12일부터 변경 예정')).toBeTruthy()
  expect(screen.queryByRole('link', { name: '일반으로 변경' })).toBeNull()
  expect(screen.queryByRole('button', { name: '일반으로 변경' })).toBeNull()
  cleanup()

  const down = vi.spyOn(billingApi, 'downgrade')
  mount(pro, '/account/subscription/change?plan=basic')
  expect(await screen.findByText('지금은 프로 플랜이에요. 1월 12일부터 일반 플랜으로 바뀌도록 예약했어요')).toBeTruthy()
  const summary = within(screen.getByRole('region', { name: '변경 요약' }))
  expect(summary.getByText('1월 12일부터 일반 플랜으로 바뀌도록 이미 예약했어요. 구독 관리의 변경 취소로 되돌릴 수 있어요')).toBeTruthy()
  expect(summary.queryByRole('button', { name: '변경 예약' })).toBeNull()
  expect(down).not.toHaveBeenCalled()
})

test('환불을 처리하는 동안에는 플랜 선택의 변경 버튼도 막고 이유를 연결한다', async () => {
  mount(subscriptionSchema.parse(sampleRefunding.subscription), '/account/subscription')
  const reason = await screen.findByText('환불을 처리하고 있어 플랜을 바꿀 수 없어요')
  const buttons = screen.getAllByRole<HTMLButtonElement>('button', { name: /변경$/ })
  expect(buttons.length).toBeGreaterThan(0)
  for (const button of buttons) {
    expect(button.disabled).toBe(true)
    expect(button.getAttribute('aria-describedby')).toBe(reason.id)
  }
  expect(screen.queryByRole('link', { name: /변경$/ })).toBeNull()
})

test('하위 변경은 한도를 넘는 프로젝트를 알리고 다음 결제일부터 바뀌게 예약한다', async () => {
  const owner: Subscription = { ...proActive, usage: { ...proActive.usage, ownedProjects: { used: 5, limit: null } } }
  const { router } = mount(owner, '/account/subscription/change?plan=basic')
  const down = vi.spyOn(billingApi, 'downgrade').mockResolvedValue({ subscription: pro })
  const summary = within(await screen.findByRole('region', { name: '변경 요약' }))
  expect(summary.getByText('지금 프로젝트 5개를 소유하고 있어요. 일반 플랜은 3개까지라 바뀐 뒤에는 새 프로젝트를 만들 수 없어요. 기존 프로젝트는 그대로 쓸 수 있어요')).toBeTruthy()
  expect(summary.getByText('1월 12일까지는 프로 플랜을 그대로 쓰고 그날부터 일반 플랜으로 바뀌어요')).toBeTruthy()
  fireEvent.click(summary.getByRole('button', { name: '변경 예약' }))
  fireEvent.click(summary.getByRole('button', { name: '변경 예약' }))
  expect(await screen.findByText('1월 12일부터 일반 플랜으로 바뀌어요')).toBeTruthy()
  expect(router.state.location.pathname).toBe('/account/subscription/manage')
  expect(down).toHaveBeenCalledOnce()
  expect(down.mock.calls[0][0]).toEqual({ planKey: 'basic', planVersion: plans.planVersion })
})

test('무료로 바꾸면 해지를 예약한다', async () => {
  mount(basic, '/account/subscription/change?plan=free')
  const cancel = vi.spyOn(billingApi, 'cancel').mockResolvedValue({ subscription: scheduled })
  fireEvent.click(await screen.findByRole('button', { name: '변경 예약' }))
  expect(await screen.findByText('1월 12일부터 무료 플랜으로 바뀌어요')).toBeTruthy()
  expect(cancel).toHaveBeenCalledOnce()
})

test('해지 예정이면 플랜을 바꾸지 못하고 이유와 구독 관리를 보인다', async () => {
  mount(scheduled, '/account/subscription/change?plan=pro')
  expect(await screen.findByRole('heading', { name: '지금은 플랜을 바꿀 수 없어요' })).toBeTruthy()
  expect(screen.getByText('1월 12일에 구독이 끝날 예정이에요. 플랜을 바꾸려면 먼저 해지를 취소해 주세요')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /변경/ })).toBeNull()
})

test('차액 결제 뒤 상태 조회가 거절돼도 계속 묻다가 30초에 결과 모름으로 끝내고 같은 키로 다시 확인한다', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  mount(basic, '/account/subscription/change?plan=pro')
  vi.spyOn(billingApi, 'upgradeQuote').mockResolvedValue(quote)
  const pay = vi.spyOn(billingApi, 'upgrade').mockResolvedValue(processing)
  const ask = vi.spyOn(billingApi, 'checkout').mockRejectedValue(apiError(429, 'RATE_LIMITED'))
  const summary = within(await screen.findByRole('region', { name: '변경 요약' }))
  fireEvent.click(await summary.findByRole('button', { name: '차액 결제하고 변경' }))
  for (let step = 0; step < 17; step += 1) await act(() => vi.advanceTimersByTimeAsync(2000))
  expect(summary.getByText('결제 결과를 아직 확인하지 못했어요. 다시 확인해 주세요')).toBeTruthy()
  expect(summary.queryByText(/플랜은 그대로예요/)).toBeNull()
  expect(ask.mock.calls.length).toBeGreaterThanOrEqual(14)
  fireEvent.click(summary.getByRole('button', { name: '다시 확인' }))
  await waitFor(() => expect(pay).toHaveBeenCalledTimes(2))
  expect(pay.mock.calls[1][1]).toBe(pay.mock.calls[0][1])
})

test('같은 키의 결제를 아직 처리 중이라는 응답은 결과 모름으로 보고 같은 키로 다시 보낸다', async () => {
  const { router } = mount(basic, '/account/subscription/change?plan=pro')
  vi.spyOn(billingApi, 'upgradeQuote').mockResolvedValue(quote)
  const pay = vi.spyOn(billingApi, 'upgrade').mockRejectedValueOnce(apiError(409, 'REQUEST_IN_PROGRESS')).mockResolvedValue(processing)
  vi.spyOn(billingApi, 'checkout').mockResolvedValue(succeeded)
  const summary = within(await screen.findByRole('region', { name: '변경 요약' }))
  fireEvent.click(await summary.findByRole('button', { name: '차액 결제하고 변경' }))
  expect(await summary.findByText('차액 결제 결과를 확인하지 못했어요. 다시 시도해도 한 번만 처리돼요')).toBeTruthy()
  fireEvent.click(summary.getByRole('button', { name: '다시 시도' }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/account/subscription/manage'), { timeout: 4000 })
  expect(pay.mock.calls[1][1]).toBe(pay.mock.calls[0][1])
})

test('응답을 기다리는 동안 다른 화면으로 가면 끝난 뒤에 구독 관리로 끌어오지 않는다', async () => {
  const { router } = mount(proActive, '/account/subscription/change?plan=basic')
  let finish: (value: { subscription: Subscription }) => void = () => undefined
  vi.spyOn(billingApi, 'downgrade').mockImplementation(() => new Promise((resolve) => { finish = resolve }))
  fireEvent.click(await screen.findByRole('button', { name: '변경 예약' }))
  await act(() => router.navigate('/account/subscription'))
  await act(async () => finish({ subscription: pro }))
  expect(router.state.location.pathname).toBe('/account/subscription')
})
