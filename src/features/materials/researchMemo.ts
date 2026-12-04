import * as Y from 'yjs'
import { Editor } from '@tiptap/react'
import { materialsApi } from '../../entities/material/api.ts'
import { api } from '../../entities/session/api.ts'
import { TransportError } from '../../shared/api/client.ts'
import { memoExtensions } from './memoExtensions.ts'
import { fromBase64, memoUpdatesSchema } from './memoSync.ts'

export class MemoResearchConflict extends Error {}

// 저장된 개정과 공동 편집 본문이 일치할 때 같은 변경을 두 곳에 반영한다
export async function researchMemoBaseline(materialId: string, revisionId: string) {
  const doc = new Y.Doc()
  let editor: Editor | undefined
  let baseline: Editor | undefined
  try {
    let after = 0
    let epoch: number | undefined
    while (true) {
      const page = await api.request(`/materials/${encodeURIComponent(materialId)}/memo-updates?after=${after}`, memoUpdatesSchema, { timeoutMs: 15000 })
      if (epoch !== undefined && epoch !== page.epoch) throw new MemoResearchConflict('자료가 변경됐어요. 최신 자료에서 다시 시작해 주세요.')
      epoch = page.epoch
      for (const update of page.updates) {
        if (update.seq <= after) throw new TransportError('invalid_response')
        Y.applyUpdate(doc, fromBase64(update.data))
        after = update.seq
      }
      if (!page.hasMore) break
      if (!page.updates.length) throw new TransportError('invalid_response')
    }
    if (after > 0) {
      const source = await materialsApi.source(materialId, revisionId)
      editor = new Editor({ extensions: memoExtensions(doc) })
      baseline = new Editor({ extensions: memoExtensions(), content: source.markdown ?? '', contentType: 'markdown' })
      if (baseline.getMarkdown().trim() !== editor.getMarkdown().trim()) {
        throw new MemoResearchConflict('공동 편집 중인 내용이 아직 저장되지 않았어요. 저장이 끝난 뒤 다시 조사해 주세요.')
      }
    }
    return { expectedMemoSeq: after, expectedMemoEpoch: epoch ?? 0 }
  } finally {
    editor?.destroy(); baseline?.destroy(); doc.destroy()
  }
}
