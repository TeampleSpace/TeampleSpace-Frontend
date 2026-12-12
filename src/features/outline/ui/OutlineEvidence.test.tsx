// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { ApiError, TransportError } from '../../../shared/api/client.ts'
import { materialsApi } from '../../../entities/material/api.ts'
import type { MaterialSummary } from '../../../entities/material/model.ts'
import { outlineApi } from '../api.ts'
import OutlineEvidence from './OutlineEvidence.tsx'
import type { Outline } from '../model.ts'

vi.mock('../../../entities/material/api.ts', () => ({ materialsApi: { get: vi.fn(), list: vi.fn() } }))
vi.mock('../api.ts', () => ({ outlineApi: { saveSources: vi.fn() } }))

const source = { materialId: 'material-1', revisionId: 'saved-revision', sourceVersion: 1, sourceDeleted: false }
const outline: Outline = { projectId: 'project-1', version: 3, items: [
  { id: 'item-1', title: '구성', position: 0, summary: '', sourceRefs: [source] },
] }
const material = (id: string, title: string, status: MaterialSummary['status']): MaterialSummary => ({ id, title, status, kind: 'memo', projectId: outline.projectId,
  version: 2, pageCount: null, createdBy: { name: '팀원', userId: 'user-1' }, createdAt: '2026-11-20T00:00:00Z', updatedAt: '2026-11-20T00:00:00Z' })

function SourceViewer({ revisionId, onClose }: { revisionId?: string; onClose: () => void }) {
  return <button type="button" onClick={onClose}>{revisionId} 닫기</button>
}

function mount(latest?: Outline) {
  const onSaved = vi.fn()
  const onAccessError = vi.fn()
  const onDirtyChange = vi.fn()
  function Harness() {
    const [saved, setSaved] = useState(outline)
    if (!saved.items.length) return <p>빈 발표 흐름</p>
    return <OutlineEvidence sourceViewer={SourceViewer} projectId={saved.projectId} item={saved.items[0]} outline={saved} openRequest={0} disabled={false}
      onSaved={(next) => { setSaved(next); onSaved(next) }} onCompared={setSaved} onReloadOutline={() => Promise.resolve(latest ?? saved)} onAccessError={onAccessError} onDirtyChange={onDirtyChange} />
  }
  render(<Harness />)
  return onSaved
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(materialsApi.get).mockResolvedValue({ ...material(source.materialId, '기존 근거', 'ready'), description: null,
    source: { fileName: null, mimeType: null, sizeBytes: null, url: null }, currentRevision: null, canDelete: true, job: null })
  vi.mocked(materialsApi.list).mockResolvedValue({ items: [material(source.materialId, '기존 근거', 'ready'), material('material-2', '새 근거', 'ready'), material('material-3', '처리 중 근거', 'processing')],
    nextCursor: null, counts: { all: 3, file: 0, link: 0, memo: 3 } })
})
afterEach(cleanup)

// 근거가 정해진 항목 하나로 자료 선택 창을 연다
function pick(sourceRefs: Outline['items'][number]['sourceRefs']) {
  const target: Outline = { ...outline, items: [{ ...outline.items[0], sourceRefs }] }
  const view = render(<OutlineEvidence sourceViewer={SourceViewer} projectId={target.projectId} item={target.items[0]} outline={target} openRequest={0} disabled={false}
    onSaved={vi.fn()} onCompared={vi.fn()} onReloadOutline={() => Promise.resolve(target)} onAccessError={vi.fn()} onDirtyChange={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: '자료에서 찾기' }))
  return view
}

test('연결된 자료가 없으면 고르기 전까지 연결 버튼을 끄고 있던 자료를 모두 풀 때만 연결 해제로 보인다', async () => {
  const view = pick([])
  const next = await screen.findByRole('checkbox', { name: /새 근거/ })
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '자료 연결' }).disabled).toBe(true)
  fireEvent.click(next)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '1개 연결' }).disabled).toBe(false)
  view.unmount()

  mount()
  fireEvent.click(screen.getByRole('button', { name: '자료에서 찾기' }))
  fireEvent.click(await screen.findByRole('checkbox', { name: /기존 근거/ }))
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '연결 해제' }).disabled).toBe(false)
})

test('삭제된 자료만 연결돼 있어도 연결 해제로 지울 수 있다', async () => {
  vi.mocked(outlineApi.saveSources).mockResolvedValue({ ...outline, version: 4, items: [{ ...outline.items[0], sourceRefs: [] }] })
  pick([{ ...source, sourceDeleted: true }])
  await screen.findByRole('checkbox', { name: /새 근거/ })
  fireEvent.click(screen.getByRole('button', { name: '연결 해제' }))
  await waitFor(() => expect(outlineApi.saveSources).toHaveBeenCalledWith('item-1', { expectedVersion: 3, sourceIds: [] }, expect.any(String)))
})

test('처음 연결하다 응답을 잃으면 선택을 모두 풀어도 같은 요청으로 결과를 다시 확인한다', async () => {
  vi.mocked(outlineApi.saveSources).mockRejectedValueOnce(new TransportError('network')).mockResolvedValueOnce({ ...outline, version: 4 })
  pick([])
  const next = await screen.findByRole('checkbox', { name: /새 근거/ })
  fireEvent.click(next)
  fireEvent.click(screen.getByRole('button', { name: '1개 연결' }))
  await screen.findByText(/서버에 연결할 수 없어요/)
  fireEvent.click(next)
  const retry = screen.getByRole<HTMLButtonElement>('button', { name: '자료 연결' })
  expect(retry.disabled).toBe(false)
  fireEvent.click(retry)
  await screen.findByText('이전 저장 결과를 확인했어요. 새 선택을 저장하려면 다시 연결해 주세요.')
  const requests = vi.mocked(outlineApi.saveSources).mock.calls
  expect(requests[1]).toEqual(requests[0])
})

test('저장하지 않은 선택을 확인 창에서 버리고 닫으면 자료에서 찾기 버튼으로 돌아온다', async () => {
  mount()
  const find = screen.getByRole('button', { name: '자료에서 찾기' })
  fireEvent.click(find)
  fireEvent.click(await screen.findByRole('checkbox', { name: /새 근거/ }))
  fireEvent.click(screen.getByRole('button', { name: '취소' }))
  const discard = screen.getByRole('dialog', { name: '저장하지 않은 선택이 있어요' })
  const close = within(discard).getAllByRole('button', { name: '닫기' }).at(-1)!
  close.focus()
  fireEvent.click(close)
  await waitFor(() => expect(document.activeElement).toBe(find))
})

test('연결한 개정을 원문 보기에 전달하고 닫으면 같은 근거 위치로 돌아온다', async () => {
  mount()
  const view = await screen.findByRole('button', { name: '원문 보기' })
  fireEvent.click(view)
  fireEvent.click(await screen.findByRole('button', { name: 'saved-revision 닫기' }))
  expect(screen.getByRole('button', { name: '원문 보기' })).toBe(view)
})

test('준비 완료 자료만 선택 가능하며 항목 전용 API에 정확한 자료와 버전을 저장한다', async () => {
  const onSaved = mount()
  const updated = { ...outline, version: 4 }
  vi.mocked(outlineApi.saveSources).mockRejectedValueOnce(new TransportError('network')).mockResolvedValueOnce(updated)
  fireEvent.click(screen.getByRole('button', { name: '자료에서 찾기' }))
  const extra = await screen.findByRole('checkbox', { name: /새 근거/ })
  expect(screen.queryByRole('checkbox', { name: /처리 중 근거/ })).toBeNull()
  expect((screen.getByRole('checkbox', { name: /기존 근거/ }) as HTMLInputElement).checked).toBe(true)
  fireEvent.click(extra)
  const save = screen.getByRole('button', { name: '2개 연결' })
  fireEvent.click(save)
  await screen.findByText(/서버에 연결할 수 없어요/)
  fireEvent.click(save)
  const requests = vi.mocked(outlineApi.saveSources).mock.calls
  expect(requests).toHaveLength(2)
  expect(requests[0]).toEqual(requests[1])
  expect(requests[0].slice(0, 2)).toEqual(['item-1', { expectedVersion: 3, sourceIds: ['material-1', 'material-2'] }])
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(updated))
})

test('응답을 잃은 뒤 처음 선택으로 돌아와도 이전 저장과 새 선택을 차례대로 보낸다', async () => {
  const onSaved = mount()
  const additionalSource = { materialId: 'material-2', revisionId: 'second-revision', sourceVersion: 1, sourceDeleted: false }
  const first = { ...outline, version: 4, items: [{ ...outline.items[0], sourceRefs: [source, additionalSource] }] }
  const second = { ...outline, version: 5 }
  vi.mocked(outlineApi.saveSources).mockRejectedValueOnce(new TransportError('network')).mockResolvedValueOnce(first).mockResolvedValueOnce(second)
  fireEvent.click(screen.getByRole('button', { name: '자료에서 찾기' }))
  const extra = await screen.findByRole('checkbox', { name: /새 근거/ })
  fireEvent.click(extra)
  fireEvent.click(screen.getByRole('button', { name: '2개 연결' }))
  await screen.findByText(/서버에 연결할 수 없어요/)
  fireEvent.click(extra)
  fireEvent.click(screen.getByRole('button', { name: '1개 연결' }))
  await screen.findByText('이전 저장 결과를 확인했어요. 새 선택을 저장하려면 다시 연결해 주세요.')
  const requests = vi.mocked(outlineApi.saveSources).mock.calls
  expect((screen.getByRole('checkbox', { name: /새 근거/ }) as HTMLInputElement).checked).toBe(false)
  expect(requests[1]).toEqual(requests[0])
  fireEvent.click(screen.getByRole('button', { name: '1개 연결' }))
  await waitFor(() => expect(onSaved).toHaveBeenLastCalledWith(second))
  expect(requests[2].slice(0, 2)).toEqual(['item-1', { expectedVersion: 4, sourceIds: ['material-1'] }])
  expect(requests[2][2]).not.toBe(requests[0][2])
})

test('같은 자료를 다시 연결하면 최신 개정이 근거로 저장된다', async () => {
  const onSaved = mount()
  const latest = { ...source, revisionId: 'latest-revision', sourceVersion: 2 }
  const saved = { ...outline, version: 4, items: [{ ...outline.items[0], sourceRefs: [latest] }] }
  vi.mocked(outlineApi.saveSources).mockResolvedValue(saved)
  fireEvent.click(screen.getByRole('button', { name: '자료에서 찾기' }))
  expect((await screen.findByRole('checkbox', { name: /기존 근거/ }) as HTMLInputElement).checked).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '1개 연결' }))
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved))
  expect(vi.mocked(outlineApi.saveSources).mock.calls[0].slice(0, 2)).toEqual(['item-1', { expectedVersion: 3, sourceIds: ['material-1'] }])
  fireEvent.click(screen.getByRole('button', { name: '원문 보기' }))
  expect(await screen.findByRole('button', { name: 'latest-revision 닫기' })).toBeTruthy()
})

test('팀원이 삭제한 목차는 근거 선택을 닫을 때 발표 흐름에서도 사라진다', async () => {
  mount({ ...outline, items: [], version: 4 })
  vi.mocked(outlineApi.saveSources).mockRejectedValue(new ApiError(409, {
    error: { code: 'VERSION_CONFLICT', message: '버전 충돌', retryable: false }, requestId: 'test',
  }))
  fireEvent.click(screen.getByRole('button', { name: '자료에서 찾기' }))
  fireEvent.click(await screen.findByRole('button', { name: '1개 연결' }))
  fireEvent.click(await screen.findByRole('button', { name: '최신 근거 확인' }))
  await screen.findByText(/목차가 삭제되었어요/)
  fireEvent.click(screen.getByRole('button', { name: '취소' }))
  expect(await screen.findByText('빈 발표 흐름')).toBeTruthy()
})
