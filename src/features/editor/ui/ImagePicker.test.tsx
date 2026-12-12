// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import capabilitiesExample from '../../../../contracts/examples/capabilities.json'
import { materialsApi } from '../../../entities/material/api.ts'
import type { AuthCapabilities } from '../../../entities/session/model.ts'
import { SessionContext } from '../../../entities/session/sessionContext.ts'
import { ApiError } from '../../../shared/api/client.ts'
import { ImagePicker } from './ImagePicker.tsx'

const imageRules = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].map((mimeType) => ({ kind: 'image', mimeType, maxBytes: 10485760 }))
const item = (id: string, fileName: string | null) => ({
  fileObjectId: id, url: `/v1/projects/p1/images/${id}`, fileName, mimeType: 'image/png', sizeBytes: 1000, createdAt: '2026-12-12T09:00:00Z', materialId: null,
})

function show(onPick = vi.fn(() => Promise.resolve()), onClose = vi.fn()) {
  const capabilities = { ...capabilitiesExample, uploadTypes: imageRules } as AuthCapabilities
  render(<SessionContext value={{ user: null, setUser: vi.fn(), refresh: vi.fn(), capabilities, loading: false, error: undefined }}>
    <ImagePicker projectId="p1" replace={false} onClose={onClose} onPick={onPick} />
  </SessionContext>)
  return { onPick, onClose }
}
const pick = (file: File) => fireEvent.change(screen.getByLabelText('이미지 파일'), { target: { files: [file] } })
const file = (name: string, type: string, size = 10) => new File([new Uint8Array(size)], name, { type })

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

test('이미지가 없으면 안내하고 형식과 크기를 확인한 뒤 올린 이미지를 골라 넣는다', async () => {
  vi.spyOn(materialsApi, 'images').mockResolvedValue({ items: [], nextCursor: null })
  vi.spyOn(materialsApi, 'prepareUpload').mockResolvedValue({ uploadId: 'u1', uploadUrl: 'https://storage.test/u1', uploadMethod: 'PUT', uploadHeaders: {}, expiresAt: '2999-01-01T00:00:00Z' })
  vi.spyOn(materialsApi, 'sendFile').mockResolvedValue()
  const register = vi.spyOn(materialsApi, 'createImage').mockRejectedValueOnce(new TypeError('끊김')).mockResolvedValue({ fileObjectId: 'f9', url: '/v1/projects/p1/images/f9' })
  const { onPick } = show()
  expect(await screen.findByText('아직 프로젝트에 이미지가 없어요')).toBeTruthy()

  // 슬라이드에는 GIF를 놓을 수 없다
  pick(file('움짤.gif', 'image/gif'))
  expect(screen.getByRole('alert').textContent).toBe('PNG, JPG, WebP 이미지만 올릴 수 있어요')
  pick(file('큰 사진.png', 'image/png', 10485761))
  expect(screen.getByRole('alert').textContent).toBe('10MB보다 큰 이미지는 올릴 수 없어요')

  pick(file('발표 표지.png', 'image/png'))
  expect(await screen.findByText('이미지를 올리지 못했어요')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '다시 시도' }))
  expect(await screen.findByRole('button', { name: '발표 표지.png', pressed: true })).toBeTruthy()
  expect(register).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: '슬라이드에 넣기' }))
  await waitFor(() => expect(onPick).toHaveBeenCalledWith({ fileObjectId: 'f9', url: '/v1/projects/p1/images/f9', alt: '발표 표지' }))
})

test('목록을 이어 받고 받지 못하면 다시 불러온다', async () => {
  vi.spyOn(materialsApi, 'images')
    .mockResolvedValueOnce({ items: [item('f2', '팀 사진.jpg')], nextCursor: 'f2' })
    .mockRejectedValueOnce(new TypeError('끊김'))
    .mockResolvedValueOnce({ items: [item('f1', null)], nextCursor: null })
  show()
  expect(await screen.findByRole('button', { name: '팀 사진.jpg' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '더 보기' }))
  fireEvent.click(await screen.findByRole('button', { name: '다시 불러오기' }))
  expect(await screen.findByRole('button', { name: '이름 없는 이미지' })).toBeTruthy()
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
  expect(screen.queryByRole('button', { name: '더 보기' })).toBeNull()
  expect(vi.mocked(materialsApi.images).mock.calls.map((call) => call[1])).toEqual([undefined, 'f2', 'f2'])
})

test('넣지 못하면 창을 닫지 않고 이유를 알린다', async () => {
  vi.spyOn(materialsApi, 'images').mockResolvedValue({ items: [item('f2', '팀 사진.jpg')], nextCursor: null })
  const limit = new ApiError(422, { error: { code: 'VALIDATION_FAILED', message: '입력을 확인해 주세요.', retryable: false,
    fieldErrors: [{ field: 'element', code: 'LIMIT_EXCEEDED', message: '요소가 많아요' }] }, requestId: 'r1' })
  const onPick = vi.fn().mockRejectedValueOnce(limit).mockRejectedValueOnce(new Error('연결이 복구된 뒤 다시 시도해 주세요'))
  const { onClose } = show(onPick)
  fireEvent.click(await screen.findByRole('button', { name: '팀 사진.jpg' }))
  fireEvent.click(screen.getByRole('button', { name: '슬라이드에 넣기' }))
  expect(await screen.findByText('슬라이드에 요소가 너무 많아요. 요소를 지운 뒤 다시 시도해 주세요')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '슬라이드에 넣기' }))
  expect(await screen.findByText('연결이 복구된 뒤 다시 시도해 주세요')).toBeTruthy()
  expect(onClose).not.toHaveBeenCalled()
})
