// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import sampleCapabilities from '../../../../contracts/examples/capabilities.json'
import samplePlans from '../../../../contracts/examples/billing-plans.json'
import sampleStart from '../../../../contracts/examples/checkout-start.json'
import sampleSucceeded from '../../../../contracts/examples/checkout-succeeded.json'
import sampleSubscription from '../../../../contracts/examples/subscription.json'
import samplePastDue from '../../../../contracts/examples/subscription-past-due.json'
import sampleCancel from '../../../../contracts/examples/subscription-cancel-scheduled.json'
import { billingApi } from '../../../entities/billing/api.ts'
import { billingPlansSchema, checkoutStartSchema, checkoutStatusSchema, subscriptionSchema } from '../../../entities/billing/model.ts'
import type { CheckoutStatus } from '../../../entities/billing/model.ts'
import { authCapabilitiesSchema } from '../../../entities/session/model.ts'
import { SessionContext } from '../../../entities/session/sessionContext.ts'
import { ApiError, TransportError } from '../../../shared/api/client.ts'
import { errorMessage } from '../../../shared/ui/errorMessage.ts'
import { lastCheckout, rememberCheckout } from '../toss.ts'
import { BillingReturnPage } from './BillingReturn.tsx'
import { CheckoutPage } from './CheckoutPage.tsx'
import { PlanSelection } from './PlanSelection.tsx'

const plans = billingPlansSchema.parse({ ...samplePlans, checkoutEnabled: true })
const free = subscriptionSchema.parse(sampleSubscription)
const start = checkoutStartSchema.parse({ ...sampleStart, toss: { ...sampleStart.toss, authUrl: 'http://127.0.0.1:18200/auth' } })
const succeeded = checkoutStatusSchema.parse(sampleSucceeded)
const id = start.checkout.id
const status = (checkout: Partial<CheckoutStatus['checkout']>, subscription: CheckoutStatus['subscription'] = null): CheckoutStatus =>
  ({ checkout: { ...start.checkout, ...checkout }, subscription })
const apiError = (status: number, code: string) => new ApiError(status, { error: { code, message: code, retryable: false }, requestId: 'r' })

let assign: ReturnType<typeof vi.fn>
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  assign = vi.fn()
  vi.stubGlobal('location', { ...window.location, origin: 'http://localhost:5173', assign })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); localStorage.clear() })

function mount(path: string, element: React.ReactNode, billing = true) {
  const capabilities = authCapabilitiesSchema.parse({ ...sampleCapabilities, featureFlags: { billing } })
  const router = createMemoryRouter([
    { path: '/billing/return', element },
    { path: '/account/subscription/checkout', element },
    { path: '/account/subscription', element: <h1>플랜 선택 화면</h1> },
    { path: '*', element: <h1>다른 화면</h1> },
  ], { initialEntries: [path] })
  render(<SessionContext value={{ user: null, setUser: vi.fn(), refresh: vi.fn(), capabilities, loading: false, error: undefined }}>
    <RouterProvider router={router} />
  </SessionContext>)
  return router
}

test('무료 사용자는 결제 확인으로 가고 해지 예정이나 결제 재시도 중에는 플랜 버튼이 막힌다', async () => {
  vi.spyOn(billingApi, 'plans').mockResolvedValue(plans)
  const read = vi.spyOn(billingApi, 'subscription').mockResolvedValue(free)
  mount('/account/subscription/checkout', <PlanSelection />)
  expect((await screen.findByRole('link', { name: '일반 시작하기' })).getAttribute('href')).toBe('/account/subscription/checkout?plan=basic')
  cleanup()

  read.mockResolvedValue(subscriptionSchema.parse(samplePastDue))
  mount('/account/subscription/checkout', <PlanSelection />)
  const toPro = await screen.findByRole<HTMLButtonElement>('button', { name: '프로로 변경' })
  expect(toPro.disabled).toBe(true)
  expect(document.getElementById(toPro.getAttribute('aria-describedby')!)?.textContent).toBe('결제가 되지 않아 다시 시도하고 있어요. 결제 수단을 바꾼 뒤 플랜을 변경할 수 있어요')
  expect(screen.queryByRole('link', { name: /시작하기/ })).toBeNull()
  cleanup()

  read.mockResolvedValue(subscriptionSchema.parse(sampleCancel.subscription))
  mount('/account/subscription/checkout', <PlanSelection />)
  expect(await screen.findByText(/에 구독이 끝날 예정이에요. 플랜을 바꾸려면 먼저 해지를 취소해 주세요$/)).toBeTruthy()
  expect(screen.getAllByRole<HTMLButtonElement>('button', { name: /변경$/ }).every((button) => button.disabled)).toBe(true)
})

test('두 필수 동의를 받아야 결제를 시작하고 응답을 받지 못해 다시 누르면 같은 멱등키로 보낸다', async () => {
  vi.spyOn(billingApi, 'plans').mockResolvedValue(plans)
  vi.spyOn(billingApi, 'subscription').mockResolvedValue(free)
  const begin = vi.spyOn(billingApi, 'startCheckout').mockRejectedValueOnce(new TransportError('timeout')).mockResolvedValue(start)
  mount('/account/subscription/checkout?plan=basic', <CheckoutPage />)
  const pay = await screen.findByRole<HTMLButtonElement>('button', { name: '결제 서비스로 이동' })
  expect(screen.getByText('3,500원', { selector: 'dd' })).toBeTruthy()
  expect(pay.disabled).toBe(true)
  expect(screen.getByText('필수 항목에 모두 동의하면 결제할 수 있어요')).toBeTruthy()

  // 보기는 금액을 채운 안내를 보여 준다
  fireEvent.click(screen.getByRole('button', { name: '정기 결제와 자동 갱신에 동의합니다 (필수) 보기' }))
  expect(screen.getByText(/오늘 3,500원이 결제되고/)).toBeTruthy()
  fireEvent.click(screen.getByLabelText('정기 결제와 자동 갱신에 동의합니다 (필수)'))
  expect(pay.disabled).toBe(true)
  fireEvent.click(screen.getByLabelText('이용약관과 해지, 환불 안내를 확인했습니다 (필수)'))
  fireEvent.click(pay)
  expect(await screen.findByText('결제창을 열지 못했어요. 결제된 금액은 없어요')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '다시 시도' }))
  await waitFor(() => expect(assign).toHaveBeenCalledOnce())

  expect(begin.mock.calls[0]).toEqual([{ kind: 'subscribe', planKey: 'basic', planVersion: plans.planVersion, termsVersion: plans.termsVersion, termsAccepted: true }, expect.any(String)])
  expect(begin.mock.calls[1][1]).toBe(begin.mock.calls[0][1])
  // 로컬 대역의 카드 등록 화면으로 옮기고 돌아올 주소에 결제 번호를 붙인다
  const url = new URL(assign.mock.calls[0][0])
  expect(url.origin + url.pathname).toBe('http://127.0.0.1:18200/auth')
  expect(url.searchParams.get('customerKey')).toBe(start.toss.customerKey)
  expect(url.searchParams.get('successUrl')).toBe(`http://localhost:5173/billing/return?checkoutId=${id}`)
  expect(url.searchParams.get('failUrl')).toBe(`http://localhost:5173/billing/return?checkoutId=${id}`)
  expect(lastCheckout()?.checkout.id).toBe(id)
  // 옮겨 가는 동안 포커스를 지킨 채 실행만 막는다
  expect(screen.getByRole('button', { name: '결제창을 여는 중이에요' }).getAttribute('aria-disabled')).toBe('true')
})

test('결제 정보가 바뀌면 동의를 풀고 새 금액을 읽고 진행 중인 결제나 구독이 있으면 새로 결제하지 않는다', async () => {
  const readPlans = vi.spyOn(billingApi, 'plans').mockResolvedValue(plans)
  vi.spyOn(billingApi, 'subscription').mockResolvedValue(free)
  const begin = vi.spyOn(billingApi, 'startCheckout').mockRejectedValueOnce(apiError(409, 'VERSION_CONFLICT'))
  mount('/account/subscription/checkout?plan=basic', <CheckoutPage />)
  const agree = () => {
    fireEvent.click(screen.getByLabelText('정기 결제와 자동 갱신에 동의합니다 (필수)'))
    fireEvent.click(screen.getByLabelText('이용약관과 해지, 환불 안내를 확인했습니다 (필수)'))
    fireEvent.click(screen.getByRole('button', { name: '결제 서비스로 이동' }))
  }
  await screen.findByRole('button', { name: '결제 서비스로 이동' })
  agree()
  expect(await screen.findByText('결제 정보가 바뀌었어요. 금액을 다시 확인해 주세요')).toBeTruthy()
  await waitFor(() => expect(readPlans).toHaveBeenCalledTimes(2))
  expect(screen.getByLabelText<HTMLInputElement>('정기 결제와 자동 갱신에 동의합니다 (필수)').checked).toBe(false)

  rememberCheckout(start)
  begin.mockRejectedValueOnce(apiError(409, 'BILLING_CHECKOUT_IN_PROGRESS'))
  agree()
  expect(await screen.findByRole('heading', { name: '진행 중인 결제가 있어요' })).toBeTruthy()
  expect(screen.getByRole('link', { name: '결제 결과 확인' }).getAttribute('href')).toBe(`/billing/return?checkoutId=${id}`)
  // 응답을 받은 요청은 새 멱등키로 다시 보낸다
  expect(begin.mock.calls[1][1]).not.toBe(begin.mock.calls[0][1])
  cleanup()

  vi.spyOn(billingApi, 'subscription').mockResolvedValue(subscriptionSchema.parse(samplePastDue))
  mount('/account/subscription/checkout?plan=pro', <CheckoutPage />)
  expect(await screen.findByRole('heading', { name: '이미 일반 플랜을 쓰고 있어요' })).toBeTruthy()
})

test('결제 시작이 막히거나 실패하면 바뀐 안내의 다음 자리로 포커스를 옮기고 요청 제한 동안은 다시 시작하지 않는다', async () => {
  vi.spyOn(billingApi, 'plans').mockResolvedValue(plans)
  vi.spyOn(billingApi, 'subscription').mockResolvedValue(free)
  const limited = new ApiError(429, { error: { code: 'RATE_LIMITED', message: 'RATE_LIMITED', retryable: true }, requestId: 'r' }, 1)
  const begin = vi.spyOn(billingApi, 'startCheckout').mockRejectedValueOnce(apiError(409, 'VERSION_CONFLICT'))
    .mockRejectedValueOnce(limited).mockRejectedValueOnce(apiError(409, 'BILLING_CHECKOUT_IN_PROGRESS'))
  mount('/account/subscription/checkout?plan=basic', <CheckoutPage />)
  const agree = () => {
    fireEvent.click(screen.getByLabelText('정기 결제와 자동 갱신에 동의합니다 (필수)'))
    fireEvent.click(screen.getByLabelText('이용약관과 해지, 환불 안내를 확인했습니다 (필수)'))
    fireEvent.click(screen.getByRole('button', { name: '결제 서비스로 이동' }))
  }
  await screen.findByRole('button', { name: '결제 서비스로 이동' })
  agree()
  // 금액을 다시 읽은 뒤 첫 동의 칸에서 다시 시작한다
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('정기 결제와 자동 갱신에 동의합니다 (필수)')))

  agree()
  // 공용 요청 제한 문구를 그대로 쓴다
  expect((await screen.findByRole('alert')).textContent).toContain(errorMessage(limited))
  const retry = screen.getByRole('button', { name: '다시 시도' })
  await waitFor(() => expect(document.activeElement).toBe(retry))
  expect(retry.getAttribute('aria-disabled')).toBe('true')
  expect(screen.getByRole('button', { name: '결제 서비스로 이동' }).getAttribute('aria-disabled')).toBe('true')
  fireEvent.click(retry)
  expect(begin).toHaveBeenCalledTimes(2)
  await waitFor(() => expect(retry.getAttribute('aria-disabled')).toBeNull(), { timeout: 2000 })

  fireEvent.click(retry)
  const heading = await screen.findByRole('heading', { name: '진행 중인 결제가 있어요' })
  await waitFor(() => expect(document.activeElement).toBe(heading))
})

test('결제를 끈 서버에서는 결제 복귀 주소로 들어와도 결과를 묻지 않고 플랜 선택으로 돌아간다', async () => {
  const read = vi.spyOn(billingApi, 'checkout')
  mount(`/billing/return?checkoutId=${id}`, <BillingReturnPage />, false)
  expect(await screen.findByRole('heading', { name: '플랜 선택 화면' })).toBeTruthy()
  expect(read).not.toHaveBeenCalled()
})

test('서버가 돌려준 대기 중 결제의 금액이 다르면 그 금액으로 다시 동의받고 그 결제로 등록창을 연다', async () => {
  vi.spyOn(billingApi, 'plans').mockResolvedValue(plans)
  vi.spyOn(billingApi, 'subscription').mockResolvedValue(free)
  const old = { ...start, checkout: { ...start.checkout, amountMinor: 4900, expiresAt: new Date(Date.now() + 600_000).toISOString() } }
  const begin = vi.spyOn(billingApi, 'startCheckout').mockResolvedValue(old)
  mount('/account/subscription/checkout?plan=basic', <CheckoutPage />)
  const agree = () => {
    fireEvent.click(screen.getByLabelText('정기 결제와 자동 갱신에 동의합니다 (필수)'))
    fireEvent.click(screen.getByLabelText('이용약관과 해지, 환불 안내를 확인했습니다 (필수)'))
    fireEvent.click(screen.getByRole('button', { name: '결제 서비스로 이동' }))
  }
  await screen.findByRole('button', { name: '결제 서비스로 이동' })
  agree()
  expect(await screen.findByText('결제 정보가 바뀌었어요. 금액을 다시 확인해 주세요')).toBeTruthy()
  // 화면 금액을 돌려받은 결제의 금액으로 바꾸고 동의를 다시 받는다
  expect(screen.getByText('4,900원', { selector: 'dd' })).toBeTruthy()
  expect(screen.getByLabelText<HTMLInputElement>('정기 결제와 자동 갱신에 동의합니다 (필수)').checked).toBe(false)
  expect(assign).not.toHaveBeenCalled()
  agree()
  // 결제 시작을 다시 부르지 않고 잡아 둔 결제로 등록창을 연다
  await waitFor(() => expect(assign).toHaveBeenCalledOnce())
  expect(begin).toHaveBeenCalledOnce()
  expect(new URL(assign.mock.calls[0][0]).searchParams.get('customerKey')).toBe(old.toss.customerKey)
  expect(lastCheckout()?.checkout.amountMinor).toBe(4900)
})

test('잡아 둔 결제가 만료됐으면 버리고 결제를 처음부터 시작한다', async () => {
  vi.spyOn(billingApi, 'plans').mockResolvedValue(plans)
  vi.spyOn(billingApi, 'subscription').mockResolvedValue(free)
  const old = { ...start, checkout: { ...start.checkout, amountMinor: 4900, expiresAt: new Date(Date.now() - 1000).toISOString() } }
  const fresh = { ...start, checkout: { ...start.checkout, id: 'fresh', amountMinor: 4900 } }
  const begin = vi.spyOn(billingApi, 'startCheckout').mockResolvedValueOnce(old).mockResolvedValue(fresh)
  mount('/account/subscription/checkout?plan=basic', <CheckoutPage />)
  const agree = () => {
    fireEvent.click(screen.getByLabelText('정기 결제와 자동 갱신에 동의합니다 (필수)'))
    fireEvent.click(screen.getByLabelText('이용약관과 해지, 환불 안내를 확인했습니다 (필수)'))
    fireEvent.click(screen.getByRole('button', { name: '결제 서비스로 이동' }))
  }
  await screen.findByRole('button', { name: '결제 서비스로 이동' })
  agree()
  await screen.findByText('4,900원', { selector: 'dd' })
  agree()
  await waitFor(() => expect(assign).toHaveBeenCalledOnce())
  expect(begin).toHaveBeenCalledTimes(2)
  expect(begin.mock.calls[1][1]).not.toBe(begin.mock.calls[0][1])
  expect(lastCheckout()?.checkout.id).toBe('fresh')
})

test('결제 설정이 꺼져 있거나 무료나 모르는 플랜이면 플랜 선택으로 돌아간다', async () => {
  vi.spyOn(billingApi, 'plans').mockResolvedValue(plans)
  vi.spyOn(billingApi, 'subscription').mockResolvedValue(free)
  for (const [path, billing] of [['/account/subscription/checkout?plan=basic', false], ['/account/subscription/checkout?plan=free', true], ['/account/subscription/checkout?plan=gold', true]] as const) {
    mount(path, <CheckoutPage />, billing)
    expect(await screen.findByRole('heading', { name: '플랜 선택 화면' })).toBeTruthy()
    cleanup()
  }
})

test('카드 등록에서 돌아오면 확인을 한 번 보내고 처리가 끝날 때까지 2초마다 물은 뒤 서버 결과로 완료를 그린다', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  rememberCheckout(start)
  const confirm = vi.spyOn(billingApi, 'confirmCheckout').mockResolvedValue(status({ status: 'processing' }))
  const read = vi.spyOn(billingApi, 'checkout').mockResolvedValueOnce(status({ status: 'processing' })).mockResolvedValue(succeeded)
  const router = mount(`/billing/return?checkoutId=${id}&customerKey=${start.toss.customerKey}&authKey=fake_ak_1`, <BillingReturnPage />)
  expect(screen.getByRole('heading', { name: '결제를 확인하고 있어요' })).toBeTruthy()
  await waitFor(() => expect(confirm).toHaveBeenCalledWith(id, { authKey: 'fake_ak_1', customerKey: start.toss.customerKey }))
  // 다시 들어와도 확인을 또 보내지 않도록 주소에서 등록 결과를 지운다
  await waitFor(() => expect(router.state.location.search).toBe(`?checkoutId=${id}`))
  await act(() => vi.advanceTimersByTimeAsync(4000))
  const title = await screen.findByRole('heading', { name: '일반 플랜 구독이 시작됐어요' })
  expect(read).toHaveBeenCalledTimes(2)
  expect(confirm).toHaveBeenCalledOnce()
  expect(document.activeElement).toBe(title)
  expect(screen.getByText(/다음 결제일은/)).toBeTruthy()
  expect(lastCheckout()).toBeUndefined()
})

test('30초 안에 결과를 받지 못하면 새로 결제하지 말고 다시 확인하라고 안내하고 같은 결제를 다시 묻는다', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const read = vi.spyOn(billingApi, 'checkout').mockResolvedValue(status({ status: 'processing' }))
  mount(`/billing/return?checkoutId=${id}`, <BillingReturnPage />)
  await act(() => vi.advanceTimersByTimeAsync(10000))
  expect(screen.getByText('평소보다 오래 걸리고 있어요')).toBeTruthy()
  await act(() => vi.advanceTimersByTimeAsync(22000))
  expect(await screen.findByRole('heading', { name: '결제 결과를 아직 확인하지 못했어요' })).toBeTruthy()
  read.mockResolvedValue(succeeded)
  const calls = read.mock.calls.length
  fireEvent.click(screen.getByRole('button', { name: '다시 확인' }))
  expect(await screen.findByRole('heading', { name: '일반 플랜 구독이 시작됐어요' })).toBeTruthy()
  expect(read.mock.calls.length).toBe(calls + 1)
  expect(read.mock.calls.at(-1)?.[0]).toBe(id)
})

test('결제창을 닫았거나 카드를 등록하지 못하면 같은 결제로 등록창을 다시 연다', async () => {
  rememberCheckout({ ...start, checkout: { ...start.checkout, expiresAt: new Date(Date.now() + 600_000).toISOString() } })
  vi.spyOn(billingApi, 'checkout').mockResolvedValue(status({ status: 'pending' }))
  const confirm = vi.spyOn(billingApi, 'confirmCheckout')
  mount(`/billing/return?checkoutId=${id}&code=PAY_PROCESS_CANCELED&message=x`, <BillingReturnPage />)
  expect(await screen.findByRole('heading', { name: '결제를 취소했어요' })).toBeTruthy()
  expect(confirm).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '다시 결제하기' }))
  await waitFor(() => expect(assign).toHaveBeenCalledOnce())
  expect(new URL(assign.mock.calls[0][0]).searchParams.get('customerKey')).toBe(start.toss.customerKey)
  cleanup()

  mount(`/billing/return?checkoutId=${id}&code=REJECT_CARD_COMPANY`, <BillingReturnPage />)
  expect(await screen.findByRole('heading', { name: '카드를 등록하지 못했어요' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '다시 결제하기' })).toBeTruthy()
})

test('등록창을 다시 열었다가 다른 이유로 거절되면 새 이유로 안내한다', async () => {
  rememberCheckout({ checkout: { ...start.checkout, expiresAt: new Date(Date.now() + 600_000).toISOString() }, toss: { ...start.toss, authUrl: null } })
  const request = vi.fn().mockRejectedValue(Object.assign(new Error('닫음'), { code: 'PAY_PROCESS_CANCELED' }))
  vi.stubGlobal('TossPayments', (clientKey: string) => ({ payment: ({ customerKey }: { customerKey: string }) => ({ requestBillingAuth: (options: unknown) => request(clientKey, customerKey, options) }) }))
  // 공식 스크립트를 읽은 것으로 둔다
  vi.spyOn(document.head, 'append').mockImplementation((script) => { (script as HTMLScriptElement).onload?.(new Event('load')) })
  vi.spyOn(billingApi, 'checkout').mockResolvedValue(status({ status: 'pending' }))
  mount(`/billing/return?checkoutId=${id}&code=REJECT_CARD_COMPANY`, <BillingReturnPage />)
  expect(await screen.findByRole('heading', { name: '카드를 등록하지 못했어요' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '다시 결제하기' }))
  expect(await screen.findByRole('heading', { name: '결제를 취소했어요' })).toBeTruthy()
  const url = `http://localhost:5173/billing/return?checkoutId=${id}`
  expect(request).toHaveBeenCalledWith(start.toss.clientKey, start.toss.customerKey, { method: 'CARD', successUrl: url, failUrl: url })
})

test.each([
  [{ status: 'failed', failure: { code: 'BILLING_CARD_DECLINED', message: '', retryable: true } }, '카드 결제가 승인되지 않았어요', '다시 결제하기'],
  [{ status: 'failed', failure: { code: 'BILLING_CARD_REGISTRATION_FAILED', message: '', retryable: true } }, '카드를 등록하지 못했어요', '다시 결제하기'],
  [{ status: 'failed', failure: { code: 'BILLING_PROVIDER_UNAVAILABLE', message: '', retryable: true } }, '지금은 결제할 수 없어요', '플랜 선택'],
  [{ status: 'failed', failure: { code: 'BILLING_PAYMENT_FAILED', message: '', retryable: true } }, '결제가 완료되지 않았어요', '다시 결제하기'],
  [{ status: 'expired' }, '결제 시간이 지났어요', '처음부터 다시'],
] as const)('서버 결과 %o 를 해당 안내로 그린다', async (checkout, title, action) => {
  vi.spyOn(billingApi, 'checkout').mockResolvedValue(status(checkout))
  mount(`/billing/return?checkoutId=${id}`, <BillingReturnPage />)
  expect(await screen.findByRole('heading', { name: title })).toBeTruthy()
  const link = screen.getByRole('link', { name: action })
  if (action !== '플랜 선택') expect(link.getAttribute('href')).toBe('/account/subscription/checkout?plan=basic')
})

test('확인 응답을 받지 못하면 다시 확인할 때 확인부터 다시 보낸다', async () => {
  const confirm = vi.spyOn(billingApi, 'confirmCheckout').mockRejectedValueOnce(new TransportError('timeout')).mockResolvedValue(succeeded)
  const read = vi.spyOn(billingApi, 'checkout')
  mount(`/billing/return?checkoutId=${id}&customerKey=c&authKey=a`, <BillingReturnPage />)
  expect(await screen.findByRole('heading', { name: '결제 결과를 아직 확인하지 못했어요' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '다시 확인' }))
  expect(await screen.findByRole('heading', { name: '일반 플랜 구독이 시작됐어요' })).toBeTruthy()
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(read).not.toHaveBeenCalled()
})

test('결제 번호가 없거나 찾지 못하거나 확인 시간이 지난 결제는 그에 맞게 안내한다', async () => {
  mount('/billing/return?status=succeeded', <BillingReturnPage />)
  expect(screen.getByRole('heading', { name: '확인할 결제가 없어요' })).toBeTruthy()
  cleanup()
  vi.spyOn(billingApi, 'checkout').mockRejectedValue(apiError(404, 'NOT_FOUND'))
  mount(`/billing/return?checkoutId=${id}`, <BillingReturnPage />)
  expect(await screen.findByRole('heading', { name: '확인할 결제가 없어요' })).toBeTruthy()
  cleanup()
  vi.spyOn(billingApi, 'confirmCheckout').mockRejectedValue(apiError(409, 'BILLING_CHECKOUT_EXPIRED'))
  mount(`/billing/return?checkoutId=${id}&customerKey=c&authKey=a`, <BillingReturnPage />)
  expect(await screen.findByRole('heading', { name: '결제 시간이 지났어요' })).toBeTruthy()
})
