// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { SessionContext } from '../../../entities/session/sessionContext.ts'
import { authCapabilitiesSchema } from '../../../entities/session/model.ts'
import sampleCapabilities from '../../../../contracts/examples/capabilities.json'
import samplePlans from '../../../../contracts/examples/billing-plans.json'
import sampleSubscription from '../../../../contracts/examples/subscription.json'
import sampleCancel from '../../../../contracts/examples/subscription-cancel-scheduled.json'
import { billingApi } from '../../../entities/billing/api.ts'
import { billingPlansSchema, subscriptionSchema } from '../../../entities/billing/model.ts'
import type { Subscription } from '../../../entities/billing/model.ts'
import { SubscriptionPage } from './BillingPage.tsx'
import { SubscriptionEntry } from './SubscriptionEntry.tsx'

const plans = billingPlansSchema.parse(samplePlans)
const subscription = subscriptionSchema.parse(sampleSubscription)
const paid = subscriptionSchema.parse(sampleCancel.subscription)
paid.cancelAtPeriodEnd = false
paid.nextChargeAt = paid.currentPeriod.end

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

function mount(billing: boolean) {
  const capabilities = authCapabilitiesSchema.parse({ ...sampleCapabilities, featureFlags: { billing } })
  render(<SessionContext value={{ user: null, setUser: vi.fn(), refresh: vi.fn(), capabilities, loading: false, error: undefined }}>
    <MemoryRouter><SubscriptionPage /></MemoryRouter>
  </SessionContext>)
}

test('결제 설정이 꺼져 있으면 준비 중 안내만 보여 주고 요금을 요청하거나 고정 요금을 그리지 않는다', () => {
  const read = vi.spyOn(billingApi, 'plans')
  mount(false)
  expect(screen.getByRole('heading', { name: '개인 월 구독' })).toBeTruthy()
  expect(screen.getByText('결제 서비스를 준비하고 있어요')).toBeTruthy()
  expect(screen.queryByText(/AI 호출|3,500원|사용량/)).toBeNull()
  expect(read).not.toHaveBeenCalled()
})

test('요금제와 이번 달 사용량을 서버 값으로 그리고 결제를 열기 전에는 시작 버튼을 막는다', async () => {
  vi.spyOn(billingApi, 'plans').mockResolvedValue({ ...plans, checkoutEnabled: false })
  vi.spyOn(billingApi, 'subscription').mockResolvedValue(subscription)
  mount(true)
  expect(screen.getAllByRole('status').map((item) => item.textContent)).toEqual(['사용량을 불러오고 있어요', '요금제를 불러오고 있어요'])
  const usage = within(await screen.findByRole('region', { name: '이번 달 사용량' }))
  expect(screen.getByRole('heading', { name: '플랜 선택' })).toBeTruthy()
  expect(screen.getByText('테스트 결제 모드예요. 카드를 등록해도 실제로 결제되지 않아요')).toBeTruthy()
  expect(usage.getByText('무료 플랜, 12월 1일부터 12월 31일까지')).toBeTruthy()
  expect(usage.getByText('0 / 1회')).toBeTruthy()
  expect(usage.getByText('1회 남음')).toBeTruthy()
  expect(usage.getByText('2 / 5회')).toBeTruthy()
  expect(usage.getByText('1 / 1개')).toBeTruthy()
  expect(usage.getByText('모두 썼어요')).toBeTruthy()
  expect(usage.getByText('3MB / 100MB')).toBeTruthy()
  expect(usage.getByText('97MB 남음')).toBeTruthy()
  expect(usage.getByText('횟수는 2027년 1월 1일에 다시 채워져요')).toBeTruthy()

  const cards = screen.getAllByRole('listitem').filter((item) => item.querySelector('h2'))
  expect(cards.map((card) => card.querySelector('h2')?.textContent)).toEqual(['무료', '일반', '프로'])
  const [free, basic, pro] = cards.map((card) => within(card))
  expect(free.getByText('0원')).toBeTruthy()
  expect(free.getByText('현재 플랜')).toBeTruthy()
  expect(free.getByText('직접 만드는 프로젝트 1개')).toBeTruthy()
  expect(basic.getByText('3,500원')).toBeTruthy()
  expect(basic.getByText('PPT 생성 월 10회')).toBeTruthy()
  expect(basic.getByText('직접 만드는 프로젝트 3개까지')).toBeTruthy()
  expect(pro.getByText('7,500원')).toBeTruthy()
  expect(pro.getByText('자료 요약과 조사 월 150회')).toBeTruthy()
  expect(pro.getByText('직접 만드는 프로젝트 무제한')).toBeTruthy()
  expect(pro.getByText('자료 업로드 2GB')).toBeTruthy()
  expect(pro.getByText('PPT 수정과 PPTX, PDF 내보내기')).toBeTruthy()
  const start = basic.getByRole('button', { name: '일반 시작하기' }) as HTMLButtonElement
  expect(start.disabled).toBe(true)
  expect(document.getElementById(start.getAttribute('aria-describedby') ?? '')?.textContent)
    .toBe('결제는 준비 중이에요. 지금은 요금제와 내 사용량만 볼 수 있어요')
  expect(screen.getByText(/표시 가격은 부가세를 포함한 금액이에요/)).toBeTruthy()
})

test('모르는 한도 이름은 그리지 않고 한도가 없으면 제한 없음으로 보여 준다', async () => {
  vi.spyOn(billingApi, 'plans').mockResolvedValue({ ...plans, testMode: false, checkoutEnabled: true,
    plans: [{ ...plans.plans[0], limits: { ...plans.plans[0].limits, futureMetric: 3 } }] })
  vi.spyOn(billingApi, 'subscription').mockResolvedValue({ ...subscription, testMode: false,
    usage: { ownedProjects: { used: 2, limit: null }, futureMetric: { used: 1, limit: 3 } } })
  mount(true)
  const usage = within(await screen.findByRole('region', { name: '이번 달 사용량' }))
  expect(usage.getAllByRole('listitem')).toHaveLength(1)
  expect(usage.getByText('2개')).toBeTruthy()
  expect(usage.getByText('제한 없음')).toBeTruthy()
  expect(screen.queryByText(/futureMetric/)).toBeNull()
  expect(screen.queryByText(/테스트 결제 모드/)).toBeNull()
  expect(screen.queryByText(/결제는 준비 중이에요/)).toBeNull()
})

test('요금제를 불러오지 못하면 다시 시도할 수 있고 사용량만 실패하면 요금제는 그대로 보인다', async () => {
  const readPlans = vi.spyOn(billingApi, 'plans').mockRejectedValueOnce(new Error('끊김')).mockResolvedValue(plans)
  vi.spyOn(billingApi, 'subscription').mockRejectedValue(new Error('끊김'))
  mount(true)
  await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2))
  expect(screen.getByText('사용량을 불러오지 못했어요')).toBeTruthy()
  fireEvent.click(within(screen.getByText('요금제를 불러오지 못했어요').parentElement!).getByRole('button', { name: '다시 시도' }))
  expect(await screen.findByRole('heading', { name: '일반' })).toBeTruthy()
  expect(readPlans).toHaveBeenCalledTimes(2)
  expect(document.activeElement?.contains(screen.getByRole('heading', { name: '일반' }))).toBe(true)
  // 사용량을 모르면 현재 플랜을 표시하지 않는다
  expect(screen.queryByText('현재 플랜')).toBeNull()
  expect(screen.getByText('사용량을 불러오지 못했어요')).toBeTruthy()
})

test('사용량 응답의 기간이 날짜가 아니면 화면 전체 대신 사용량 조회 실패로 보여 준다', async () => {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => Response.json(String(input).endsWith('/me/subscription')
    ? { ...sampleSubscription, currentPeriod: { start: '', end: '2026-13-45' } } : samplePlans)))
  mount(true)
  expect(await screen.findByText('사용량을 불러오지 못했어요')).toBeTruthy()
  expect(await screen.findByRole('heading', { name: '일반' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '다시 시도' })).toBeTruthy()
})

test('내 계정의 구독 줄은 서버의 구독 상태에 맞는 글과 버튼을 보여 준다', () => {
  const view = render(<MemoryRouter><SubscriptionEntry loading /></MemoryRouter>)
  const entry = () => within(screen.getByRole('region', { name: '구독' }))
  expect(entry().getByText('플랜을 확인하고 있어요')).toBeTruthy()
  const cases: [Subscription, string, string, string][] = [
    [subscription, '무료 플랜', '플랜 선택', '/account/subscription'],
    [paid, '일반 플랜, 다음 결제일 2027년 1월 12일', '구독 관리', '/account/subscription/manage'],
    [{ ...paid, cancelAtPeriodEnd: true, nextChargeAt: null }, '일반 플랜, 2027년 1월 12일에 종료', '구독 관리', '/account/subscription/manage'],
    [{ ...paid, status: 'past_due' }, '일반 플랜, 결제 실패', '구독 관리', '/account/subscription/manage'],
  ]
  for (const [data, text, label, href] of cases) {
    view.rerender(<MemoryRouter><SubscriptionEntry loading={false} data={data} /></MemoryRouter>)
    expect(entry().getByText(text)).toBeTruthy()
    expect(entry().getByRole('link', { name: label }).getAttribute('href')).toBe(href)
  }
})
