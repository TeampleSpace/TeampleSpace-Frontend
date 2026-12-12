// @vitest-environment jsdom
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import Account from './Account.tsx'
import { SessionContext } from '../../../entities/session/sessionContext.ts'
import { authCapabilitiesSchema } from '../../../entities/session/model.ts'
import type { User } from '../../../entities/session/model.ts'
import { authApi } from '../../../entities/session/api.ts'
import { billingApi } from '../../../entities/billing/api.ts'
import { subscriptionSchema } from '../../../entities/billing/model.ts'
import { ApiError } from '../../../shared/api/client.ts'
import sampleFree from '../../../../contracts/examples/subscription.json'
import sampleCancel from '../../../../contracts/examples/subscription-cancel-scheduled.json'

const user: User = { id: 'member', name: '팀원', email: 'member@example.test', canEmailReauth: true,
  consentVersions: {}, ownedProjectCount: 0, onboardingStatus: 'completed', version: 1,
  identities: [{ provider: 'kakao', maskedEmail: 'm***@example.test', linkedAt: '2026-11-18T00:00:00Z' }] }

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

function openDeletion(email: boolean, kakao: boolean, billing = false, entry = '/account') {
  const capabilities = authCapabilitiesSchema.parse({ configVersion: '1', policyRevision: '1', uploadTypes: [], formats: [], fonts: [], featureFlags: { billing },
    legalDocuments: [], idempotencyRetentionSeconds: 86400, listLimit: { default: 20, max: 100 },
    authProviders: [{ provider: 'email', enabled: email, reauthEnabled: email }, { provider: 'kakao', enabled: kakao, reauthEnabled: kakao }] })
  const router = createMemoryRouter([{ path: '/account', element: <Account /> }], { initialEntries: [entry] })
  render(<SessionContext value={{ user, capabilities, loading: false, error: undefined,
    refresh: async () => user, setUser: () => {} }}><RouterProvider router={router} /></SessionContext>)
  fireEvent.click(screen.getByRole('button', { name: '탈퇴하기' }))
}

test('검증된 이메일이 있어도 메일 기능이 꺼지면 연결된 소셜 재인증을 제공한다', () => {
  openDeletion(false, true)
  expect((screen.getByRole('button', { name: '카카오로 본인 확인' }) as HTMLButtonElement).disabled).toBe(false)
  expect(screen.queryByRole('button', { name: '본인 확인 코드 받기' })).toBeNull()
  expect(screen.getByText('이메일 본인 확인을 준비 중이에요')).toBeTruthy()
})

test('이메일과 소셜을 모두 사용할 수 있으면 두 방법을 선택할 수 있다', () => {
  openDeletion(true, true)
  expect((screen.getByRole('button', { name: '카카오로 본인 확인' }) as HTMLButtonElement).disabled).toBe(false)
  expect((screen.getByRole('button', { name: '본인 확인 코드 받기' }) as HTMLButtonElement).disabled).toBe(false)
})

test('활성화된 재인증 수단이 없으면 불가능한 인증 버튼을 제시하지 않는다', () => {
  openDeletion(false, false)
  expect(screen.queryByRole('button', { name: '카카오로 본인 확인' })).toBeNull()
  expect(screen.queryByRole('button', { name: '본인 확인 코드 받기' })).toBeNull()
  expect(screen.getByText('현재 사용할 수 있는 본인 확인 수단이 없어요. 계정 지원 담당자에게 문의해 주세요')).toBeTruthy()
})

test('화면 테마를 고르면 바로 적용하고 시스템 설정으로 되돌릴 수 있다', () => {
  openDeletion(true, false)
  fireEvent.click(screen.getByRole('button', { name: '취소' }))
  const select = screen.getByRole('combobox', { name: '화면 테마' })
  fireEvent.change(select, { target: { value: 'dark' } })
  expect(document.documentElement.dataset.theme).toBe('dark')
  expect(localStorage.getItem('theme')).toBe('dark')
  fireEvent.change(select, { target: { value: 'system' } })
  expect(document.documentElement.dataset.theme).toBeUndefined()
  expect(localStorage.getItem('theme')).toBeNull()
})

const free = subscriptionSchema.parse(sampleFree)
const scheduled = subscriptionSchema.parse(sampleCancel.subscription)

test('해지 예정이어도 살아 있는 구독이 있으면 탈퇴 버튼을 막고 구독 관리로 안내한다', async () => {
  vi.spyOn(billingApi, 'subscription').mockResolvedValue(scheduled)
  openDeletion(true, false, true)
  const dialog = within(screen.getByRole('dialog', { name: '회원 탈퇴' }))
  expect(await dialog.findByText('구독을 먼저 해지해 주세요. 이용 기간이 끝난 뒤에 탈퇴할 수 있어요')).toBeTruthy()
  expect(dialog.getByRole('link', { name: '구독 관리' }).getAttribute('href')).toBe('/account/subscription/manage')
  expect(dialog.getByRole<HTMLButtonElement>('button', { name: '회원 탈퇴' }).disabled).toBe(true)
  expect(dialog.queryByRole('button', { name: '본인 확인 코드 받기' })).toBeNull()
  expect(screen.getByText('일반 플랜, 2027년 1월 12일에 종료')).toBeTruthy()
})

test('탈퇴 요청이 구독이나 처리 중인 결제로 거절되면 서버 문장 대신 이유를 보이고 구독을 다시 읽는다', async () => {
  const read = vi.spyOn(billingApi, 'subscription').mockResolvedValue(free)
  const remove = vi.spyOn(authApi, 'deleteAccount')
    .mockRejectedValueOnce(new ApiError(409, { error: { code: 'BILLING_CHECKOUT_IN_PROGRESS', message: 'server text', retryable: true }, requestId: 'r' }))
    .mockRejectedValueOnce(new ApiError(409, { error: { code: 'BILLING_SUBSCRIPTION_EXISTS', message: 'server text', retryable: false }, requestId: 'r' }))
  openDeletion(true, false, true, '/account#reauthProof=proof')
  const dialog = within(screen.getByRole('dialog', { name: '회원 탈퇴' }))
  await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
  fireEvent.change(dialog.getByLabelText('확인을 위해 탈퇴를 입력해 주세요'), { target: { value: '탈퇴' } })
  fireEvent.click(dialog.getByRole('button', { name: '회원 탈퇴' }))
  expect(await dialog.findByText('처리 중인 결제가 있어 탈퇴하지 못했어요. 결제가 끝난 뒤 다시 시도해 주세요')).toBeTruthy()
  expect(dialog.queryByText('server text')).toBeNull()
  fireEvent.click(dialog.getByRole('button', { name: '회원 탈퇴' }))
  expect(await dialog.findByText('구독을 먼저 해지해 주세요. 이용 기간이 끝난 뒤에 탈퇴할 수 있어요')).toBeTruthy()
  expect(remove).toHaveBeenCalledTimes(2)
  expect(remove.mock.calls[1][0]).toBe('proof')
  // 거절 안내가 먼저 그려지고 구독은 그 뒤의 효과에서 다시 읽는다
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(3))
})
