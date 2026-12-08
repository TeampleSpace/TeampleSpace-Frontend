// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { materialsApi } from '../../../entities/material/api.ts'
import { researchApi } from '../../../entities/material/research.ts'
import type { Job, Material } from '../../../entities/material/model.ts'
import { SessionContext } from '../../../entities/session/sessionContext.ts'
import type { User } from '../../../entities/session/model.ts'
import { ResearchChat } from './ResearchChat.tsx'

const date = '2026-12-08T00:00:00Z'
const me = { id: 'me', name: '나' }
const job = (id: string, topic: string, requester = me, extra: Partial<Job> = {}): Job => ({
  id, projectId: 'project', type: 'material_research', status: 'succeeded', progress: 100, createdAt: date, updatedAt: date,
  research: { topic, operation: 'new', requester, threadId: 'root' },
  resultRef: { type: 'material_research', topic, markdown: `## ${topic} 정리\n- 핵심 내용 [1]`, sources: [{ title: '참고 문서', url: 'https://example.com/a' }] },
  ...extra,
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

function mount(threadId: string | null) {
  const props = { onThread: vi.fn(), onAdded: vi.fn(), onOpenMaterial: vi.fn(), onDirtyChange: vi.fn(), onError: vi.fn() }
  const session = { user: { id: me.id } as User, setUser: vi.fn(), refresh: vi.fn(), capabilities: null, loading: false, error: undefined }
  render(<SessionContext value={session}><ResearchChat projectId="project" threadId={threadId} {...props} /></SessionContext>)
  return props
}

test('새 대화를 시작하면 첫 조사로 대화를 연다', async () => {
  vi.spyOn(researchApi, 'threads').mockResolvedValue({ items: [job('old', '지난 주제', { id: 'other', name: '민지' })], nextCursor: null })
  const start = vi.spyOn(researchApi, 'start').mockResolvedValue({ ...job('root', '스택'), status: 'queued' })
  const props = mount(null)
  expect(await screen.findByRole('button', { name: /지난 주제.*민지 님/ })).toBeTruthy()
  fireEvent.change(screen.getByLabelText('조사할 주제'), { target: { value: ' 스택 ' } })
  expect(props.onDirtyChange).toHaveBeenLastCalledWith(true)
  fireEvent.keyDown(screen.getByLabelText('조사할 주제'), { key: 'Enter' })
  await vi.waitFor(() => expect(props.onThread).toHaveBeenCalledWith('root', true))
  expect(start).toHaveBeenCalledWith('project', '스택', expect.any(String), undefined)
})

test('내 대화는 결과를 자료로 추가하고 마지막 답변에 이어 묻는다', async () => {
  const root = job('root', '스택')
  vi.spyOn(materialsApi, 'job').mockResolvedValue(root)
  vi.spyOn(researchApi, 'thread').mockResolvedValue({ items: [job('second', '스택 응용')], nextCursor: null })
  const apply = vi.spyOn(researchApi, 'apply').mockResolvedValue({ material: { id: 'memo' } as Material })
  const start = vi.spyOn(researchApi, 'start').mockResolvedValue({ ...job('third', '괄호 검사'), status: 'queued' })
  const props = mount('root')
  const offers = await screen.findAllByText('이 내용을 자료로 추가할까요?')
  expect(offers).toHaveLength(2)
  fireEvent.click(screen.getAllByRole('button', { name: '자료로 추가' })[1])
  await vi.waitFor(() => expect(props.onAdded).toHaveBeenCalledWith({ id: 'memo' }))
  expect(apply).toHaveBeenCalledWith('project', 'second', { title: '스택 응용' })
  fireEvent.click(await screen.findByRole('button', { name: '자료 열기' }))
  expect(props.onOpenMaterial).toHaveBeenCalledWith('memo')

  fireEvent.change(screen.getByLabelText('이어서 물어보기'), { target: { value: '괄호 검사 예시' } })
  fireEvent.click(screen.getByRole('button', { name: '이어 묻기' }))
  await vi.waitFor(() => expect(start).toHaveBeenCalledWith('project', '괄호 검사 예시', expect.any(String), { followUpJobId: 'second' }))
  expect(props.onThread).not.toHaveBeenCalled()
})

test('다른 팀원의 대화는 읽기만 한다', async () => {
  const other = { id: 'other', name: '민지' }
  vi.spyOn(materialsApi, 'job').mockResolvedValue(job('root', '큐', other))
  vi.spyOn(researchApi, 'thread').mockResolvedValue({ items: [job('next', '원형 큐', other, { status: 'running', resultRef: null })], nextCursor: null })
  mount('root')
  expect(await screen.findByText('민지 님의 대화예요. 읽기만 할 수 있어요.')).toBeTruthy()
  expect(screen.getByText('큐 정리')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '자료로 추가' })).toBeNull()
  expect(screen.queryByRole('button', { name: '조사 취소' })).toBeNull()
  expect(screen.queryByRole('textbox')).toBeNull()
})

test('지난 대화가 많으면 다음 쪽을 이어서 보여 준다', async () => {
  const other = { id: 'other', name: '민지' }
  const threads = vi.spyOn(researchApi, 'threads')
    .mockResolvedValueOnce({ items: [job('a', '첫 주제', other)], nextCursor: 'next' })
    .mockResolvedValueOnce({ items: [job('a', '첫 주제', other), job('b', '오래된 주제', other)], nextCursor: null })
  const props = mount(null)
  fireEvent.click(await screen.findByRole('button', { name: '지난 대화 더 보기' }))
  fireEvent.click(await screen.findByRole('button', { name: /오래된 주제/ }))
  expect(props.onThread).toHaveBeenCalledWith('b')
  expect(threads).toHaveBeenLastCalledWith('project', 'next')
  expect(screen.getAllByRole('button', { name: /첫 주제/ })).toHaveLength(1)
  expect(screen.queryByRole('button', { name: '지난 대화 더 보기' })).toBeNull()
})
