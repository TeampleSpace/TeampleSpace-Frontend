// @vitest-environment jsdom
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ApiError, TransportError } from '../../../shared/api/client.ts'
import { SessionContext } from '../../../entities/session/sessionContext.ts'
import { authCapabilitiesSchema } from '../../../entities/session/model.ts'
import sampleCapabilities from '../../../../contracts/examples/capabilities.json'
import sampleResult from '../../../../contracts/examples/material-verification-result.json'
import { materialsApi } from '../../../entities/material/api.ts'
import { MaterialVerification } from './MaterialVerification.tsx'
import type { Job, Material, MaterialSource, VerificationResult } from '../../../entities/material/model.ts'

const date = '2026-11-20T00:00:00Z'
const author = { userId: 'user', name: '팀원' }
const revision = { id: 'revision', sourceVersion: 1, pageCount: null, createdAt: date, createdBy: author, summary: null, analysis: null, excerpt: null }
const material: Material = { id: 'material', projectId: 'project', kind: 'memo', createdFrom: 'research', title: '조사', status: 'ready',
  version: 3, createdBy: author, createdAt: date, updatedAt: date, pageCount: null, description: null,
  source: { url: null, fileName: null, mimeType: null, sizeBytes: null }, currentRevision: revision, job: null, canDelete: true,
  verification: { status: 'unverified', verifiedBy: null, verifiedAt: null } }
const verified = { status: 'verified' as const, verifiedBy: { userId: 'kim', name: '김민지' }, verifiedAt: new Date().toISOString() }
const job: Job = { id: 'job', projectId: 'project', type: 'material_verification', targetType: 'material', targetId: 'material',
  status: 'queued', progress: 0, createdAt: date, updatedAt: date }
const result: VerificationResult = { type: 'material_verification', revisionId: 'revision', claims: [
  { text: '첫 문장은 맞다', sourceUrl: 'https://a.example/first', verdict: 'supported' },
  { text: '둘째 문장은 출처에 없다', sourceUrl: 'https://b.example/second', verdict: 'unsupported' },
  { text: '셋째 문장은 열지 못했다', sourceUrl: 'https://c.example/third', verdict: 'unreachable' },
  { text: '넷째 문장도 맞다', sourceUrl: 'javascript:alert(1)', verdict: 'supported' },
] }
const source = (markdown: string) => ({ markdown } as MaterialSource)

// 기본은 아직 대조한 적 없는 자료다
beforeEach(() => { vi.spyOn(materialsApi, 'latestVerification').mockResolvedValue(undefined) })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

function mount(initial: Material, enabled = true) {
  const capabilities = authCapabilitiesSchema.parse({ ...sampleCapabilities, featureFlags: { materialVerification: enabled } })
  const reportError = vi.fn()
  let replace: (next: Material) => void = () => {}
  function Harness() {
    const [current, setCurrent] = useState(initial)
    replace = setCurrent
    return <MaterialVerification material={current} onChanged={setCurrent} onError={reportError} />
  }
  render(<SessionContext value={{ user: null, setUser: vi.fn(), refresh: vi.fn(), capabilities, loading: false, error: undefined }}>
    <Harness />
  </SessionContext>)
  return { reportError, replace: (next: Material) => replace(next) }
}

test('확인 완료와 확인 취소를 바로 반영하고 확인한 사람과 시각을 보여 준다', async () => {
  vi.spyOn(materialsApi, 'source').mockResolvedValue(source('[출처](https://a.example)'))
  const verify = vi.spyOn(materialsApi, 'verify')
    .mockResolvedValueOnce({ material: { ...material, version: 4, verification: verified } })
    .mockResolvedValueOnce({ material: { ...material, version: 5 } })
  mount(material)
  expect(screen.getByText('AI가 추가한 자료예요. 출처와 맞는지 읽어 보고 확인 완료로 표시해 주세요')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '확인 완료' }))
  expect(await screen.findByText(/^김민지 님이 오늘 \d\d:\d\d에 확인했어요/)).toBeTruthy()
  expect(verify).toHaveBeenCalledWith('material', 3, true)
  fireEvent.click(screen.getByRole('button', { name: '확인 취소' }))
  expect(await screen.findByRole('button', { name: '확인 완료' })).toBeTruthy()
  expect(verify).toHaveBeenLastCalledWith('material', 4, false)
  // 직접 취소한 것은 본문이 바뀐 것이 아니다
  expect(screen.queryByText('본문이 바뀌어 확인 전으로 돌아갔어요')).toBeNull()
})

test('확인 표시가 실패하면 오류를 보여 주고 상태를 바꾸지 않는다', async () => {
  vi.spyOn(materialsApi, 'source').mockResolvedValue(source('https://a.example'))
  vi.spyOn(materialsApi, 'verify').mockRejectedValue(new ApiError(409, {
    error: { code: 'VERSION_CONFLICT', message: '다른 팀원이 먼저 바꿨어요.', retryable: false }, requestId: 'request',
  }))
  const { reportError } = mount(material)
  fireEvent.click(screen.getByRole('button', { name: '확인 완료' }))
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(reportError).toHaveBeenCalled()
  expect(screen.getByRole('button', { name: '확인 완료' })).toBeTruthy()
})

test('출처 대조가 꺼진 환경에서는 버튼과 결과 자리를 그리지 않고 확인 표시는 쓴다', () => {
  const read = vi.spyOn(materialsApi, 'source')
  mount(material, false)
  expect(screen.getByRole('button', { name: '확인 완료' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: '출처 대조' })).toBeNull()
  expect(screen.queryByText(/아직 출처 대조를 하지 않았어요/)).toBeNull()
  expect(read).not.toHaveBeenCalled()
})

test('조사로 만든 메모가 아니면 아무것도 그리지 않는다', () => {
  mount({ ...material, createdFrom: 'direct', verification: null })
  expect(screen.queryByRole('heading', { name: '내용 확인' })).toBeNull()
})

test('본문에 출처가 없으면 요청 전에 안내하고 작업을 만들지 않는다', async () => {
  vi.spyOn(materialsApi, 'source').mockResolvedValue(source('출처 없는 본문'))
  const request = vi.spyOn(materialsApi, 'verifySources')
  mount(material)
  const note = await screen.findByText('본문에 출처가 없어 대조할 수 없어요')
  const button = screen.getByRole('button', { name: '출처 대조' }) as HTMLButtonElement
  expect(button.disabled).toBe(true)
  expect(button.getAttribute('aria-describedby')).toBe(note.id)
  fireEvent.click(button)
  expect(request).not.toHaveBeenCalled()
})

test('서버가 출처 없음으로 거절해도 같은 안내를 보여 준다', async () => {
  vi.spyOn(materialsApi, 'source').mockRejectedValue(new Error('읽기 실패'))
  vi.spyOn(materialsApi, 'verifySources').mockRejectedValue(new ApiError(400, {
    error: { code: 'VALIDATION_FAILED', message: '출처가 없어요.', retryable: false }, requestId: 'request',
  }))
  mount(material)
  fireEvent.click(screen.getByRole('button', { name: '출처 대조' }))
  expect(await screen.findByText('본문에 출처가 없어 대조할 수 없어요')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
})

test('출처 대조를 마치면 문제 문장을 먼저 보여 주고 확인된 문장은 접어 둔다', async () => {
  vi.spyOn(materialsApi, 'source').mockResolvedValue(source('[출처](https://a.example)'))
  const request = vi.spyOn(materialsApi, 'verifySources').mockResolvedValue(job)
  vi.spyOn(materialsApi, 'job').mockResolvedValueOnce({ ...job, status: 'running' }).mockResolvedValue({ ...job, status: 'succeeded', resultRef: result })
  mount(material)
  expect(screen.getByText(/아직 출처 대조를 하지 않았어요/)).toBeTruthy()
  await waitFor(() => expect((screen.getByRole('button', { name: '출처 대조' }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name: '출처 대조' }))
  expect((await screen.findByRole('status')).textContent).toBe('출처와 내용을 대조하고 있어요')
  expect(request).toHaveBeenCalledWith('material', 'revision', expect.any(String))
  expect(await screen.findByText('문장 4개 가운데 확인됨 2개, 확인 안 됨 1개, 출처를 열 수 없음 1개', {}, { timeout: 4000 })).toBeTruthy()
  expect(screen.getByText('AI 판정은 참고용이에요. 확인 완료는 직접 표시해 주세요')).toBeTruthy()
  const items = screen.getAllByRole('listitem')
  expect(items.map((item) => item.querySelector('p')?.textContent)).toEqual(['둘째 문장은 출처에 없다', '셋째 문장은 열지 못했다'])
  expect(within(items[0]).getByText('확인 안 됨')).toBeTruthy()
  const open = within(items[1]).getByRole('link', { name: /원본 열기/ })
  expect(open.getAttribute('href')).toBe('https://c.example/third')
  expect(open.getAttribute('target')).toBe('_blank')
  // AI 판정은 확인 표시를 바꾸지 않는다
  expect(screen.getByRole('button', { name: '확인 완료' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '확인된 문장 2개 보기' }))
  expect(screen.getByText('첫 문장은 맞다')).toBeTruthy()
  expect(screen.getByRole('link', { name: /a\.example/ }).getAttribute('href')).toBe('https://a.example/first')
  // 웹 주소가 아니면 링크로 열지 않는다
  expect(screen.getByText(/javascript:alert/).closest('a')).toBeNull()
}, 10000)

test('대조 작업이 실패하면 실패 표시와 다시 대조를 보여 주고 확인 상태를 그대로 둔다', async () => {
  vi.spyOn(materialsApi, 'source').mockResolvedValue(source('https://a.example'))
  const request = vi.spyOn(materialsApi, 'verifySources').mockResolvedValue(job)
  vi.spyOn(materialsApi, 'job').mockResolvedValue({ ...job, status: 'failed', error: { code: 'JOB_FAILED', message: '실패' } })
  mount({ ...material, verification: verified })
  fireEvent.click(screen.getByRole('button', { name: '출처 대조' }))
  expect((await screen.findByRole('alert')).textContent).toBe('출처 대조를 마치지 못했어요. 확인 상태는 그대로예요')
  expect(screen.getByRole('button', { name: '확인 취소' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '다시 대조' }))
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2))
  expect(document.activeElement?.textContent).toBe('출처 대조')
})

test('대조 취소 뒤 진행 표시를 내리고 포커스를 출처 대조 버튼으로 옮긴다', async () => {
  vi.spyOn(materialsApi, 'source').mockResolvedValue(source('https://a.example'))
  vi.spyOn(materialsApi, 'verifySources').mockResolvedValue(job)
  vi.spyOn(materialsApi, 'job').mockResolvedValue({ ...job, status: 'running' })
  const cancel = vi.spyOn(materialsApi, 'cancelJob').mockResolvedValue({ ...job, status: 'canceled' })
  mount(material)
  fireEvent.click(screen.getByRole('button', { name: '출처 대조' }))
  fireEvent.click(await screen.findByRole('button', { name: '대조 취소' }))
  await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
  expect(cancel).toHaveBeenCalledWith('job')
  expect(document.activeElement?.textContent).toBe('출처 대조')
  expect(screen.getByText(/아직 출처 대조를 하지 않았어요/)).toBeTruthy()
})

test('취소를 요청하면 작업이 멈출 때까지 취소 중으로 보이고 취소를 다시 보내지 않는다', async () => {
  let requested: string | null = null
  vi.spyOn(materialsApi, 'source').mockResolvedValue(source('https://a.example'))
  vi.spyOn(materialsApi, 'verifySources').mockResolvedValue(job)
  vi.spyOn(materialsApi, 'job').mockImplementation(async () => ({ ...job, status: 'running', cancelRequestedAt: requested }))
  const cancel = vi.spyOn(materialsApi, 'cancelJob').mockImplementation(async () => {
    requested = date
    return { ...job, status: 'running', cancelRequestedAt: date }
  })
  mount(material)
  fireEvent.click(screen.getByRole('button', { name: '출처 대조' }))
  fireEvent.click(await screen.findByRole('button', { name: '대조 취소' }))
  expect(await screen.findByText('출처 대조를 취소하고 있어요')).toBeTruthy()
  const again = screen.getByRole('button', { name: '대조 취소' }) as HTMLButtonElement
  expect(again.disabled).toBe(true)
  fireEvent.click(again)
  expect(cancel).toHaveBeenCalledTimes(1)
})

test('판단하지 못한 문장과 대조하지 않은 문장 수를 따로 알린다', async () => {
  vi.spyOn(materialsApi, 'source').mockResolvedValue(source('https://a.example'))
  const resultRef = { ...sampleResult, revisionId: 'revision' }
  vi.mocked(materialsApi.latestVerification).mockResolvedValue({ ...job, status: 'succeeded', resultRef })
  mount(material)
  expect(await screen.findByText('문장 24개 가운데 확인됨 1개, 확인 안 됨 1개, 출처를 열 수 없음 1개, 판단하지 못함 1개, 대조하지 않음 20개')).toBeTruthy()
  expect(screen.getByText('앞의 문장 4개만 대조했어요. 나머지 20개는 직접 확인해 주세요')).toBeTruthy()
  const item = screen.getByText('응답자 절반이 출처를 다시 확인한다.').closest('li')!
  expect(within(item).getByText('판단하지 못함')).toBeTruthy()
  expect(within(item).getByText(/출처가 길어 문장과 관련된 부분만 확인했고/)).toBeTruthy()
})

test('대조한 문장이 모두 맞아도 대조하지 않은 문장이 있으면 그렇게 알린다', async () => {
  vi.spyOn(materialsApi, 'source').mockResolvedValue(source('https://a.example'))
  const resultRef = { ...result, totalClaims: 22, claims: result.claims.filter((claim) => claim.verdict === 'supported') }
  vi.mocked(materialsApi.latestVerification).mockResolvedValue({ ...job, status: 'succeeded', resultRef })
  mount(material)
  expect(await screen.findByText('대조한 문장은 모두 출처에서 확인했어요')).toBeTruthy()
  expect(screen.getByText('문장 22개 가운데 확인됨 2개, 확인 안 됨 0개, 출처를 열 수 없음 0개, 대조하지 않음 20개')).toBeTruthy()
})

test('마지막 대조를 취소했어도 다시 열면 그 앞에 마친 결과를 보여 준다', async () => {
  vi.spyOn(materialsApi, 'source').mockResolvedValue(source('https://a.example'))
  const canceled = { ...job, id: 'canceled', status: 'canceled' as const, createdAt: '2026-11-21T00:00:00Z' }
  const done = { ...job, status: 'succeeded' as const, resultRef: result }
  const latest = vi.mocked(materialsApi.latestVerification)
  latest.mockImplementation(async (_project, _id, _signal, status) => status === 'succeeded' ? done : canceled)
  mount(material)
  expect(await screen.findByText('문장 4개 가운데 확인됨 2개, 확인 안 됨 1개, 출처를 열 수 없음 1개')).toBeTruthy()
  expect(latest).toHaveBeenCalledWith('project', 'material', expect.anything(), 'succeeded')
  expect(screen.queryByText(/아직 출처 대조를 하지 않았어요/)).toBeNull()
})

test('앞서 마친 결과를 읽지 못해도 진행 중인 최신 작업은 보여 주고 취소할 수 있다', async () => {
  vi.spyOn(materialsApi, 'source').mockResolvedValue(source('https://a.example'))
  const running = { ...job, id: 'running', status: 'running' as const }
  vi.spyOn(materialsApi, 'job').mockResolvedValue(running)
  vi.mocked(materialsApi.latestVerification).mockImplementation(async (_project, _id, _signal, status) => {
    if (status === 'succeeded') throw new TransportError('network')
    return running
  })
  mount(material)
  expect((await screen.findByRole('status')).textContent).toBe('출처와 내용을 대조하고 있어요')
  expect(screen.getByRole('button', { name: '대조 취소' })).toBeTruthy()
})

test('보는 동안 본문이 바뀌면 확인 전으로 돌아간 것을 알리고 이전 결과를 오래됨으로 보여 준다', async () => {
  vi.spyOn(materialsApi, 'source').mockResolvedValue(source('https://a.example'))
  const done = { ...job, status: 'succeeded' as const, resultRef: { ...result, claims: result.claims.filter((claim) => claim.verdict === 'supported') } }
  vi.mocked(materialsApi.latestVerification).mockResolvedValue(done)
  const { replace } = mount({ ...material, verification: verified })
  expect(await screen.findByText('모든 문장을 출처에서 확인했어요')).toBeTruthy()
  expect(screen.queryByText('오래됨')).toBeNull()
  replace({ ...material, version: 4, currentRevision: { ...revision, id: 'next' } })
  expect(await screen.findByText('본문이 바뀌어 확인 전으로 돌아갔어요')).toBeTruthy()
  expect(screen.getByText('오래됨')).toBeTruthy()
  expect(screen.getByText('대조한 뒤 본문이 바뀌었어요. 아래 결과는 이전 본문 기준이에요')).toBeTruthy()
  expect(screen.getByRole('button', { name: '다시 대조' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '확인 완료' })).toBeTruthy()
})

test('자료를 다시 읽을 때 다른 팀원이 만든 더 새 대조 작업만 받아 결과와 진행을 바꾼다', async () => {
  vi.spyOn(materialsApi, 'source').mockResolvedValue(source('https://a.example'))
  const latest = vi.mocked(materialsApi.latestVerification)
  const old = { ...job, status: 'succeeded' as const, resultRef: { ...result, claims: result.claims.slice(0, 1) } }
  const newer = { ...job, id: 'newer', status: 'succeeded' as const, createdAt: '2026-11-21T00:00:00Z', resultRef: result }
  latest.mockResolvedValue(old)
  const { replace } = mount(material)
  expect(await screen.findByText('모든 문장을 출처에서 확인했어요')).toBeTruthy()
  expect(latest).toHaveBeenCalledWith('project', 'material', expect.anything(), undefined)

  latest.mockResolvedValue(newer)
  replace({ ...material })
  expect(await screen.findByText('문장 4개 가운데 확인됨 2개, 확인 안 됨 1개, 출처를 열 수 없음 1개')).toBeTruthy()
  // 늦게 온 이전 작업으로 되돌리지 않는다
  latest.mockResolvedValue(old)
  replace({ ...material })
  await waitFor(() => expect(latest).toHaveBeenCalledTimes(3))
  expect(screen.getByText('문장 4개 가운데 확인됨 2개, 확인 안 됨 1개, 출처를 열 수 없음 1개')).toBeTruthy()

  // 다른 팀원이 다시 대조하면 진행을 보여 주고 끝날 때까지 이전 결과를 남긴다
  const running = { ...job, id: 'running', status: 'running' as const, createdAt: '2026-11-22T00:00:00Z' }
  const poll = vi.spyOn(materialsApi, 'job').mockResolvedValue(running)
  latest.mockResolvedValue(running)
  replace({ ...material })
  expect((await screen.findByRole('status')).textContent).toBe('출처와 내용을 대조하고 있어요')
  await waitFor(() => expect(poll).toHaveBeenCalledWith('running', expect.anything()))
  expect(screen.getByText('문장 4개 가운데 확인됨 2개, 확인 안 됨 1개, 출처를 열 수 없음 1개')).toBeTruthy()
})

test('취소 응답으로 끝난 작업을 늦게 온 진행 중 조회 응답이 덮지 않는다', async () => {
  vi.spyOn(materialsApi, 'source').mockResolvedValue(source('https://a.example'))
  vi.spyOn(materialsApi, 'verifySources').mockResolvedValue(job)
  let release = () => {}
  const late = new Promise<void>((resolve) => { release = resolve })
  // 첫 조회는 바로 진행 중으로 답하고 다음 조회는 취소 응답 직후에 도착한다
  const poll = vi.spyOn(materialsApi, 'job').mockResolvedValueOnce({ ...job, status: 'running' })
    .mockImplementation(() => late.then(() => ({ ...job, status: 'running' as const })))
  vi.spyOn(materialsApi, 'cancelJob').mockImplementation(async () => {
    queueMicrotask(release)
    return { ...job, status: 'succeeded', resultRef: result }
  })
  vi.useFakeTimers({ shouldAdvanceTime: true })
  mount(material)
  fireEvent.click(screen.getByRole('button', { name: '출처 대조' }))
  const cancel = await screen.findByRole('button', { name: '대조 취소' })
  await vi.advanceTimersByTimeAsync(2000)
  expect(poll).toHaveBeenCalledTimes(2)
  fireEvent.click(cancel)
  expect(await screen.findByText('문장 4개 가운데 확인됨 2개, 확인 안 됨 1개, 출처를 열 수 없음 1개')).toBeTruthy()
  await vi.advanceTimersByTimeAsync(4000)
  expect(screen.queryByRole('button', { name: '대조 취소' })).toBeNull()
  expect(poll).toHaveBeenCalledTimes(2)
  vi.useRealTimers()
})

test('취소하기 전에 대조가 끝났으면 취소 응답의 결과를 보여 준다', async () => {
  vi.spyOn(materialsApi, 'source').mockResolvedValue(source('https://a.example'))
  vi.spyOn(materialsApi, 'verifySources').mockResolvedValue(job)
  vi.spyOn(materialsApi, 'job').mockResolvedValue({ ...job, status: 'running' })
  const cancel = vi.spyOn(materialsApi, 'cancelJob').mockResolvedValue({ ...job, status: 'succeeded', resultRef: result })
  mount(material)
  fireEvent.click(screen.getByRole('button', { name: '출처 대조' }))
  fireEvent.click(await screen.findByRole('button', { name: '대조 취소' }))
  expect(await screen.findByText('문장 4개 가운데 확인됨 2개, 확인 안 됨 1개, 출처를 열 수 없음 1개')).toBeTruthy()
  expect(cancel).toHaveBeenCalledWith('job')
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
})
