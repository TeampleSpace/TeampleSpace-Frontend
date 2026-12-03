// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest'
import * as Y from 'yjs'
import { Editor } from '@tiptap/react'
import { api } from '../../entities/session/api.ts'
import { materialsApi } from '../../entities/material/api.ts'
import type { MaterialSource } from '../../entities/material/model.ts'
import { memoExtensions } from './memoExtensions.ts'
import { fromBase64, toBase64 } from './memoSync.ts'
import { MemoResearchConflict, researchMemoUpdate } from './researchMemo.ts'

afterEach(() => vi.restoreAllMocks())

test.each(['append', 'revise', 'empty'] as const)('조사 %s 결과를 기존 공동 편집기에 적용한다', async mode => {
  const doc = new Y.Doc()
  const editor = new Editor({ extensions: memoExtensions(doc) })
  const original = '## 배열\n\n기존 **시간 복잡도**'
  if (mode !== 'empty') editor.commands.setContent(original, { contentType: 'markdown' })
  const updates = mode === 'empty' ? [] : [{ seq: 5, data: toBase64(Y.encodeStateAsUpdate(doc)) }]
  vi.spyOn(api, 'request').mockResolvedValue({ updates, hasMore: false })
  vi.spyOn(materialsApi, 'source').mockResolvedValue({ markdown: original } as MaterialSource)
  const block = '## 비교\n\n새 예시'
  const delta = await researchMemoUpdate('material', block, mode !== 'revise')
  expect(delta.after).toBe(mode === 'empty' ? 0 : 5)
  Y.applyUpdate(doc, fromBase64(delta.data))
  const text = editor.getMarkdown()
  expect(text).toContain(block)
  if (mode === 'revise') expect(text).not.toContain('기존')
  else expect(text).toContain(original)
  editor.destroy(); doc.destroy()
})

test('저장되지 않은 공동 편집이 있으면 조사 적용을 멈춘다', async () => {
  const doc = new Y.Doc()
  const editor = new Editor({ extensions: memoExtensions(doc) })
  editor.commands.setContent('실시간 입력')
  vi.spyOn(api, 'request').mockResolvedValue({ updates: [{ seq: 2, data: toBase64(Y.encodeStateAsUpdate(doc)) }], hasMore: false })
  vi.spyOn(materialsApi, 'source').mockResolvedValue({ markdown: '저장된 입력' } as MaterialSource)
  await expect(researchMemoUpdate('material', '수정안', false)).rejects.toThrow(MemoResearchConflict)
  editor.destroy(); doc.destroy()
})
