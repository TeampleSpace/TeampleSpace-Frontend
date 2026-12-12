// @vitest-environment jsdom
import { StrictMode } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { RequireSession, SessionProvider } from './Session.tsx'
import Onboarding from './Onboarding.tsx'
import { api, authApi } from '../../../entities/session/api.ts'
import { authCapabilitiesSchema } from '../../../entities/session/model.ts'
import type { User } from '../../../entities/session/model.ts'
import { ApiError } from '../../../shared/api/client.ts'
import capabilitiesBody from '../../../../contracts/examples/capabilities.json'

const pending: User = { id: 'member', name: '', email: 'member@example.test', canEmailReauth: true,
  consentVersions: {}, ownedProjectCount: 0, onboardingStatus: 'pending', version: 1, identities: [] }
const documents = [
  { type: 'terms', version: '2026-11', url: 'https://example.test/terms' },
  { type: 'privacy', version: '2026-11', url: 'https://example.test/privacy' },
]
const capabilities = (legalDocuments: typeof documents) => authCapabilitiesSchema.parse({ ...capabilitiesBody, legalDocuments })

afterEach(() => { cleanup(); vi.restoreAllMocks() })

function mount() {
  vi.spyOn(api, 'bootstrap').mockResolvedValue({ status: 'authenticated' } as Awaited<ReturnType<typeof api.bootstrap>>)
  const me = vi.spyOn(authApi, 'me').mockResolvedValue(pending)
  const router = createMemoryRouter([{ element: <SessionProvider />, children: [
    { element: <RequireSession onboarding />, children: [{ path: '/onboarding', element: <Onboarding /> }] },
  ] }], { initialEntries: ['/onboarding'] })
  render(<StrictMode><RouterProvider router={router} /></StrictMode>)
  return me
}

const name = () => screen.findByRole('textbox', { name: '이름' }) as Promise<HTMLInputElement>

test('약관 준비 안내의 다시 확인은 화면을 내리지 않고 입력한 이름을 남긴다', async () => {
  const config = vi.spyOn(authApi, 'capabilities').mockResolvedValue(capabilities([]))
  mount()
  fireEvent.change(await name(), { target: { value: '김팀플' } })
  config.mockResolvedValue(capabilities(documents))
  fireEvent.click(screen.getByRole('button', { name: '다시 확인' }))
  const terms = await screen.findByRole('checkbox', { name: '이용약관 동의 (필수)' })
  await waitFor(() => expect(document.activeElement).toBe(terms))
  expect((await name()).value).toBe('김팀플')
  expect(screen.queryByText('로그인 상태를 확인하고 있어요')).toBeNull()
})

test('약관을 다시 읽어 동의 칸이 그려진 바로 그때 누른 동의는 포커스가 옮겨져도 풀리지 않는다', async () => {
  const config = vi.spyOn(authApi, 'capabilities').mockResolvedValue(capabilities([]))
  mount()
  await name()
  config.mockResolvedValue(capabilities(documents))
  // 칸이 화면에 붙는 즉시, 첫 동의 칸으로 포커스를 옮기는 효과가 돌기 전에 누른다
  const clicked = new Promise<HTMLInputElement>((resolve) => {
    const watch = new MutationObserver(() => {
      const terms = screen.queryByRole<HTMLInputElement>('checkbox', { name: '이용약관 동의 (필수)' })
      if (!terms) return
      watch.disconnect()
      fireEvent.click(terms)
      resolve(terms)
    })
    watch.observe(document.body, { childList: true, subtree: true })
  })
  fireEvent.click(screen.getByRole('button', { name: '다시 확인' }))
  const terms = await clicked
  await waitFor(() => expect(document.activeElement).toBe(terms))
  expect(terms.checked).toBe(true)
})

test('오류 뒤 최신 정보 확인은 이름과 같은 버전 문서의 동의를 남기고 오류 안내를 지운다', async () => {
  vi.spyOn(authApi, 'capabilities').mockResolvedValue(capabilities(documents))
  const me = mount()
  fireEvent.change(await name(), { target: { value: '김팀플' } })
  for (const label of ['이용약관 동의 (필수)', '개인정보 수집 및 이용 동의 (필수)']) fireEvent.click(screen.getByRole('checkbox', { name: label }))
  vi.spyOn(authApi, 'update').mockRejectedValue(new ApiError(409, { error: { code: 'VERSION_CONFLICT', message: '다른 곳에서 바뀌었어요', retryable: false }, requestId: 'request' }))
  fireEvent.click(screen.getByRole('button', { name: '동의 후 시작하기' }))
  const retry = await screen.findByRole('button', { name: '최신 정보 확인' })
  me.mockResolvedValue({ ...pending, version: 2 })
  fireEvent.click(retry)
  await waitFor(() => expect(screen.queryByRole('button', { name: '최신 정보 확인' })).toBeNull())
  expect((await name()).value).toBe('김팀플')
  const terms = screen.getByRole('checkbox', { name: '이용약관 동의 (필수)' }) as HTMLInputElement
  expect(terms.checked).toBe(true)
  expect(document.activeElement).toBe(terms)
  expect((screen.getByRole('button', { name: '동의 후 시작하기' }) as HTMLButtonElement).disabled).toBe(false)
})

test('다시 확인이 실패하면 화면을 내리지 않고 온보딩 안에서 알린다', async () => {
  const config = vi.spyOn(authApi, 'capabilities').mockResolvedValue(capabilities([]))
  mount()
  fireEvent.change(await name(), { target: { value: '김팀플' } })
  config.mockRejectedValue(new ApiError(503, { error: { code: 'SERVICE_UNAVAILABLE', message: '잠시 뒤 다시 시도해 주세요', retryable: true }, requestId: 'request' }))
  fireEvent.click(screen.getByRole('button', { name: '다시 확인' }))
  expect(await screen.findByRole('button', { name: '최신 정보 확인' })).toBeTruthy()
  expect((await name()).value).toBe('김팀플')
})

test('다시 확인 사이에 다른 계정으로 바뀌었으면 이전 계정의 이름과 동의를 남기지 않는다', async () => {
  vi.spyOn(authApi, 'capabilities').mockResolvedValue(capabilities(documents))
  const me = mount()
  fireEvent.change(await name(), { target: { value: '김팀플' } })
  fireEvent.click(screen.getByRole('checkbox', { name: '이용약관 동의 (필수)' }))
  vi.spyOn(authApi, 'update').mockRejectedValue(new ApiError(409, { error: { code: 'VERSION_CONFLICT', message: '다른 곳에서 바뀌었어요', retryable: false }, requestId: 'request' }))
  fireEvent.click(screen.getByRole('checkbox', { name: '개인정보 수집 및 이용 동의 (필수)' }))
  fireEvent.click(screen.getByRole('button', { name: '동의 후 시작하기' }))
  const retry = await screen.findByRole('button', { name: '최신 정보 확인' })
  me.mockResolvedValue({ ...pending, id: 'other', email: 'other@example.test' })
  fireEvent.click(retry)
  await waitFor(() => expect((screen.getByRole('textbox', { name: '이름' }) as HTMLInputElement).value).toBe(''))
  // 누른 버튼과 폼이 새로 그려져도 이름 칸에서 다시 시작한다
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '이름' }))
  expect((screen.getByRole('checkbox', { name: '이용약관 동의 (필수)' }) as HTMLInputElement).checked).toBe(false)
  expect(screen.queryByRole('button', { name: '최신 정보 확인' })).toBeNull()
})

test('다시 확인이 실패하면 계정을 확인할 때까지 이전 입력을 보내지 않는다', async () => {
  const config = vi.spyOn(authApi, 'capabilities').mockResolvedValue(capabilities(documents))
  const me = mount()
  fireEvent.change(await name(), { target: { value: '김팀플' } })
  for (const label of ['이용약관 동의 (필수)', '개인정보 수집 및 이용 동의 (필수)']) fireEvent.click(screen.getByRole('checkbox', { name: label }))
  const update = vi.spyOn(authApi, 'update').mockRejectedValue(new ApiError(409, { error: { code: 'VERSION_CONFLICT', message: '다른 곳에서 바뀌었어요', retryable: false }, requestId: 'request' }))
  fireEvent.click(screen.getByRole('button', { name: '동의 후 시작하기' }))
  const retry = await screen.findByRole('button', { name: '최신 정보 확인' })
  config.mockRejectedValueOnce(new ApiError(503, { error: { code: 'SERVICE_UNAVAILABLE', message: '잠시 뒤 다시 시도해 주세요', retryable: true }, requestId: 'request' }))
  fireEvent.click(retry)
  const start = screen.getByRole('button', { name: '동의 후 시작하기' }) as HTMLButtonElement
  await waitFor(() => expect(start.disabled).toBe(true))
  fireEvent.submit(start.closest('form')!)
  expect(update).toHaveBeenCalledTimes(1)
  me.mockResolvedValue({ ...pending, id: 'other', email: 'other@example.test' })
  fireEvent.click(screen.getByRole('button', { name: '최신 정보 확인' }))
  await waitFor(() => expect((screen.getByRole('textbox', { name: '이름' }) as HTMLInputElement).value).toBe(''))
})
