// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { materialsApi } from '../../../entities/material/api.ts'
import { elementSaveResultSchema } from '../../../entities/presentation/schema.ts'
import { exampleSnapshot } from '../../../mocks/example.ts'
import { createMockServer } from '../../../mocks/server.ts'
import { ApiError, createApiClient, TransportError } from '../../../shared/api/client.ts'
import { revisionApi } from '../revision.ts'
import { createEditorSession } from '../session.ts'
import type { EditorSession } from '../session.ts'
import { SlideEditor } from './SlideEditor.tsx'

// 둘째 슬라이드의 본문 글상자. 작업 등록과 조회, 적용은 이 파일의 대역이 받고 문서 저장은 모킹 서버가 한다
const projectId = exampleSnapshot.projectId
const slideId = '0193a000-0000-7000-8000-0000000000a2'
const bodyId = '0193a000-0000-7000-8000-00000000e005'
const userA = exampleSnapshot.members[0].userId
const sessions: EditorSession[] = []

type Outcome = { failed: string } | { after: string }

function setup(outcomes: Outcome[], applyStatus = 200) {
  const server = createMockServer(exampleSnapshot)
  const fetchA = server.fetchAs(userA)
  const textOf = () => {
    const element = server.getDocument().slides.flatMap((slide) => slide.elements).find((item) => item.id === bodyId)
    return element?.type === 'text' ? element.content.text : ''
  }
  const before = textOf()
  const requests: unknown[] = []
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'req_test' } })
  const job = (id: string, status: string, extra: object = {}) => ({
    id, projectId, type: 'slide_revision', status, progress: 0, targetType: 'slide', targetId: slideId,
    createdAt: '2026-11-24T00:00:00Z', updatedAt: '2026-11-24T00:00:00Z', ...extra,
  })
  const stub: typeof fetch = async (input, init = {}) => {
    const path = new URL(String(input), 'http://mock.local').pathname
    if (path === `/v1/slides/${slideId}/ai-revision-jobs`) {
      requests.push(JSON.parse(String(init.body)))
      return reply(202, job(`job-${requests.length}`, 'queued'))
    }
    const read = path.match(/^\/v1\/jobs\/job-(\d+)$/)
    if (read) {
      const outcome = outcomes[Number(read[1]) - 1]
      return reply(200, 'failed' in outcome
        ? job(`job-${read[1]}`, 'failed', { error: { code: 'JOB_REVISION_PROVIDER_UNAVAILABLE', message: outcome.failed } })
        : job(`job-${read[1]}`, 'succeeded', { resultRef: { type: 'slide_revision', slideId, generation: 1,
          targets: [{ elementId: bodyId, baseVersion: 1, before, after: outcome.after }] } }))
    }
    const apply = path.match(/^\/v1\/ai-proposals\/(job-\d+)\/apply$/)
    if (apply) {
      if (applyStatus !== 200) {
        return reply(applyStatus, { error: { code: 'VERSION_CONFLICT', message: '이후 수정이 있어요.', retryable: false }, requestId: 'req_test' })
      }
      const outcome = outcomes[Number(apply[1].slice(4)) - 1] as { after: string }
      const saved = await createApiClient(fetchA).request(`/slides/${slideId}/elements/${bodyId}`, elementSaveResultSchema, {
        method: 'PATCH', idempotencyKey: crypto.randomUUID(),
        body: { generation: 1, baseVersion: 1, editGroupId: crypto.randomUUID(), clientMutationId: crypto.randomUUID(),
          finalizeGroup: true, patch: { content: { text: outcome.after } } },
      })
      return reply(200, { proposalId: apply[1], changes: [saved] })
    }
    return fetchA(input, init)
  }
  vi.stubGlobal('fetch', stub)
  const session = createEditorSession({ client: createApiClient(fetchA), fetchImpl: fetchA, projectId, saveDelayMs: 10 })
  sessions.push(session)
  session.start()
  const router = createMemoryRouter([{
    path: '/projects/:projectId/slides/:slideId?',
    element: <SlideEditor projectId={projectId} projectName="팀 과제" session={session} slideId={slideId} aiRevision />,
  }], { initialEntries: [`/projects/${projectId}/slides/${slideId}`] })
  render(<RouterProvider router={router} />)
  return { textOf, before, requests }
}

async function ask(prompt: string) {
  fireEvent.click(await screen.findByRole('button', { name: 'AI로 수정' }))
  fireEvent.change(screen.getByRole('textbox', { name: '어떻게 바꿀까요?' }), { target: { value: prompt } })
  fireEvent.click(screen.getByRole('button', { name: '제안 받기' }))
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})

afterEach(() => {
  for (const session of sessions.splice(0)) session.stop()
  cleanup()
  vi.restoreAllMocks()
})

test('제안을 만들지 못하면 요청을 남긴 채 다시 요청하고, 확인한 제안을 적용하면 슬라이드에 바로 반영한다', async () => {
  const { textOf, before, requests } = setup([{ failed: '수정 제안 서비스를 사용할 수 없어요.' }, { after: '짧게 줄인 본문' }])
  const create = vi.spyOn(revisionApi, 'create')
  await ask('설명을 짧게 줄여줘')

  expect(await screen.findByText('수정 제안을 만들지 못했어요')).toBeTruthy()
  expect(screen.getByText('수정 제안 서비스를 사용할 수 없어요.')).toBeTruthy()
  expect(textOf()).toBe(before)
  fireEvent.click(screen.getByRole('button', { name: '다시 요청' }))

  expect(await screen.findByText('수정 제안을 확인하세요')).toBeTruthy()
  expect(requests).toEqual([{ generation: 1, prompt: '설명을 짧게 줄여줘' }, { generation: 1, prompt: '설명을 짧게 줄여줘' }])
  expect(create.mock.calls[0][2]).not.toBe(create.mock.calls[1][2])
  expect(screen.getByText(`현재: ${before}`)).toBeTruthy()
  expect(screen.getByText('제안: 짧게 줄인 본문')).toBeTruthy()
  expect(textOf()).toBe(before)

  fireEvent.click(screen.getByRole('button', { name: '적용' }))
  await waitFor(() => expect(screen.queryByText('수정 제안을 확인하세요')).toBeNull())
  expect(textOf()).toBe('짧게 줄인 본문')
  expect(await screen.findByRole('button', { name: /^텍스트 짧게 줄인 본문/ })).toBeTruthy()
})

test('응답을 못 받은 요청은 같은 키로 재시도하고 문장을 바꾸면 새 키를 쓴다', async () => {
  setup([{ after: '새 본문' }])
  const create = vi.spyOn(revisionApi, 'create')
    .mockRejectedValueOnce(new TransportError('network')).mockRejectedValueOnce(new TransportError('timeout'))
  await ask('첫 문장을 줄여 줘')
  await screen.findByText(/서버에 연결할 수 없습니다/)
  fireEvent.click(screen.getByRole('button', { name: '제안 받기' }))
  await screen.findByText(/응답이 늦어지고 있습니다/)
  expect(create.mock.calls[1]).toEqual(create.mock.calls[0])
  fireEvent.change(screen.getByRole('textbox', { name: '어떻게 바꿀까요?' }), { target: { value: '제목만 바꿔 줘' } })
  fireEvent.click(screen.getByRole('button', { name: '제안 받기' }))
  await screen.findByText('수정 제안을 확인하세요')
  expect(create.mock.calls[2][2]).not.toBe(create.mock.calls[1][2])
})

test('요청 제한은 기다릴 시간을, 같은 슬라이드의 수정이 진행 중이면 끝난 뒤 다시 하라고 알린다', async () => {
  setup([{ after: '새 본문' }])
  const fail = (status: number, code: string, retryAfter?: number) =>
    new ApiError(status, { error: { code, message: '서버 문구', retryable: true }, requestId: 'req_test' }, retryAfter)
  vi.spyOn(revisionApi, 'create')
    .mockRejectedValueOnce(fail(429, 'RATE_LIMITED', 30))
    .mockRejectedValueOnce(fail(429, 'RATE_LIMITED', 600))
    .mockRejectedValueOnce(fail(429, 'RATE_LIMITED', 3599))
    .mockRejectedValueOnce(fail(409, 'REQUEST_IN_PROGRESS', 5))
  await ask('첫 문장을 줄여 줘')
  await screen.findByText('요청이 많습니다. 잠시 뒤 다시 시도해 주세요')
  for (const text of ['요청이 많습니다. 약 10분 뒤 다시 시도해 주세요', '요청이 많습니다. 약 1시간 뒤 다시 시도해 주세요',
    '이 슬라이드에서 AI 수정이 진행 중이에요. 끝난 뒤 다시 시도해 주세요.']) {
    fireEvent.click(screen.getByRole('button', { name: '제안 받기' }))
    await screen.findByText(text)
  }
  expect(screen.queryByText('서버 문구')).toBeNull()
})

test('잠시 조회가 끊겨도 같은 작업을 다시 읽고 권한을 잃으면 대기를 끝낸다', async () => {
  setup([{ after: '새 본문' }])
  const read = vi.spyOn(materialsApi, 'job').mockRejectedValueOnce(new TransportError('network'))
    .mockRejectedValueOnce(new ApiError(500, { error: { code: 'INTERNAL_ERROR', message: '작업 조회 오류', retryable: false }, requestId: 'qa' }))
    .mockRejectedValueOnce(new ApiError(403, { error: { code: 'ACCESS_DENIED', message: '권한이 없어요.', retryable: false }, requestId: 'qa' }))
  await ask('첫 문장을 줄여 줘')
  await screen.findByText(/서버에 연결할 수 없습니다/)
  await screen.findByText('작업 조회 오류', {}, { timeout: 3500 })
  await screen.findByText('이 프로젝트에 더 이상 접근할 수 없습니다', {}, { timeout: 3500 })
  expect(screen.getByText('수정 작업을 확인할 수 없어요')).toBeTruthy()
  expect(screen.queryByText('수정 제안을 만들고 있어요')).toBeNull()
  expect(read.mock.calls.map(([id]) => id)).toEqual(['job-1', 'job-1', 'job-1'])
  expect(screen.queryByRole('button', { name: '다시 요청' })).toBeNull()
})

test('제안 뒤에 슬라이드가 바뀌어 적용하지 못하면 알리고 요청 문장을 남긴 채 다시 요청하게 한다', async () => {
  const { textOf, before } = setup([{ after: '새 본문' }], 409)
  await ask('더 힘 있게')
  fireEvent.click(await screen.findByRole('button', { name: '적용' }))

  expect(await screen.findByText('제안을 만든 뒤 슬라이드가 바뀌었어요. 다시 요청해 주세요.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '적용' })).toBeNull()
  expect(textOf()).toBe(before)
  fireEvent.click(screen.getByRole('button', { name: '다시 요청' }))
  expect((screen.getByRole('textbox', { name: '어떻게 바꿀까요?' }) as HTMLTextAreaElement).value).toBe('더 힘 있게')
})
