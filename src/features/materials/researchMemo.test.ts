// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest'
import * as Y from 'yjs'
import { Editor } from '@tiptap/react'
import { api } from '../../entities/session/api.ts'
import { materialsApi } from '../../entities/material/api.ts'
import type { MaterialSource } from '../../entities/material/model.ts'
import { memoExtensions } from './memoExtensions.ts'
import { toBase64 } from './memoSync.ts'
import { MemoResearchConflict, researchMemoBaseline } from './researchMemo.ts'

afterEach(() => vi.restoreAllMocks())

test('현재 공동 편집 내용이 저장된 개정과 일치하면 순번과 편집 세대를 보낸다', async () => {
  const doc = new Y.Doc()
  const editor = new Editor({ extensions: memoExtensions(doc) })
  const original = '## 배열\n\n기존 **시간 복잡도**'
  editor.commands.setContent(original, { contentType: 'markdown' })
  const updates = [{ seq: 5, data: toBase64(Y.encodeStateAsUpdate(doc)) }]
  vi.spyOn(api, 'request').mockResolvedValue({ updates, hasMore: false, epoch: 2 })
  vi.spyOn(materialsApi, 'source').mockResolvedValue({ markdown: original } as MaterialSource)
  expect(await researchMemoBaseline('material', 'revision')).toEqual({ expectedMemoSeq: 5, expectedMemoEpoch: 2 })
  editor.destroy(); doc.destroy()
})

test('저장되지 않은 공동 편집이 있으면 조사를 시작하지 않는다', async () => {
  const doc = new Y.Doc()
  const editor = new Editor({ extensions: memoExtensions(doc) })
  editor.commands.setContent('실시간 입력')
  vi.spyOn(api, 'request').mockResolvedValue({ updates: [{ seq: 2, data: toBase64(Y.encodeStateAsUpdate(doc)) }], hasMore: false })
  vi.spyOn(materialsApi, 'source').mockResolvedValue({ markdown: '저장된 입력' } as MaterialSource)
  await expect(researchMemoBaseline('material', 'revision')).rejects.toThrow(MemoResearchConflict)
  editor.destroy(); doc.destroy()
})
