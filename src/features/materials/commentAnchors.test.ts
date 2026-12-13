// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest'
import { Editor } from '@tiptap/core'
import * as Y from 'yjs'
import { memoExtensions } from './memoExtensions.ts'
import { CommentMarks, anchorOf, bindComments, commentLink, notesAt } from './commentAnchors.ts'
import type { CommentLink } from './commentAnchors.ts'
import type { MaterialComment } from '../../entities/material/model.ts'

const editors: Editor[] = []
afterEach(() => { editors.splice(0).forEach((editor) => editor.destroy()) })

// 같은 공유 문서를 연 두 팀원의 편집기
function pair() {
  const docs = [new Y.Doc(), new Y.Doc()]
  docs.forEach((doc, index) => doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== 'relay') Y.applyUpdate(docs[1 - index], update, 'relay')
  }))
  return docs.map((doc) => {
    const link = commentLink()
    const editor = new Editor({ extensions: [...memoExtensions(doc), CommentMarks.configure({ link })] })
    editors.push(editor)
    bindComments(editor, link)
    return { editor, link }
  })
}

function at(editor: Editor, text: string) {
  let found = -1
  editor.state.doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(text)) found = pos + node.text.indexOf(text)
  })
  return found
}

const marked = (editor: Editor) => [...editor.view.dom.querySelectorAll('[data-comment]')].map((mark) => mark.textContent).join('')
const settle = () => new Promise((resolve) => setTimeout(resolve))
const note = (id: string, anchor: MaterialComment['anchor']): MaterialComment =>
  ({ id, materialId: 'memo', body: '확인', author: { userId: 'u1', name: '팀원' }, createdAt: '2026-12-14T00:00:00Z', anchor })

test('고른 글의 표시가 팀원의 수정을 따라가고 글이 지워지면 원문이 바뀌었다고 알린다', async () => {
  const [mine, theirs] = pair()
  mine.editor.commands.setContent('교내 카페 컵 배출량은 하루 평균 1200개다.\n\n두 번째 문단', { contentType: 'markdown' })
  const from = at(mine.editor, '하루')
  mine.editor.commands.setTextSelection({ from: from - 1, to: from + '하루 평균 1200개'.length })
  const anchor = anchorOf(mine.editor.state)!
  // 앞 공백은 빼고 블록 사이는 줄바꿈으로 남긴다
  expect(anchor).toMatchObject({ exact: '하루 평균 1200개', prefix: '교내 카페 컵 배출량은 ', suffix: '다.\n두 번째 문단' })
  expect(anchor.start).toBeTruthy()
  expect(anchor.end).toBeTruthy()

  const both = (link: CommentLink) => link.set({ items: [note('n1', anchor)] })
  both(mine.link)
  both(theirs.link)
  expect(marked(mine.editor)).toBe('하루 평균 1200개')
  expect(marked(theirs.editor)).toBe('하루 평균 1200개')
  mine.editor.commands.setTextSelection(at(mine.editor, '평균'))
  expect(notesAt(mine.editor.state)).toEqual(['n1'])

  // 팀원이 앞에 글을 넣고 표시 안을 고쳐도 같은 글을 가리킨다
  theirs.editor.commands.insertContentAt(1, '조사 요약. ')
  theirs.editor.commands.insertContentAt(at(theirs.editor, '1200'), '약 ')
  expect(marked(mine.editor)).toBe('하루 평균 약 1200개')
  expect(marked(theirs.editor)).toBe('하루 평균 약 1200개')

  // 내가 바로 앞에 쓴 글은 표시에 넣지 않는다
  mine.editor.commands.insertContentAt(at(mine.editor, '하루'), '매일 ')
  expect(marked(mine.editor)).toBe('하루 평균 약 1200개')

  // 팀원이 그 글을 지우면 두 쪽 모두 찾지 못한 노트로 알린다
  const start = at(theirs.editor, '하루')
  theirs.editor.commands.deleteRange({ from: start, to: start + '하루 평균 약 1200개'.length })
  await settle()
  expect(marked(mine.editor)).toBe('')
  expect(mine.link.get().missing).toEqual(['n1'])
  expect(theirs.link.get().missing).toEqual(['n1'])

  // 조사 반영처럼 문서가 통째로 바뀌어도 같은 글이 있으면 글로 다시 찾는다
  theirs.editor.commands.setContent('교내 카페 컵 배출량은 하루 평균 1200개다.', { contentType: 'markdown' })
  await settle()
  expect(marked(mine.editor)).toBe('하루 평균 1200개')
  expect(mine.link.get().missing).toEqual([])

  // 해결한 노트는 표시하지 않는다
  mine.link.set({ items: [{ ...note('n1', anchor), resolvedAt: '2026-12-14T01:00:00Z' }] })
  expect(marked(mine.editor)).toBe('')
  // 표시는 화면에만 있고 저장하는 본문에는 없다
  expect(mine.editor.getMarkdown()).toBe('교내 카페 컵 배출량은 하루 평균 1200개다.')
})

test('쓰는 중인 노트의 글은 따로 표시하고 원문이 바뀐 노트로 알리지 않는다', async () => {
  const [mine] = pair()
  mine.editor.commands.setContent('첫 문단', { contentType: 'markdown' })
  mine.editor.commands.setTextSelection({ from: 1, to: 2 })
  mine.link.set({ draft: { anchor: anchorOf(mine.editor.state)!, back: () => {} } })
  expect(mine.editor.view.dom.querySelector('[data-comment]')).toBeNull()
  expect(mine.editor.view.dom.innerHTML).toContain('첫</span>')
  mine.editor.commands.setContent('다른 글', { contentType: 'markdown' })
  await settle()
  expect(mine.link.get().missing).toEqual([])
})

test('1000자를 넘게 고르면 앞 1000자만 쓰고 이모지를 반으로 자르지 않는다', () => {
  const editor = new Editor({ extensions: memoExtensions(), content: `  ${'😀'.repeat(1200)} 끝`, contentType: 'markdown' })
  editors.push(editor)
  editor.commands.selectAll()
  const anchor = anchorOf(editor.state)!
  expect(Array.from(anchor.exact)).toHaveLength(1000)
  expect(anchor.exact).toBe('😀'.repeat(1000))
  expect(anchor.prefix).toBe('  ')
  expect(anchor.suffix).toBe('😀'.repeat(30))
  // 공유 문서가 아니면 글로만 찾는다
  expect(anchor.start).toBeUndefined()
})
