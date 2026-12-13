import { Extension } from '@tiptap/react'
import type { Editor } from '@tiptap/react'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node } from '@tiptap/pm/model'
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey } from '@tiptap/y-tiptap'
import * as Y from 'yjs'
import type { CommentAnchor, MaterialComment } from '../../entities/material/model.ts'
import styles from './ui/Materials.module.css'

type Range = { from: number; to: number }
export type CommentDraft = { anchor: CommentAnchor; back: () => void }
type Shared = { items: MaterialComment[]; draft?: CommentDraft; missing: string[] }

// 공유 문서의 본문 표시와 팀 노트를 잇는다. 자료마다 하나 만든다
export function commentLink() {
  let shared: Shared = { items: [], missing: [] }
  const listeners = new Set<() => void>()
  return {
    get: () => shared,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    set(patch: Partial<Shared>) { shared = { ...shared, ...patch }; listeners.forEach((listener) => listener()) },
    // 편집기가 채운다. 노트가 달린 본문 글을 골라 보여 주고 찾지 못하면 false
    reveal: (id: string): boolean => !id,
  }
}
export type CommentLink = ReturnType<typeof commentLink>

// 본문 글자를 한 줄로 펴고 글자마다 문서 위치를 붙인다. 블록과 이미지 사이는 줄바꿈 하나로 둔다
function flatten(doc: Node) {
  let text = ''
  const at: number[] = []
  doc.descendants((node, pos) => {
    if (node.isText) {
      text += node.text
      for (let i = 0; i < node.text!.length; i++) at.push(pos + i)
    } else if ((node.isBlock || node.isLeaf) && text && !text.endsWith('\n')) {
      text += '\n'
      at.push(pos)
    }
  })
  return { text, at }
}

// pos보다 앞에 있지 않은 첫 글자의 순서
function indexAt(at: number[], pos: number) {
  let low = 0, high = at.length
  while (low < high) { const mid = (low + high) >> 1; if (at[mid] < pos) low = mid + 1; else high = mid }
  return low
}

const codePoints = (text: string) => Array.from(text)
const context = 30

// 고른 글의 위치. 공유 문서의 상대 위치를 먼저 쓰고 글과 앞뒤 글자로 다시 찾을 수 있게 남긴다
// 앞뒤 공백은 빼고 1000자를 넘으면 앞 1000자만 쓴다
export function anchorOf(state: EditorState): CommentAnchor | undefined {
  const { text, at } = flatten(state.doc)
  let start = indexAt(at, state.selection.from), end = indexAt(at, state.selection.to)
  while (start < end && /\s/.test(text[start])) start++
  while (end > start && /\s/.test(text[end - 1])) end--
  if (start === end) return
  // 1000자에서 자르면 끝이 공백이나 문단 사이일 수 있어 끝 공백을 한 번 더 뺀다
  const exact = codePoints(text.slice(start, end)).slice(0, 1000).join('').trimEnd()
  end = start + exact.length
  const anchor: CommentAnchor = { exact }
  const prefix = codePoints(text.slice(Math.max(0, start - context * 2), start)).slice(-context).join('')
  const suffix = codePoints(text.slice(end, end + context * 2)).slice(0, context).join('')
  if (prefix) anchor.prefix = prefix
  if (suffix) anchor.suffix = suffix
  const sync = ySyncPluginKey.getState(state)
  if (sync?.binding) {
    // 처음과 끝 글자에 붙여 둔다. 바로 앞뒤에 쓴 글은 표시에 들어가지 않는다
    const after = (pos: number) => Y.relativePositionToJSON(absolutePositionToRelativePosition(pos + 1, sync.type, sync.binding.mapping))
    anchor.start = JSON.stringify({ ...after(at[start]), assoc: 0 })
    anchor.end = JSON.stringify(after(at[end - 1]))
  }
  return anchor
}

// 공유 문서의 상대 위치로 찾는다. 글이 지워져 비었으면 찾지 못한 것으로 본다
function byPosition(state: EditorState, anchor: CommentAnchor): Range | null {
  const sync = ySyncPluginKey.getState(state)
  if (!sync?.binding || !anchor.start || !anchor.end) return null
  try {
    const absolute = (value: string) =>
      relativePositionToAbsolutePosition(sync.doc, sync.type, Y.createRelativePositionFromJSON(JSON.parse(value)), sync.binding.mapping)
    const from = absolute(anchor.start), to = absolute(anchor.end)
    if (from === null || to === null || from >= to || to > state.doc.content.size) return null
    return state.doc.textBetween(from, to).trim() ? { from, to } : null
  } catch { return null }
}

// 앞뒤 글 없이 고른 글만으로 찾을 수 있는 길이. 짧은 낱말은 다른 자리의 같은 낱말에 붙기 쉽다
// ponytail: 길이로만 가른다. 긴 글이 문서에 두 번 있다가 하나가 지워지면 남은 쪽에 붙는다
const looseMin = 10

// 글로 다시 찾는다. 앞뒤 글자가 맞는 곳을 먼저 고른다
// 앞뒤 글이 모두 다르면 문서에 한 번만 있는 긴 글일 때만 쓴다. 잘라서 옮긴 문장은 따라가고 지운 낱말은 다른 자리로 옮겨 붙지 않는다
function byText(doc: Node, anchor: CommentAnchor, flat = flatten(doc)): Range | null {
  const { text, at } = flat
  const { exact, prefix = '', suffix = '' } = anchor
  if (!exact) return null
  const tries: [string, number][] = [[prefix + exact + suffix, prefix.length], [exact + suffix, 0], [prefix + exact, prefix.length]]
  if ((!prefix && !suffix) || codePoints(exact).length >= looseMin) tries.push([exact, 0])
  for (const [needle, skip] of tries) {
    const index = text.indexOf(needle)
    if (index < 0 || (needle === exact && text.lastIndexOf(exact) !== index)) continue
    return { from: at[index + skip], to: at[index + skip + exact.length - 1] + 1 }
  }
  return null
}

type Marks = { anchors: Map<string, CommentAnchor>; ranges: Map<string, Range> }
const marksKey = new PluginKey<Marks>('commentMarks')
// 쓰는 중인 노트의 글은 빈 식별자로 둔다
const draftId = ''

// ponytail: 다른 팀원이 고칠 때마다 표시 전부를 다시 찾는다. 노트가 수백 개가 되면 바뀐 부분만 찾게 바꾼다
function locate(state: EditorState, anchors: Map<string, CommentAnchor>) {
  const ranges = new Map<string, Range>()
  let flat: ReturnType<typeof flatten> | undefined
  for (const [id, anchor] of anchors) {
    const found = byPosition(state, anchor) ?? byText(state.doc, anchor, flat ??= flatten(state.doc))
    if (found) ranges.set(id, found)
  }
  return ranges
}

function apply(tr: Transaction, marks: Marks, _old: EditorState, state: EditorState): Marks {
  const next = tr.getMeta(marksKey) as Pick<Shared, 'items' | 'draft'> | undefined
  if (next) {
    const anchors = new Map(next.items.flatMap((item) => (item.anchor && !item.resolvedAt ? [[item.id, item.anchor] as const] : [])))
    if (next.draft) anchors.set(draftId, next.draft.anchor)
    return { anchors, ranges: locate(state, anchors) }
  }
  if (!tr.docChanged) return marks
  // 팀원의 수정과 되돌리기는 공유 문서에서 들어오므로 위치를 다시 찾는다. 내 입력은 바뀐 만큼 옮긴다
  if (tr.getMeta(ySyncPluginKey)) return { ...marks, ranges: locate(state, marks.anchors) }
  // 잃은 노트도 다시 찾는다. 지운 글을 다시 쓰거나 붙여 넣으면 표시가 돌아온다
  const ranges = new Map<string, Range>()
  let flat: ReturnType<typeof flatten> | undefined
  for (const [id, anchor] of marks.anchors) {
    const range = marks.ranges.get(id)
    const mapped = range && { from: tr.mapping.map(range.from, 1), to: tr.mapping.map(range.to, -1) }
    const found = mapped && mapped.from < mapped.to ? mapped : byText(state.doc, anchor, flat ??= flatten(state.doc))
    if (found) ranges.set(id, found)
  }
  return { ...marks, ranges }
}

// 노트가 달린 본문 글에 옅은 표시를 그린다. 표시는 화면에만 있고 문서 내용과 저장에는 들어가지 않는다
export const CommentMarks = Extension.create<{ link?: CommentLink }>({
  name: 'commentMarks',
  addProseMirrorPlugins() {
    const { link } = this.options
    let reported = ''
    return [new Plugin<Marks>({
      key: marksKey,
      state: { init: () => ({ anchors: new Map(), ranges: new Map() }), apply },
      props: {
        decorations: (state) => DecorationSet.create(state.doc, [...marksKey.getState(state)!.ranges].map(([id, { from, to }]) =>
          Decoration.inline(from, to, id === draftId ? { class: styles.commentDraft } : { class: styles.commentMark, 'data-comment': id }))),
      },
      // 찾지 못한 노트를 팀 노트에 알려 원문이 바뀌었다고 보여 준다
      view: () => ({
        update(view) {
          const { anchors, ranges } = marksKey.getState(view.state)!
          const missing = [...anchors.keys()].filter((id) => id !== draftId && !ranges.has(id))
          if (missing.join() === reported) return
          reported = missing.join()
          queueMicrotask(() => link?.set({ missing }))
        },
      }),
    })]
  },
})

// 커서나 고른 글의 시작이 놓인 표시의 노트
export function notesAt(state: EditorState) {
  const at = state.selection.from
  return [...(marksKey.getState(state)?.ranges ?? [])].filter(([id, range]) => id !== draftId && range.from <= at && at < range.to).map(([id]) => id)
}

// 팀 노트 목록의 그 노트로 초점을 옮긴다
export function focusNote(id: string) {
  const note = document.querySelector<HTMLElement>(`[data-note="${CSS.escape(id)}"]`)
  note?.scrollIntoView({ block: 'center' })
  note?.focus({ preventScroll: true })
}

// 편집기에 노트 목록을 넘기고 노트에서 본문으로 가는 길을 연다
export function bindComments(editor: Editor, link: CommentLink) {
  let shown: Pick<Shared, 'items' | 'draft'> | undefined
  const push = () => {
    const { items, draft } = link.get()
    if (editor.isDestroyed || (shown?.items === items && shown.draft === draft)) return
    shown = { items, draft }
    editor.view.dispatch(editor.state.tr.setMeta(marksKey, shown))
  }
  link.reveal = (id) => {
    const range = marksKey.getState(editor.state)?.ranges.get(id)
    if (!range || editor.isDestroyed) return false
    editor.chain().focus(undefined, { scrollIntoView: false }).setTextSelection(range).run()
    // 고정된 서식 도구 줄에 가리지 않게 화면 가운데로 옮긴다
    editor.view.dom.querySelector(`[data-comment="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center' })
    return true
  }
  push()
  const stop = link.subscribe(push)
  return () => { stop(); link.reveal = () => false }
}
