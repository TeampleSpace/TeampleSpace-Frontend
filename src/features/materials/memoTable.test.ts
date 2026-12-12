// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest'
import { Editor } from '@tiptap/core'
import * as Y from 'yjs'
import { memoExtensions } from './memoExtensions.ts'

// 표의 칸 글자를 행 단위로 꺼낸다
function cells(editor: Editor) {
  const rows: string[][] = []
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'tableRow') rows.push([])
    if (node.type.name !== 'tableCell' && node.type.name !== 'tableHeader') return true
    rows.at(-1)?.push(node.textContent)
    return false
  })
  return rows
}

function at(editor: Editor, text: string) {
  let found = -1
  editor.state.doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(text)) found = pos + node.text.indexOf(text)
  })
  return found
}

// 만든 편집기는 테스트가 끝날 때 정리한다. 남은 타이머가 환경 정리 뒤에 돌면 처리되지 않은 오류가 난다
const editors: Editor[] = []
afterEach(() => { editors.splice(0).forEach((editor) => editor.destroy()) })
function open(options: ConstructorParameters<typeof Editor>[0]) {
  const editor = new Editor(options)
  editors.push(editor)
  return editor
}

const reopen = (markdown: string) => open({ extensions: memoExtensions(), content: markdown, contentType: 'markdown' })

test('표가 든 메모를 GFM 표로 저장하고 다시 열어도 같은 표가 된다', () => {
  const first = reopen('앞 문단\n\n| 항목 | 비고 |\n| --- | --- |\n| **굵게** | [안내](https://example.com/a) |\n|  | a \\| b |\n| 첫 줄<br>둘째 줄 | 끝 |\n\n뒤 문단')
  const saved = first.getMarkdown()
  expect(saved).toContain('**굵게**')
  expect(saved).toContain('[안내](https://example.com/a)')
  expect(saved).toContain('a \\| b')
  expect(saved).toContain('첫 줄<br>둘째 줄')

  const reopened = reopen(saved)
  expect(reopened.getJSON()).toEqual(first.getJSON())
  expect(reopened.getMarkdown()).toBe(saved)
  expect(cells(reopened)).toEqual([['항목', '비고'], ['굵게', '안내'], ['', 'a | b'], ['첫 줄둘째 줄', '끝']])
})

test('도구로 넣은 빈 표도 저장하고 다시 열면 같은 크기의 표가 된다', () => {
  const editor = reopen('')
  editor.commands.insertTable({ rows: 3, cols: 3, withHeaderRow: true })
  const reopened = reopen(editor.getMarkdown())
  expect(cells(reopened)).toEqual([['', '', ''], ['', '', ''], ['', '', '']])
  expect(reopened.getJSON()).toEqual(editor.getJSON())
})

test('조사 인용 [숫자]는 이스케이프하지 않고 저장하고 이미 이스케이프된 메모도 다시 저장하면 되돌린다', () => {
  const first = reopen('결과입니다 \\[1\\] 그리고 [2]\n\n| 항목 | 값 |\n| --- | --- |\n| 속도 | 120 \\[3\\] |\n\n글자 \\[4\\](괄호) 와 \\[5\\]: 뜻\n\n`코드 \\[6\\]`')
  const saved = first.getMarkdown()
  expect(saved).toContain('결과입니다 [1] 그리고 [2]')
  expect(saved).toContain('120 [3]')
  // 링크나 참조 정의로 읽히는 꼴과 코드 안의 글자는 그대로 둔다
  expect(saved).toContain('\\[4\\](괄호)')
  expect(saved).toContain('\\[5\\]: 뜻')
  expect(saved).toContain('`코드 \\[6\\]`')
  const reopened = reopen(saved)
  expect(reopened.getJSON()).toEqual(first.getJSON())
  expect(reopened.getMarkdown()).toBe(saved)
})

test('공유 메모에서 두 팀원이 같은 표를 따로 고쳐도 둘의 변경이 모두 남는다', () => {
  // 연결이 끊긴 동안 쌓은 변경을 나중에 서로 주고받는다
  const docs = [new Y.Doc(), new Y.Doc()]
  let live = true
  const pending: (() => void)[] = []
  docs.forEach((doc, index) => doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === 'relay') return
    const send = () => Y.applyUpdate(docs[1 - index], update, 'relay')
    if (live) send(); else pending.push(send)
  }))
  const [mine, theirs] = docs.map((doc) => open({ extensions: memoExtensions(doc) }))

  mine.commands.setContent('| 항목 | 담당 |\n| --- | --- |\n| 설문 | 민지 |', { contentType: 'markdown' })
  expect(cells(theirs)).toEqual([['항목', '담당'], ['설문', '민지']])

  live = false
  mine.chain().setTextSelection(at(mine, '설문')).addRowAfter().run()
  theirs.chain().setTextSelection(at(theirs, '민지') + 2).insertContent(' 완료').run()
  pending.forEach((send) => send())

  const expected = [['항목', '담당'], ['설문', '민지 완료'], ['', '']]
  expect(cells(mine)).toEqual(expected)
  expect(cells(theirs)).toEqual(expected)
  expect(cells(reopen(theirs.getMarkdown()))).toEqual(expected)
})
