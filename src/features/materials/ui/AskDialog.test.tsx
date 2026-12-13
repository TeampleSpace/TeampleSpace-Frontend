// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { materialsApi } from '../../../entities/material/api.ts'
import { researchApi } from '../../../entities/material/research.ts'
import type { Job } from '../../../entities/material/model.ts'
import { SessionContext } from '../../../entities/session/sessionContext.ts'
import type { User } from '../../../entities/session/model.ts'
import { AskDialog } from './AskDialog.tsx'

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

const date = '2026-12-08T00:00:00Z'
const me = { id: 'me', name: '나' }
const job = (id: string, topic: string, extra: Partial<Job> = {}): Job => ({
  id, projectId: 'project', type: 'material_research', status: 'succeeded', progress: 100, createdAt: date, updatedAt: date,
  research: { topic, operation: 'new', requester: me, threadId: 'old' },
  resultRef: { type: 'material_research', topic, markdown: `## ${topic} 정리`, sources: [{ title: '참고 문서', url: 'https://example.com/a' }] },
  ...extra,
})

// 지난 대화 하나가 있는 프로젝트에서 고른 글로 창을 연다
function mount() {
  vi.spyOn(researchApi, 'threads').mockResolvedValue({ items: [job('old', '지난 주제')], nextCursor: null })
  vi.spyOn(materialsApi, 'job').mockResolvedValue(job('old', '지난 주제'))
  vi.spyOn(researchApi, 'thread').mockResolvedValue({ items: [], nextCursor: null })
  const props = { onClose: vi.fn(), onAdded: vi.fn(), onOpenMaterial: vi.fn(), onDirtyChange: vi.fn(), onError: vi.fn() }
  const session = { user: { id: me.id } as User, setUser: vi.fn(), refresh: vi.fn(), capabilities: null, loading: false, error: undefined }
  render(<SessionContext value={session}><AskDialog projectId="project" quote={{ materialId: 'memo', text: '고른 문장' }} {...props} /></SessionContext>)
  return props
}
const confirm = () => screen.queryByRole('dialog', { name: '저장하지 않은 변경이 있어요' })

test('쓰던 질문이 있으면 지난 대화나 대화 목록으로 옮기기 전에 확인하고 계속 쓰면 질문을 남긴다', async () => {
  mount()
  fireEvent.change(screen.getByLabelText('조사할 주제'), { target: { value: '쓰던 질문' } })
  fireEvent.click(await screen.findByRole('button', { name: /지난 주제/ }))
  expect(confirm()).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '계속 작성' }))
  expect(confirm()).toBeNull()
  expect((screen.getByLabelText('조사할 주제') as HTMLTextAreaElement).value).toBe('쓰던 질문')
  expect(screen.getByText('고른 문장')).toBeTruthy()
  expect(materialsApi.job).not.toHaveBeenCalled()

  // 이동을 고르면 그 대화를 연다
  fireEvent.click(screen.getByRole('button', { name: /지난 주제/ }))
  fireEvent.click(screen.getByRole('button', { name: '이동' }))
  await vi.waitFor(() => expect(materialsApi.job).toHaveBeenCalledWith('old', expect.anything()))

  // 대화에서 쓰던 질문도 목록으로 가기 전에 확인한다
  fireEvent.change(await screen.findByLabelText('이어서 묻거나 요청하기'), { target: { value: '이어 묻기' } })
  fireEvent.click(screen.getByRole('button', { name: '대화 목록' }))
  expect(confirm()).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '계속 작성' }))
  expect((screen.getByLabelText('이어서 묻거나 요청하기') as HTMLTextAreaElement).value).toBe('이어 묻기')
})

test('지우거나 보낸 인용은 다른 대화로 옮겨도 다시 붙지 않는다', async () => {
  mount()
  fireEvent.click(screen.getByRole('button', { name: '인용 지우기' }))
  fireEvent.click(await screen.findByRole('button', { name: /지난 주제/ }))
  await screen.findByLabelText('이어서 묻거나 요청하기')
  expect(screen.queryByText('고른 문장')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '대화 목록' }))
  await screen.findByRole('button', { name: /지난 주제/ })
  expect(screen.queryByText('고른 문장')).toBeNull()

  cleanup()
  mount()
  const start = vi.spyOn(researchApi, 'start').mockResolvedValue(job('next', '이어 묻기', { status: 'queued', research: { topic: '이어 묻기', operation: 'new', requester: me, threadId: 'old', followUpJobId: 'old' } }))
  fireEvent.click(await screen.findByRole('button', { name: /지난 주제/ }))
  fireEvent.change(await screen.findByLabelText('이어서 묻거나 요청하기'), { target: { value: '이어 묻기' } })
  expect(screen.getByText('고른 문장')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '보내기' }))
  await vi.waitFor(() => expect(start).toHaveBeenCalledWith('project', '이어 묻기', expect.any(String), { followUpJobId: 'old' }, { materialId: 'memo', text: '고른 문장' }))
  await vi.waitFor(() => expect(screen.queryByText('고른 문장')).toBeNull())
  fireEvent.click(screen.getByRole('button', { name: '대화 목록' }))
  await screen.findByRole('button', { name: /지난 주제/ })
  expect(screen.queryByText('고른 문장')).toBeNull()
})
