// @vitest-environment jsdom
import { afterEach, beforeAll, expect, test } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MaterialDialogs } from './MaterialDialogs.tsx'
import { materialSchema } from '../../../entities/material/model.ts'
import ready from '../../../../contracts/examples/material-file-ready.json'

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
afterEach(cleanup)

const imageNotice = '이 이미지를 넣은 슬라이드에서는 이미지가 보이지 않게 돼요. 이미지 추가로 넣거나 복제한 이미지도 같아요.'
const open = (mimeType: string) => render(<MaterialDialogs view="delete"
  material={materialSchema.parse({ ...ready, source: { ...ready.source, fileName: 'cup.png', mimeType } })}
  onClose={() => {}} onChanged={() => {}} onDeleted={() => {}} onRefresh={async () => {}} onError={() => {}} />)

test('이미지 파일 자료를 지울 때는 슬라이드의 이미지가 보이지 않게 된다고 알린다', () => {
  open('image/png')
  expect(screen.getByText(imageNotice)).toBeTruthy()
})

test('이미지가 아닌 파일 자료는 지금 안내만 보인다', () => {
  open('application/pdf')
  expect(screen.getByText('슬라이드 내용은 남고, 연결된 자료는 삭제됨으로 표시돼요.')).toBeTruthy()
  expect(screen.queryByText(imageNotice)).toBeNull()
})
