// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { z } from 'zod'
import bootstrapBody from '../../../../contracts/examples/auth-bootstrap-authenticated.json'
import samplePlans from '../../../../contracts/examples/billing-plans.json'
import sampleCapabilities from '../../../../contracts/examples/capabilities.json'
import limitError from '../../../../contracts/examples/error-usage-limit-exceeded.json'
import { ApiError, createApiClient, usageLimitEvent } from '../../../shared/api/client.ts'
import type { UsageLimit } from '../../../shared/api/client.ts'
import { SessionContext } from '../../../entities/session/sessionContext.ts'
import { authCapabilitiesSchema } from '../../../entities/session/model.ts'
import { billingApi } from '../../../entities/billing/api.ts'
import { billingPlansSchema } from '../../../entities/billing/model.ts'
import { UsageLimitNotice } from './UsageLimitNotice.tsx'

const plans = billingPlansSchema.parse(samplePlans)

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

function mount(billing = true) {
  const capabilities = authCapabilitiesSchema.parse({ ...sampleCapabilities, featureFlags: { billing } })
  render(<SessionContext value={{ user: null, setUser: vi.fn(), refresh: vi.fn(), capabilities, loading: false, error: undefined }}>
    <MemoryRouter><UsageLimitNotice /></MemoryRouter>
  </SessionContext>)
}
const exceed = (usage: UsageLimit, body?: unknown) => act(() => { window.dispatchEvent(new CustomEvent(usageLimitEvent, { detail: { usage, body } })) })
const description = () => document.getElementById(screen.getByRole('dialog').getAttribute('aria-describedby') ?? '')?.textContent

test('한도 초과 응답을 받으면 어떤 한도인지와 다시 채워지는 날, 위 플랜을 두 문단으로 안내한다', async () => {
  vi.spyOn(billingApi, 'plans').mockResolvedValue(plans)
  mount()
  const body = { ...limitError, error: { ...limitError.error, metric: 'materialAi', limit: 5, used: 5, resetsAt: '2026-12-31T15:00:00Z', planKey: 'free' } }
  const client = createApiClient(vi.fn(async (input: RequestInfo | URL) => String(input) === '/v1/auth/bootstrap'
    ? new Response(JSON.stringify(bootstrapBody)) : new Response(JSON.stringify(body), { status: 403 })))
  const failure = await client.request('/jobs', z.object({}), { method: 'POST' }).catch((error: unknown) => error)
  expect((failure as ApiError).usageLimit).toEqual({ metric: 'materialAi', limit: 5, used: 5, resetsAt: '2026-12-31T15:00:00Z', planKey: 'free' })

  expect(await screen.findByRole('heading', { name: '이번 달 자료 요약과 조사를 모두 썼어요' })).toBeTruthy()
  expect(description()).toBe('무료 플랜의 월 5회를 다 썼어요. 2027년 1월 1일에 다시 채워져요')
  expect(screen.getByText('일반 플랜으로 바꾸면 월 50회까지 쓸 수 있어요. 자료 추가와 노트 작성은 지금도 할 수 있어요')).toBeTruthy()
  const link = screen.getByRole('link', { name: '플랜 보기' })
  expect(link.getAttribute('href')).toBe('/account/subscription')
  // 열릴 때 첫 버튼으로 포커스를 옮기도록 표시한다
  expect(link.hasAttribute('data-autofocus')).toBe(true)
  fireEvent.click(screen.getAllByRole('button', { name: '닫기' }).at(-1)!)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('다시 채워지는 시각이 날짜가 아니면 그 문장만 빼고 안내한다', async () => {
  vi.spyOn(billingApi, 'plans').mockResolvedValue(plans)
  mount()
  const body = { ...limitError, error: { ...limitError.error, metric: 'materialAi', limit: 5, used: 5, resetsAt: '다음 달', planKey: 'free' } }
  const client = createApiClient(vi.fn(async (input: RequestInfo | URL) => String(input) === '/v1/auth/bootstrap'
    ? new Response(JSON.stringify(bootstrapBody)) : new Response(JSON.stringify(body), { status: 403 })))
  const failure = await client.request('/jobs', z.object({}), { method: 'POST' }).catch((error: unknown) => error)
  expect((failure as ApiError).usageLimit?.resetsAt).toBeNull()
  expect(await screen.findByRole('heading', { name: '이번 달 자료 요약과 조사를 모두 썼어요' })).toBeTruthy()
  expect(description()).toBe('무료 플랜의 월 5회를 다 썼어요')
})

test('유료 플랜은 바로 더 쓸 수 있는 횟수를, 가장 높은 플랜은 한도라는 것과 파일 크기를 알린다', async () => {
  vi.spyOn(billingApi, 'plans').mockResolvedValue(plans)
  mount()
  exceed({ metric: 'presentationGeneration', limit: 10, used: 10, resetsAt: '2026-12-31T15:00:00Z', planKey: 'basic' })
  expect(await screen.findByText('프로 플랜으로 바꾸면 바로 20회를 더 쓸 수 있어요. 이미 만든 PPT의 수정과 내보내기는 지금도 할 수 있어요')).toBeTruthy()
  // 창은 그린 뒤의 효과에서 열려 그 전에는 버튼이 접근성 트리에 없다
  expect(await screen.findByRole('link', { name: '플랜 변경' })).toBeTruthy()

  exceed({ metric: 'uploadBytes', limit: 2147483648, used: 2140000000, resetsAt: null, planKey: 'pro' }, { fileName: 'a.pdf', sizeBytes: 12582912 })
  expect(await screen.findByRole('heading', { name: '자료를 더 올릴 수 없어요' })).toBeTruthy()
  expect(description()).toBe('프로 플랜의 업로드 용량 2GB 중 2GB를 쓰고 있어요. 이 파일(12MB)을 올리면 한도를 넘어요')
  expect(screen.getByText('프로 플랜의 한도예요. 올린 자료를 지우면 다시 올릴 수 있어요. 이미 올린 자료는 그대로 볼 수 있어요')).toBeTruthy()
  expect(screen.queryByRole('link')).toBeNull()
  expect(screen.getAllByRole('button').map((button) => button.textContent).filter(Boolean)).toEqual(['닫기'])
})

test('요금제를 읽지 못해도 프로젝트 수를 안내하고 모르는 한도 이름은 일반 안내를 쓴다', async () => {
  vi.spyOn(billingApi, 'plans').mockRejectedValue(new Error('끊김'))
  mount()
  exceed({ metric: 'ownedProjects', limit: 1, used: 1, resetsAt: null, planKey: 'free' })
  expect(await screen.findByRole('heading', { name: '프로젝트를 더 만들 수 없어요' })).toBeTruthy()
  expect(description()).toBe('무료 플랜에서 직접 만들 수 있는 프로젝트는 1개까지예요. 지금 1개를 소유하고 있어요')
  expect(screen.getByText('프로젝트를 삭제하거나 소유권을 넘기면 다시 만들 수 있어요. 초대받은 프로젝트 참여에는 제한이 없어요')).toBeTruthy()
  expect(screen.getByRole('link', { name: '플랜 보기' })).toBeTruthy()

  fireEvent.click(screen.getAllByRole('button', { name: '닫기' }).at(-1)!)
  exceed({ metric: 'futureMetric', limit: 1, used: 1, resetsAt: null, planKey: 'free' })
  expect(await screen.findByRole('heading', { name: '지금 플랜의 한도에 닿았어요' })).toBeTruthy()
  expect(description()).toBe('플랜을 바꾸면 더 쓸 수 있어요')
})

test('결제 설정이 꺼져 있으면 한도 안내를 띄우지 않는다', async () => {
  const read = vi.spyOn(billingApi, 'plans').mockResolvedValue(plans)
  mount(false)
  exceed({ metric: 'ownedProjects', limit: 1, used: 1, resetsAt: null, planKey: 'free' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(read).not.toHaveBeenCalled()
})
