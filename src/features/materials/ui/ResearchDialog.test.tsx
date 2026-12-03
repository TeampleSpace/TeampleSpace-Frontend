// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { TransportError } from '../../../shared/api/client.ts'
import { materialsApi } from '../../../entities/material/api.ts'
import { parseResearchResult, researchApi } from '../../../entities/material/research.ts'
import type { ResearchResult } from '../../../entities/material/research.ts'
import type { Job, Material } from '../../../entities/material/model.ts'
import type { Project } from '../../../entities/project/model.ts'
import { ResearchHistory } from './ResearchHistory.tsx'
import { ResearchDialog } from './ResearchDialog.tsx'

const date = '2026-11-26T00:00:00Z'
const project = { id: 'project', name: '팀 발표' } as Project
const queued: Job = { id: 'job', projectId: 'project', type: 'material_research', targetType: 'project', targetId: 'project',
  status: 'queued', progress: 0, createdAt: date, updatedAt: date }
const result: ResearchResult = { type: 'material_research', topic: '대학생 AI 활용', markdown: '## 현황\n- 과제 조사에 많이 쓴다 [1]',
  sources: [{ title: '이용 조사 [2026]', url: 'https://example.com/survey' }] }

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

function mount() {
  const props = { onClose: vi.fn(), onDone: vi.fn(), onDirtyChange: vi.fn(), onError: vi.fn() }
  render(<ResearchDialog project={project} {...props} />)
  return props
}

test('긴 원문을 수정하거나 정리한 조사 결과는 유니코드 문자 수로 확인한다', () => {
  const body = '🍀'.repeat(100000)
  const topic = '🍀'.repeat(200)
  const long = { ...result, topic, markdown: body, sources: [{ title: topic, url: 'https://example.com' }] }
  const job = { ...queued, status: 'succeeded' as const, resultRef: long }
  for (const operation of ['organize', 'revise'] as const) {
    const saved = { ...job, research: { topic, operation } }
    expect(parseResearchResult(saved).success).toBe(true)
    expect(parseResearchResult({ ...saved, resultRef: { ...long, markdown: body + '가' } }).success).toBe(false)
  }
  expect(parseResearchResult({ ...job, research: { topic, operation: 'append' } }).success).toBe(false)
  expect(parseResearchResult({ ...job, resultRef: { ...long, markdown: '🍀'.repeat(8000) } }).success).toBe(true)
})

test('응답을 못 받은 조사 요청은 같은 키로 다시 보내고 결과를 출처와 함께 메모로 추가한다', async () => {
  const start = vi.spyOn(researchApi, 'start').mockRejectedValueOnce(new TransportError('network')).mockResolvedValueOnce(queued)
  vi.spyOn(materialsApi, 'job').mockResolvedValue({ ...queued, status: 'succeeded', resultRef: result })
  const created = { id: 'memo' } as Material
  const apply = vi.spyOn(researchApi, 'apply').mockResolvedValue({ material: created })
  const props = mount()

  fireEvent.change(screen.getByLabelText('조사할 주제'), { target: { value: '  대학생 AI 활용 ' } })
  fireEvent.click(screen.getByRole('button', { name: '조사 시작' }))
  await screen.findByText(/서버에 연결할 수 없습니다/)
  fireEvent.click(screen.getByRole('button', { name: '조사 시작' }))
  await screen.findByRole('status')
  expect(start).toHaveBeenCalledTimes(2)
  expect(start.mock.calls[1]).toEqual(start.mock.calls[0])
  expect(start.mock.calls[0].slice(0, 2)).toEqual(['project', '대학생 AI 활용'])

  await screen.findByText('과제 조사에 많이 쓴다 [1]', {}, { timeout: 3000 })
  expect(screen.getByRole('link', { name: '이용 조사 [2026]' }).getAttribute('href')).toBe('https://example.com/survey')
  expect((screen.getByLabelText('자료 이름') as HTMLInputElement).value).toBe('대학생 AI 활용')
  fireEvent.click(screen.getByRole('button', { name: '자료로 추가' }))
  await vi.waitFor(() => expect(props.onDone).toHaveBeenCalledWith(created))
  expect(apply).toHaveBeenCalledWith('project', 'job', { title: '대학생 AI 활용' })
})

test('조사가 실패해도 주제를 남기고 다시 조사하며 결과가 나오면 창을 닫아도 된다', async () => {
  vi.spyOn(researchApi, 'start').mockResolvedValue(queued)
  vi.spyOn(materialsApi, 'job').mockResolvedValueOnce({ ...queued, status: 'failed',
    error: { code: 'JOB_RESEARCH_INVALID_RESULT', message: '조사 결과에서 확인된 출처를 찾지 못했어요.' } })
    .mockResolvedValue({ ...queued, status: 'succeeded', resultRef: result })
  const props = mount()
  fireEvent.change(screen.getByLabelText('조사할 주제'), { target: { value: '대학생 AI 활용' } })
  fireEvent.click(screen.getByRole('button', { name: '조사 시작' }))
  await screen.findByText('조사 결과에서 확인된 출처를 찾지 못했어요.', {}, { timeout: 3000 })
  fireEvent.click(screen.getByRole('button', { name: '다시 조사' }))
  await screen.findByText('과제 조사에 많이 쓴다 [1]', {}, { timeout: 3000 })

  fireEvent.click(screen.getByRole('button', { name: '닫기' }))
  expect(props.onClose).toHaveBeenCalledOnce()
})

test('주제를 바꾸면 새 키로 보내고 취소 전에 끝난 조사는 결과를 보여 준다', async () => {
  const start = vi.spyOn(researchApi, 'start').mockRejectedValueOnce(new TransportError('network')).mockResolvedValueOnce(queued)
  vi.spyOn(materialsApi, 'job').mockResolvedValue({ ...queued, status: 'running' })
  vi.spyOn(materialsApi, 'cancelJob').mockResolvedValue({ ...queued, status: 'succeeded', resultRef: result })
  mount()
  const field = screen.getByLabelText('조사할 주제')
  fireEvent.change(field, { target: { value: '처음 주제' } })
  fireEvent.click(screen.getByRole('button', { name: '조사 시작' }))
  await screen.findByText(/서버에 연결할 수 없습니다/)
  fireEvent.change(field, { target: { value: '바꾼 주제' } })
  fireEvent.click(screen.getByRole('button', { name: '조사 시작' }))
  fireEvent.click(await screen.findByRole('button', { name: '조사 취소' }))
  await screen.findByText('과제 조사에 많이 쓴다 [1]')
  expect(start.mock.calls[1][1]).toBe('바꾼 주제')
  expect(start.mock.calls[1][2]).not.toBe(start.mock.calls[0][2])
})

test('진행 중인 창을 닫아도 조사 취소를 보내지 않는다', async () => {
  vi.spyOn(researchApi, 'start').mockResolvedValue(queued)
  const cancel = vi.spyOn(materialsApi, 'cancelJob')
  const props = mount()
  fireEvent.change(screen.getByLabelText('조사할 주제'), { target: { value: '연결 리스트' } })
  fireEvent.click(screen.getByRole('button', { name: '조사 시작' }))
  fireEvent.click(await screen.findByRole('button', { name: '창 닫기' }))
  expect(props.onClose).toHaveBeenCalledOnce()
  expect(cancel).not.toHaveBeenCalled()
  expect(props.onDirtyChange).toHaveBeenLastCalledWith(false)
})

test('현황에서 다른 팀원이 시작한 자료 수정 결과를 다시 열고 자동 반영된 자료를 연다', async () => {
  const done: Job = { ...queued, status: 'succeeded', resultRef: result,
    research: { topic: result.topic, materialId: 'link', appliedMaterialId: 'link', materialKind: 'link', materialTitle: '기존 글', operation: 'revise' } }
  vi.spyOn(researchApi, 'list').mockResolvedValue({ items: [done], nextCursor: null })
  const open = vi.fn()
  const view = render(<ResearchHistory projectId={project.id} onOpen={open} onClose={vi.fn()} onError={vi.fn()} />)
  fireEvent.click(await screen.findByRole('button', { name: /대학생 AI 활용/ }))
  expect(open).toHaveBeenCalledWith(done)
  view.unmount()
  const read = vi.spyOn(materialsApi, 'get').mockResolvedValue({ id: 'link' } as Material)
  const apply = vi.spyOn(researchApi, 'apply')
  render(<ResearchDialog project={project} initialJob={done} onDone={vi.fn()} onClose={vi.fn()} onDirtyChange={vi.fn()} onError={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: '반영한 자료 열기' }))
  await vi.waitFor(() => expect(read).toHaveBeenCalledWith('link'))
  expect(apply).not.toHaveBeenCalled()
})

test('선택 자료와 정리 방식을 조사 요청에 함께 보낸다', async () => {
  const start = vi.spyOn(researchApi, 'start').mockResolvedValue(queued)
  vi.spyOn(materialsApi, 'get').mockResolvedValue({ id: 'm1', kind: 'link', status: 'ready', currentRevision: { id: 'rev' }, version: 4 } as Material)
  render(<ResearchDialog project={project} material={{ id: 'm1', title: '스택' } as Material} initialOperation="append"
    onDone={vi.fn()} onClose={vi.fn()} onDirtyChange={vi.fn()} onError={vi.fn()} />)
  fireEvent.change(screen.getByLabelText('조사 결과 사용 방법'), { target: { value: 'organize' } })
  fireEvent.change(screen.getByLabelText('조사할 주제'), { target: { value: '연산 순서' } })
  fireEvent.click(screen.getByRole('button', { name: '조사 시작' }))
  await vi.waitFor(() => expect(start).toHaveBeenCalledWith(project.id, '연산 순서', expect.any(String), { materialId: 'm1', operation: 'organize', expectedVersion: 4 }))
})

test('조사 중 원본이 바뀌면 결과와 재조사 동작을 남긴다', () => {
  const conflict: Job = { ...queued, status: 'succeeded', resultRef: result,
    research: { topic: result.topic, operation: 'revise', materialId: 'link', applicationConflict: true } }
  render(<ResearchDialog project={project} initialJob={conflict} onClose={vi.fn()} onDone={vi.fn()} onDirtyChange={vi.fn()} onError={vi.fn()} />)
  expect(screen.getByText(/결과를 자동 반영하지 못했어요/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: '반영한 자료 열기' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '새로 조사' }))
  expect(screen.getByRole('textbox', { name: '조사할 주제' })).toBeTruthy()
})
