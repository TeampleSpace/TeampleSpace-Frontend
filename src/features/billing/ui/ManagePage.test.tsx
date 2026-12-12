// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { SessionContext } from '../../../entities/session/sessionContext.ts'
import { authCapabilitiesSchema } from '../../../entities/session/model.ts'
import sampleCapabilities from '../../../../contracts/examples/capabilities.json'
import samplePlans from '../../../../contracts/examples/billing-plans.json'
import sampleFree from '../../../../contracts/examples/subscription.json'
import sampleCancel from '../../../../contracts/examples/subscription-cancel-scheduled.json'
import sampleDowngrade from '../../../../contracts/examples/subscription-downgrade-scheduled.json'
import samplePastDue from '../../../../contracts/examples/subscription-past-due.json'
import sampleProcessing from '../../../../contracts/examples/subscription-refund-processing.json'
import sampleEnded from '../../../../contracts/examples/subscription-ended.json'
import { billingApi } from '../../../entities/billing/api.ts'
import { billingPlansSchema, subscriptionSchema } from '../../../entities/billing/model.ts'
import type { Subscription } from '../../../entities/billing/model.ts'
import { ApiError, TransportError } from '../../../shared/api/client.ts'
import { SubscriptionManagePage } from './ManagePage.tsx'

const plans = billingPlansSchema.parse(samplePlans)
const free = subscriptionSchema.parse(sampleFree)
const scheduled = subscriptionSchema.parse(sampleCancel.subscription)
const active: Subscription = { ...scheduled, cancelAtPeriodEnd: false, nextChargeAt: scheduled.currentPeriod.end }
const downgrade = subscriptionSchema.parse(sampleDowngrade.subscription)
const pastDue = subscriptionSchema.parse(samplePastDue)
const processing = subscriptionSchema.parse(sampleProcessing.subscription)
const ended = subscriptionSchema.parse(sampleEnded)
const refunded: Subscription = { ...ended, lastEnded: { reason: 'refunded', at: '2026-12-13T01:00:00Z' } }
const apiError = (status: number, code: string) => new ApiError(status, { error: { code, message: code, retryable: false }, requestId: 'r' })

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); localStorage.clear() })

function mount(data?: Subscription) {
  vi.spyOn(billingApi, 'plans').mockResolvedValue(plans)
  if (data) vi.spyOn(billingApi, 'subscription').mockResolvedValue(data)
  vi.spyOn(billingApi, 'transactions').mockResolvedValue({ items: [], nextCursor: null })
  const capabilities = authCapabilitiesSchema.parse({ ...sampleCapabilities, featureFlags: { billing: true } })
  render(<SessionContext value={{ user: null, setUser: vi.fn(), refresh: vi.fn(), capabilities, loading: false, error: undefined }}>
    <MemoryRouter><SubscriptionManagePage /></MemoryRouter>
  </SessionContext>)
}
const plan = async (name: string) => within((await screen.findByRole('heading', { level: 2, name })).closest('section')!)
const row = (card: ReturnType<typeof within>, term: string) => {
  const value = card.getByText(term, { selector: 'dt' }).nextElementSibling!.cloneNode(true) as HTMLElement
  value.querySelectorAll('button').forEach((button) => button.remove())
  return value.textContent
}

test('구독 없음, 이용 중, 하위 변경 예약, 해지 예정, 결제 재시도 중을 서버 응답대로 그린다', async () => {
  mount(free)
  let card = await plan('무료 플랜')
  expect(card.queryByText(/이용 중|해지 예정|결제 실패/)).toBeNull()
  expect(row(card, '월 요금')).toBe('0원')
  expect(row(card, '결제 수단')).toBe('등록한 카드가 없어요')
  expect(card.getByRole('link', { name: '플랜 선택' }).getAttribute('href')).toBe('/account/subscription')
  cleanup()

  mount(active)
  card = await plan('일반 플랜')
  expect(card.getByText('이용 중')).toBeTruthy()
  expect(row(card, '월 요금')).toBe('3,500원, 부가세 포함')
  expect(row(card, '다음 결제일')).toBe('2027년 1월 12일')
  expect(row(card, '결제 수단')).toBe('현대카드 끝자리 123*')
  expect(card.getByRole('button', { name: '해지 예약' })).toBeTruthy()
  expect(screen.getByText('테스트 결제 모드예요. 카드를 등록해도 실제로 결제되지 않아요')).toBeTruthy()
  cleanup()

  mount(downgrade)
  card = await plan('프로 플랜')
  expect(card.getByText('이용 중')).toBeTruthy()
  expect(row(card, '변경 예정')).toMatch(/^1월 12일부터 일반 플랜/)
  expect(card.getByRole('button', { name: '변경 취소' })).toBeTruthy()
  cleanup()

  mount(scheduled)
  card = await plan('일반 플랜')
  expect(card.getByText('해지 예정')).toBeTruthy()
  expect(row(card, '이용 종료일')).toBe('2027년 1월 12일')
  expect(card.queryByRole('button', { name: '해지 예약' })).toBeNull()
  expect(screen.getByText('2027년 1월 12일에 구독이 끝나요')).toBeTruthy()
  expect(screen.getAllByRole('button', { name: '해지 취소' })).toHaveLength(2)
  cleanup()

  mount(pastDue)
  card = await plan('일반 플랜')
  expect(card.getByText('결제 실패')).toBeTruthy()
  // 결제 재시도 중에는 바로 해지되므로 카드 버튼도 해지다
  expect(card.getByRole('button', { name: '해지' })).toBeTruthy()
  expect(card.queryByRole('button', { name: '해지 예약' })).toBeNull()
  expect(row(card, '다시 시도하는 날')).toBe('2027년 1월 15일')
  expect(screen.getByText('이번 달 결제에 실패했어요')).toBeTruthy()
  expect(screen.getByText(/^1월 15일에 다시 시도해요. 3번 중 1번째 시도예요/)).toBeTruthy()
})

test('해지하면 해지 예정과 이용 종료일, 해지 취소가 보이고 취소하면 이용 중으로 돌아온다', async () => {
  mount(active)
  const cancel = vi.spyOn(billingApi, 'cancel').mockResolvedValue({ subscription: scheduled })
  const resume = vi.spyOn(billingApi, 'resume').mockResolvedValue({ subscription: active })
  fireEvent.click(await screen.findByRole('button', { name: '해지 예약' }))
  const dialog = within(screen.getByRole('dialog', { name: '구독 해지를 예약할까요?' }))
  expect(dialog.getByText(/2026년 12월 19일까지 전액 환불받을 수 있어요/)).toBeTruthy()
  const confirm = dialog.getByRole('button', { name: '해지 예약' })
  fireEvent.click(confirm)
  fireEvent.click(confirm)
  expect(await screen.findByText('해지를 예약했어요. 1월 12일까지 일반 플랜을 쓸 수 있어요')).toBeTruthy()
  expect(cancel).toHaveBeenCalledOnce()
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  let card = await plan('일반 플랜')
  expect(card.getByText('해지 예정')).toBeTruthy()
  expect(row(card, '이용 종료일')).toBe('2027년 1월 12일')

  const undo = card.getByRole('button', { name: '해지 취소' })
  fireEvent.click(undo)
  fireEvent.click(undo)
  expect(await screen.findByText('해지를 취소했어요. 1월 12일에 다음 결제가 진행돼요')).toBeTruthy()
  expect(resume).toHaveBeenCalledOnce()
  card = await plan('일반 플랜')
  expect(card.getByText('이용 중')).toBeTruthy()
  expect(row(card, '다음 결제일')).toBe('2027년 1월 12일')
})

test('끊긴 요청은 같은 키로 다시 보내고 서버가 거절하면 이유를 보이고 최신 상태를 다시 읽는다', async () => {
  mount(active)
  const cancel = vi.spyOn(billingApi, 'cancel')
    .mockRejectedValueOnce(new TransportError('timeout'))
    .mockResolvedValueOnce({ subscription: scheduled })
  fireEvent.click(await screen.findByRole('button', { name: '해지 예약' }))
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.click(dialog.getByRole('button', { name: '해지 예약' }))
  expect(await dialog.findByText('해지 결과를 확인하지 못했어요. 다시 시도해도 한 번만 처리돼요')).toBeTruthy()
  // 결과를 모르니 구독을 다시 읽는다
  await waitFor(() => expect(billingApi.subscription).toHaveBeenCalledTimes(2))
  fireEvent.click(dialog.getByRole('button', { name: '다시 시도' }))
  expect(await screen.findByText(/^해지를 예약했어요/)).toBeTruthy()
  expect(cancel).toHaveBeenCalledTimes(2)
  expect(cancel.mock.calls[1][0]).toBe(cancel.mock.calls[0][0])

  // 서버가 거절하면 다시 시도 없이 이유를 보이고 다음 요청은 새 키로 보낸다
  const read = vi.mocked(billingApi.subscription).mockResolvedValue(free)
  const resume = vi.spyOn(billingApi, 'resume').mockRejectedValue(apiError(409, 'BILLING_SUBSCRIPTION_NOT_ACTIVE'))
  fireEvent.click((await plan('일반 플랜')).getByRole('button', { name: '해지 취소' }))
  expect(await screen.findByText('이용 기간이 끝나 해지를 취소할 수 없어요. 플랜을 다시 골라 주세요')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '다시 시도' })).toBeNull()
  expect(await plan('무료 플랜')).toBeTruthy()
  expect(read).toHaveBeenCalledTimes(3)
  expect(resume).toHaveBeenCalledOnce()
})

test('알 수 없는 409는 일반 실패 문구로 보이고 서버 문장을 쓰지 않는다', async () => {
  mount(active)
  vi.spyOn(billingApi, 'cancel').mockRejectedValue(apiError(409, 'SOMETHING_NEW'))
  fireEvent.click(await screen.findByRole('button', { name: '해지 예약' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '해지 예약' }))
  expect(await screen.findByText('해지를 예약하지 못했어요. 구독은 그대로예요')).toBeTruthy()
  expect(screen.queryByText('SOMETHING_NEW')).toBeNull()
})

test('환불받고 해지하면 확인 단계를 거쳐 한 번만 요청하고 처리가 끝나면 무료 전환을 알린다', async () => {
  mount()
  vi.spyOn(billingApi, 'subscription').mockResolvedValueOnce(active).mockResolvedValue(refunded)
  const refund = vi.spyOn(billingApi, 'refund').mockResolvedValue({ subscription: processing })
  fireEvent.click(await screen.findByRole('button', { name: '해지 예약' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '환불받고 바로 해지' }))
  const dialog = within(screen.getByRole('dialog', { name: '환불하고 지금 해지할까요?' }))
  expect(document.activeElement).toBe(dialog.getByRole('button', { name: '취소' }))
  fireEvent.click(dialog.getByRole('button', { name: '환불하고 해지' }))
  expect(dialog.getByRole('button', { name: '환불하고 있어요' })).toBeTruthy()
  expect(dialog.getByRole<HTMLButtonElement>('button', { name: '취소' }).disabled).toBe(true)
  fireEvent.click(dialog.getByRole('button', { name: '환불하고 있어요' }))
  expect(await screen.findByText('환불을 처리하고 있어요')).toBeTruthy()
  expect(refund).toHaveBeenCalledOnce()
  // 처리 중에는 해지 버튼을 숨기고 2초 뒤 다시 읽어 끝난 결과를 그린다
  expect(screen.queryByRole('button', { name: '해지 예약' })).toBeNull()
  expect(await screen.findByText('환불하고 무료 플랜으로 바꿨어요', undefined, { timeout: 4000 })).toBeTruthy()
  expect(await plan('무료 플랜')).toBeTruthy()
  // 구독이 바뀌었으니 환불 기록이 보이도록 결제 내역을 다시 읽는다
  await waitFor(() => expect(vi.mocked(billingApi.transactions).mock.calls.length).toBeGreaterThanOrEqual(3))

  fireEvent.click(screen.getByRole('button', { name: '닫기' }))
  expect(screen.queryByText('환불하고 무료 플랜으로 바꿨어요')).toBeNull()
  cleanup()
  mount(refunded)
  expect(await plan('무료 플랜')).toBeTruthy()
  expect(screen.queryByText('환불하고 무료 플랜으로 바꿨어요')).toBeNull()
})

test('환불 조건이 바뀌어 거절되면 구독은 그대로라고 알리고 이유를 보인다', async () => {
  mount()
  const used: Subscription = { ...active, refund: { ...active.refund!, eligible: false, reason: 'used' } }
  vi.spyOn(billingApi, 'subscription').mockResolvedValueOnce(active).mockResolvedValue(used)
  vi.spyOn(billingApi, 'refund').mockRejectedValue(apiError(409, 'BILLING_REFUND_NOT_ALLOWED'))
  fireEvent.click(await screen.findByRole('button', { name: '해지 예약' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '환불받고 바로 해지' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '환불하고 해지' }))
  expect(await screen.findByText('환불 조건이 바뀌어 환불하지 못했어요. 구독은 그대로예요')).toBeTruthy()
  const dialog = within(screen.getByRole('dialog', { name: '환불하고 지금 해지할까요?' }))
  await waitFor(() => expect(dialog.getByText(/^이번 결제는 환불되지 않아요. 결제한 뒤에 AI 기능을 썼어요/)).toBeTruthy())
  expect(screen.queryByRole('button', { name: '다시 시도' })).toBeNull()
})

test('결제 실패로 무료가 되면 이유와 날짜, 플랜 선택을 알리고 닫으면 다시 보이지 않는다', async () => {
  mount(ended)
  expect(await screen.findByText('결제가 되지 않아 1월 21일에 무료 플랜으로 바뀌었어요')).toBeTruthy()
  const notice = within(screen.getByRole('region', { name: '결제가 되지 않아 1월 21일에 무료 플랜으로 바뀌었어요' }))
  expect(notice.getByRole('link', { name: '플랜 선택' }).getAttribute('href')).toBe('/account/subscription')
  fireEvent.click(notice.getByRole('button', { name: '닫기' }))
  expect(screen.queryByText(/무료 플랜으로 바뀌었어요/)).toBeNull()
  expect(document.activeElement?.getAttribute('aria-labelledby')).toBe('manage-plan')
})

test('환불이 실패해도 해지를 예약할 수 있고 해지 예정이어도 환불 기한 안이면 바로 환불받을 수 있다', async () => {
  const refundFailed: Subscription = { ...active, refund: { ...active.refund!, eligible: false, reason: null, status: 'failed' } }
  mount(refundFailed)
  expect(await screen.findByText('환불을 처리하지 못했어요')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '해지 예약' }))
  const dialog = within(screen.getByRole('dialog', { name: '구독 해지를 예약할까요?' }))
  expect(dialog.queryByRole('button', { name: '환불받고 바로 해지' })).toBeNull()
  expect(dialog.queryByText(/환불받을 수 있어요/)).toBeNull()
  cleanup()

  mount(scheduled)
  const refund = vi.spyOn(billingApi, 'refund').mockResolvedValue({ subscription: processing })
  const card = await plan('일반 플랜')
  fireEvent.click(card.getByRole('button', { name: '환불받고 바로 해지' }))
  fireEvent.click(within(screen.getByRole('dialog', { name: '환불하고 지금 해지할까요?' })).getByRole('button', { name: '환불하고 해지' }))
  expect(await screen.findByText('환불을 처리하고 있어요')).toBeTruthy()
  expect(refund).toHaveBeenCalledOnce()
})

test('환불 처리 중 재조회는 30초 뒤 멈추고 다시 확인을 누르면 이어서 읽는다', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  mount(processing)
  expect(await screen.findByText('환불을 처리하고 있어요')).toBeTruthy()
  const read = vi.mocked(billingApi.subscription)
  for (let step = 0; step < 16; step += 1) await act(() => vi.advanceTimersByTimeAsync(2000))
  expect(screen.getByText('아직 처리 결과를 확인하지 못했어요. 잠시 뒤 다시 확인해 주세요')).toBeTruthy()
  const reads = read.mock.calls.length
  expect(reads).toBeGreaterThanOrEqual(14)
  expect(reads).toBeLessThanOrEqual(16)
  for (let step = 0; step < 10; step += 1) await act(() => vi.advanceTimersByTimeAsync(2000))
  expect(read).toHaveBeenCalledTimes(reads)

  read.mockResolvedValue(refunded)
  fireEvent.click(screen.getByRole('button', { name: '다시 확인' }))
  expect(document.activeElement?.getAttribute('aria-labelledby')).toBe('manage-plan')
  await act(() => vi.advanceTimersByTimeAsync(2100))
  expect(read).toHaveBeenCalledTimes(reads + 1)
  expect(screen.getByText('환불하고 무료 플랜으로 바꿨어요')).toBeTruthy()
})

test('어떤 요청이든 성공하면 끊겼던 다른 요청의 키를 버려 다음 해지는 새 요청으로 보낸다', async () => {
  mount(downgrade)
  const read = vi.mocked(billingApi.subscription)
  const cancel = vi.spyOn(billingApi, 'cancel').mockRejectedValueOnce(new TransportError('timeout')).mockResolvedValue({ subscription: { ...downgrade, cancelAtPeriodEnd: true, pendingPlan: null } })
  fireEvent.click(await screen.findByRole('button', { name: '해지 예약' }))
  let dialog = within(screen.getByRole('dialog'))
  fireEvent.click(dialog.getByRole('button', { name: '해지 예약' }))
  expect(await dialog.findByText('해지 결과를 확인하지 못했어요. 다시 시도해도 한 번만 처리돼요')).toBeTruthy()
  fireEvent.click(dialog.getByRole('button', { name: '계속 이용' }))

  // 끊긴 해지가 서버에서는 처리되어 다른 요청의 거절 뒤 다시 읽으면 해지 예정으로 보인다
  read.mockResolvedValue({ ...downgrade, cancelAtPeriodEnd: true, nextChargeAt: null, pendingPlan: null })
  vi.spyOn(billingApi, 'clearDowngrade').mockRejectedValue(apiError(409, 'BILLING_SUBSCRIPTION_NOT_ACTIVE'))
  fireEvent.click(screen.getByRole('button', { name: '변경 취소' }))
  const card = await plan('프로 플랜')
  expect(await card.findByText('해지 예정')).toBeTruthy()
  vi.spyOn(billingApi, 'resume').mockResolvedValue({ subscription: { ...downgrade, pendingPlan: null } })
  fireEvent.click(card.getByRole('button', { name: '해지 취소' }))
  expect(await screen.findByText(/^해지를 취소했어요/)).toBeTruthy()

  fireEvent.click(await card.findByRole('button', { name: '해지 예약' }))
  dialog = within(screen.getByRole('dialog'))
  fireEvent.click(dialog.getByRole('button', { name: '해지 예약' }))
  await waitFor(() => expect(cancel).toHaveBeenCalledTimes(2))
  expect(cancel.mock.calls[1][0]).not.toBe(cancel.mock.calls[0][0])
})

test('같은 키의 요청을 아직 처리 중이라는 응답은 결과 모름으로 보고 같은 키로 다시 보낸다', async () => {
  mount(active)
  const cancel = vi.spyOn(billingApi, 'cancel').mockRejectedValueOnce(apiError(409, 'REQUEST_IN_PROGRESS')).mockResolvedValue({ subscription: scheduled })
  fireEvent.click(await screen.findByRole('button', { name: '해지 예약' }))
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.click(dialog.getByRole('button', { name: '해지 예약' }))
  expect(await dialog.findByText('해지 결과를 확인하지 못했어요. 다시 시도해도 한 번만 처리돼요')).toBeTruthy()
  fireEvent.click(dialog.getByRole('button', { name: '다시 시도' }))
  expect(await screen.findByText(/^해지를 예약했어요/)).toBeTruthy()
  expect(cancel.mock.calls[1][0]).toBe(cancel.mock.calls[0][0])
})

test('결제 재시도 중 해지에 성공하면 창이 닫힌 뒤 구독 카드에 포커스를 두고 다른 화면에서 결과를 들고 오면 구독 카드에서 시작한다', async () => {
  // 브라우저처럼 창을 닫으면 연 버튼으로 돌려놓고 그 버튼이 사라졌으면 포커스를 잃는다
  const { showModal, close } = HTMLDialogElement.prototype
  let opener: HTMLElement | null = null
  HTMLDialogElement.prototype.showModal = function () { opener = document.activeElement as HTMLElement; this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    if (opener?.isConnected) opener.focus()
    else (document.activeElement as HTMLElement | null)?.blur()
  }
  try {
    mount(pastDue)
    vi.spyOn(billingApi, 'cancel').mockResolvedValue({ subscription: free })
    const leave = await screen.findByRole('button', { name: '해지' })
    leave.focus()
    fireEvent.click(leave)
    fireEvent.click(within(screen.getByRole('dialog', { name: '구독을 해지할까요?' })).getByRole('button', { name: '해지' }))
    expect(await screen.findByText('구독을 해지했어요. 무료 플랜으로 바뀌었어요')).toBeTruthy()
    const card = (await screen.findByRole('heading', { level: 2, name: '무료 플랜' })).closest('section')
    await waitFor(() => expect(document.activeElement).toBe(card))
  } finally {
    HTMLDialogElement.prototype.showModal = showModal
    HTMLDialogElement.prototype.close = close
  }
  cleanup()

  vi.spyOn(billingApi, 'plans').mockResolvedValue(plans)
  vi.spyOn(billingApi, 'subscription').mockResolvedValue(active)
  vi.spyOn(billingApi, 'transactions').mockResolvedValue({ items: [], nextCursor: null })
  const capabilities = authCapabilitiesSchema.parse({ ...sampleCapabilities, featureFlags: { billing: true } })
  render(<SessionContext value={{ user: null, setUser: vi.fn(), refresh: vi.fn(), capabilities, loading: false, error: undefined }}>
    <MemoryRouter initialEntries={[{ pathname: '/account/subscription/manage', state: { said: '결제 수단을 바꿨어요. 다음 결제부터 새 카드로 결제돼요' } }]}><SubscriptionManagePage /></MemoryRouter>
  </SessionContext>)
  expect(await screen.findByText('결제 수단을 바꿨어요. 다음 결제부터 새 카드로 결제돼요')).toBeTruthy()
  const card = (await screen.findByRole('heading', { level: 2, name: '일반 플랜' })).closest('section')
  await waitFor(() => expect(document.activeElement).toBe(card))
})
