import { Fragment, useContext, useEffect, useId, useMemo, useRef, useState } from 'react'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import type { BubbleMenuProps } from '@tiptap/react/menus'
import type { ChainedCommands, Editor } from '@tiptap/react'
import { isInTable, selectedRect } from '@tiptap/pm/tables'
import { PluginKey } from '@tiptap/pm/state'
import type { Selection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { memoExtensions } from '../memoExtensions.ts'
import type { CaretUser } from '../memoExtensions.ts'
import type { Awareness } from 'y-protocols/awareness'
import type * as Y from 'yjs'
import { Button } from '../../../shared/ui/Button.tsx'
import { limits } from '../../../entities/material/model.ts'
import { materialsApi } from '../../../entities/material/api.ts'
import { SessionContext } from '../../../entities/session/sessionContext.ts'
import { addImage, imageRule } from '../upload.ts'
import type { UploadProgress, UploadRule } from '../upload.ts'
import { Menu } from './Menu.tsx'
import { CommentMarks, anchorOf, bindComments, focusNote, notesAt } from '../commentAnchors.ts'
import type { CommentLink } from '../commentAnchors.ts'
import styles from './Materials.module.css'
import memo from './Memo.module.css'

// group이 바뀌는 자리에 구분선을 둔다
type Tool = { label: string; group: number; active: (editor: Editor) => boolean; run: (editor: Editor) => void }
const tools: Tool[] = [
  { label: '제목', group: 0, active: (e) => e.isActive('heading', { level: 2 }), run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run() },
  { label: '굵게', group: 1, active: (e) => e.isActive('bold'), run: (e) => e.chain().focus().toggleBold().run() },
  { label: '기울임', group: 1, active: (e) => e.isActive('italic'), run: (e) => e.chain().focus().toggleItalic().run() },
  { label: '목록', group: 2, active: (e) => e.isActive('bulletList'), run: (e) => e.chain().focus().toggleBulletList().run() },
  { label: '번호 목록', group: 2, active: (e) => e.isActive('orderedList'), run: (e) => e.chain().focus().toggleOrderedList().run() },
  { label: '링크', group: 3, active: (e) => e.isActive('link'), run: (e) => {
    if (e.isActive('link')) { e.chain().focus().unsetLink().run(); return }
    const href = window.prompt('연결할 주소를 입력해 주세요', 'https://')?.trim()
    if (href) e.chain().focus().extendMarkRange('link').setLink({ href }).run()
  } },
  { label: '인용', group: 3, active: (e) => e.isActive('blockquote'), run: (e) => e.chain().focus().toggleBlockquote().run() },
  { label: '코드', group: 3, active: (e) => e.isActive('code'), run: (e) => e.chain().focus().toggleCode().run() },
]

type TableAt = { header: boolean; rowsLeft: number; columnsLeft: number }

// 커서나 여러 칸 선택이 걸친 범위에 머리글 행이 드는지와 선택한 행과 열을 지우면 남는 수. 표 밖이면 비어 있다
function tableAt(editor: Editor): TableAt | undefined {
  if (!isInTable(editor.state)) return
  const { top, bottom, left, right, map } = selectedRect(editor.state)
  return { header: top === 0, rowsLeft: map.height - (bottom - top), columnsLeft: map.width - (right - left) }
}

// 표 편집 메뉴는 버튼 왼쪽에 맞춘다. 도구 줄의 오른쪽 안쪽 여백을 넘으면 그 끝에 맞춘다
// 창이나 문서 영역처럼 자르는 상자의 아래를 넘으면 그 안에 들어오게 높이를 줄여 메뉴 안에서 스크롤한다
function fitMenu(menu: HTMLElement) {
  const toolbar = menu.closest<HTMLElement>('[role="toolbar"]')
  if (!toolbar) return
  const rect = menu.getBoundingClientRect()
  const over = rect.right - toolbar.getBoundingClientRect().right + (parseFloat(getComputedStyle(toolbar).paddingRight) || 0)
  if (over > 0) menu.style.left = `${-over}px`
  let clip = menu.parentElement
  while (clip && !/auto|scroll|hidden|clip/.test(getComputedStyle(clip).overflowY)) clip = clip.parentElement
  const bottom = Math.min(clip?.getBoundingClientRect().bottom ?? Infinity, window.innerHeight) - 8
  if (rect.bottom > bottom) menu.style.maxHeight = `${bottom - rect.top}px`
}

// 표 편집 메뉴. 고르면 메뉴를 닫고 편집 영역의 원래 칸으로 돌아가 실행한다
// 첫 행은 마크다운 표의 머리글이라 지우거나 위에 행을 넣지 않는다. 본문 행과 열은 하나 이상 남긴다
function TableMenu({ editor, table, close }: { editor: Editor; table: TableAt; close: () => void }) {
  const noteId = useId()
  const item = (label: string, command: (chain: ChainedCommands) => ChainedCommands, blocked = false, header = false, className?: string) =>
    <Button variant="text" role="menuitem" className={className} disabled={blocked} aria-describedby={header && table.header ? noteId : undefined}
      onClick={() => { close(); command(editor.chain().focus()).run() }}>{label}</Button>
  return <>
    {item('위에 행 추가', (c) => c.addRowBefore(), table.header, true)}
    {item('아래에 행 추가', (c) => c.addRowAfter())}
    {item('왼쪽에 열 추가', (c) => c.addColumnBefore())}
    {item('오른쪽에 열 추가', (c) => c.addColumnAfter())}
    <hr />
    {item('행 삭제', (c) => c.deleteRow(), table.header || table.rowsLeft < 2, true)}
    {item('열 삭제', (c) => c.deleteColumn(), table.columnsLeft < 1)}
    <hr />
    {item('표 삭제', (c) => c.deleteTable(), false, false, styles.dangerText)}
    {table.header && <p id={noteId}>첫 행은 표의 머리글이라 지우거나 위에 행을 넣을 수 없어요</p>}
    <p>Tab으로 다음 칸으로 가고 마지막 칸에서 누르면 행이 추가돼요</p>
  </>
}

// done은 보이는 알림 없이 화면 낭독기에만 넣었다고 알린다. 다른 알림이나 닫기로 바로 지워진다
type ImageNotice = { state: 'sending'; names: string[] } | { state: 'type' | 'size' | 'failed' | 'long' | 'done' }
const noticeText = {
  type: 'PNG, JPG, WebP, GIF 이미지만 올릴 수 있어요',
  size: '10MB보다 큰 이미지는 올릴 수 없어요',
  failed: '이미지를 올리지 못했어요. 쓰던 내용은 그대로 있어요',
  long: '노트가 길어 이미지를 넣을 수 없어요',
}
const altOf = (file: File) => file.name.replace(/\.[^.]+$/, '') || '이미지'
const imageMarkdown = (alt: string, url: string) => `![${alt}](${url})\n\n`

// 이미지를 올린 뒤 고른 때의 자리에 넣는다. 본문에는 올리기가 끝난 이미지만 들어간다
// 올리는 동안 글을 더 써도 넣을 자리를 편집 내역으로 옮겨 따라간다
function useImageUpload(editor: Editor | null, projectId: string | undefined, rules: UploadRule[]) {
  const [notice, setNotice] = useState<ImageNotice>()
  const at = useRef<number | null>(null)
  const abort = useRef<AbortController | null>(null)
  // 실패한 묶음은 단계별 진행을 남겨 다시 시도할 때 이어서 올린다
  const failed = useRef<{ file: File; alt: string; progress: UploadProgress }[]>([])

  useEffect(() => {
    if (!editor) return
    const follow = ({ transaction }: { transaction: { mapping: { map: (pos: number) => number } } }) => {
      if (at.current !== null) at.current = transaction.mapping.map(at.current)
    }
    editor.on('transaction', follow)
    return () => { editor.off('transaction', follow) }
  }, [editor])
  useEffect(() => () => abort.current?.abort(), [])

  async function send(items: { file: File; alt: string; progress: UploadProgress }[]) {
    if (!editor || !projectId) return
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    setNotice({ state: 'sending', names: items.map((item) => item.file.name) })
    try {
      const images = []
      for (const item of items) {
        const rule = imageRule(item.file, rules)!
        images.push({ alt: item.alt, url: (await addImage(materialsApi, projectId, item.file, rule, item.progress, controller.signal)).url })
        // 등록은 취소할 수 없어 응답을 받은 뒤 확인한다. 취소했거나 다른 이미지를 골랐으면 넣지 않는다
        controller.signal.throwIfAborted()
      }
      failed.current = []
      if (editor.getMarkdown().length + images.reduce((sum, image) => sum + imageMarkdown(image.alt, image.url).length, 0) > limits.markdown) {
        setNotice({ state: 'long' })
        return
      }
      const pos = Math.min(at.current ?? editor.state.selection.to, editor.state.doc.content.size)
      editor.chain().focus().insertContentAt(pos, images.map(({ alt, url }) => ({ type: 'paragraph', content: [{ type: 'image', attrs: { src: url, alt } }] }))).run()
      at.current = null
      setNotice({ state: 'done' })
    } catch {
      if (controller.signal.aborted) return
      failed.current = items
      setNotice({ state: 'failed' })
    }
  }

  // 형식과 크기는 올리기 전에 확인한다. 최종 판단은 서버가 한다
  function pick(files: File[], alt?: string) {
    if (!editor || !files.length) return
    const rulesOf = files.map((file) => imageRule(file, rules))
    if (rulesOf.some((rule) => !rule)) { setNotice({ state: 'type' }); return }
    if (files.some((file, index) => file.size > rulesOf[index]!.maxBytes)) { setNotice({ state: 'size' }); return }
    at.current = editor.state.selection.to
    void send(files.map((file) => ({ file, alt: alt ?? altOf(file), progress: {} })))
  }

  return {
    notice, pick,
    retry: () => void send(failed.current),
    cancel: () => { abort.current?.abort(); at.current = null; setNotice(undefined) },
    close: () => { at.current = null; failed.current = []; setNotice(undefined) },
  }
}

// 선택 막대를 Esc로 닫을 때 숨기라고 알리는 키
const barKey = new PluginKey('askBar')

// 고른 글은 한 문단 안이어도 마크다운으로 넘겨 화면과 AI가 같은 글을 읽게 한다. 표와 목록 모양도 남는다
// 빈 문단은 빈 줄이나 nbsp 줄로 나오므로 빈 줄로 보고 이어진 빈 줄은 하나로 줄인다
function picked(editor: Editor) {
  const { selection, doc, schema } = editor.state
  if (!editor.markdown) return doc.textBetween(selection.from, selection.to, '\n')
  const { content } = selection.content()
  // 여러 칸을 고르면 행만 나오므로 표로 감싼다
  const body = content.firstChild?.type.name === 'tableRow' ? schema.nodes.table.create(null, content) : content
  return editor.markdown.serialize(schema.topNodeType.create(null, body).toJSON())
    .split('\n').map((line) => (line.trim() === '&nbsp;' ? '' : line)).join('\n').replace(/\n(?:[ \t]*\n){2,}/g, '\n\n')
}

// 쓰는 자리에서 서식이 바로 보이는 마크다운 편집기. 바깥에는 마크다운 문자열만 주고받는다
// doc을 주면 여러 명이 함께 고치는 공유 문서를 보여 주고 value는 쓰지 않는다. page면 회색 바탕 위 종이 모양으로 그린다
// projectId를 주면 도구 줄의 이미지와 붙여넣기로 프로젝트 이미지를 넣는다
// onAsk를 주면 글을 골랐을 때 그 위에 선택 막대를 띄우고 고른 글과 편집기로 초점을 돌려 선택을 다시 보이게 할 함수를 넘긴다
// comments를 주면 고른 글에 팀 노트를 달고 노트가 달린 글에 표시를 그린다
export function MarkdownEditor({ id, value, disabled, onChange, doc, cursors, page, projectId, onAsk, comments }: {
  id: string; value: string; disabled?: boolean; onChange: (value: string) => void; doc?: Y.Doc
  cursors?: { awareness: Awareness; user: CaretUser }; page?: boolean; projectId?: string; onAsk?: (text: string, back: () => void) => void
  comments?: CommentLink
}) {
  // 편집기에서 마지막으로 내보낸 값. 같은 값이 다시 들어오면 내용을 덮어쓰지 않는다
  const emitted = useRef(value)
  const onChangeRef = useRef(onChange)
  useEffect(() => { onChangeRef.current = onChange })
  const rules = useContext(SessionContext)?.capabilities?.uploadTypes.filter((entry) => entry.kind === 'image') ?? []
  const picker = useRef<HTMLInputElement>(null)
  // 붙여넣기 처리는 편집기를 만들 때 한 번 정해지므로 최신 함수를 참조로 부른다
  const paste = useRef<(files: File[]) => void>(() => {})
  const bar = useRef<HTMLDivElement>(null)
  const toolbar = useRef<HTMLDivElement>(null)
  // Esc로 닫은 선택. 선택이 바뀌기 전에는 막대를 다시 띄우지 않는다
  const dismissed = useRef<Selection>(undefined)
  const dismiss = (view: EditorView) => {
    dismissed.current = view.state.selection
    view.dispatch(view.state.tr.setMeta(barKey, 'hide'))
    view.focus()
  }
  // 막대 설정은 그릴 때마다 플러그인에 다시 보내지 않도록 한 번만 만든다
  const barProps = useMemo(() => {
    // 고정된 서식 도구 줄 아래의 보이는 화면 안에만 둔다. 화면보다 긴 선택이면 화면 끝에 붙인다
    // 간격 8은 자리를 잡은 뒤에 더해지므로 여백을 그만큼 넉넉히 둔다
    const inView = () => {
      const top = Math.max(0, toolbar.current?.getBoundingClientRect().bottom ?? 0)
      return { padding: 16, rootBoundary: { x: 0, y: top, width: window.innerWidth, height: Math.max(0, window.innerHeight - top) } }
    }
    const shouldShow: BubbleMenuProps['shouldShow'] = ({ view, element, state, from, to }) => {
      // 다른 곳을 골랐다가 같은 글을 다시 고르면 막대를 띄운다
      if (dismissed.current && !state.selection.eq(dismissed.current)) dismissed.current = undefined
      // 노트가 달린 글에 커서를 두어도 띄워 노트로 갈 수 있게 한다
      return (view.hasFocus() || element.contains(document.activeElement)) && (!!state.doc.textBetween(from, to).trim() || notesAt(state).length > 0)
        && !dismissed.current
    }
    // 선택이 보이는 화면 밖으로 나가면 막대를 숨긴다
    return { options: { flip: inView, shift: () => ({ ...inView(), crossAxis: true }), hide: () => ({ ...inView(), padding: 0 }) }, shouldShow }
  }, [])

  // 선택 막대 플러그인이 감싸개에 tabIndex 0을 주므로 탭 한 번에 버튼으로 가도록 되돌린다
  useEffect(() => { if (bar.current) bar.current.tabIndex = -1 })
  const editor = useEditor({
    extensions: [...memoExtensions(doc, cursors), ...(comments ? [CommentMarks.configure({ link: comments })] : [])],
    ...(doc ? {} : { content: value, contentType: 'markdown' as const }),
    editable: !disabled,
    editorProps: {
      attributes: { id, class: page ? `${styles.editorInput} ${memo.paper}` : styles.editorInput, role: 'textbox', 'aria-multiline': 'true', 'aria-label': '노트 내용' },
      handleKeyDown: (view, event) => {
        if (event.key !== 'Escape' || event.isComposing || !bar.current?.isConnected) return false
        dismiss(view)
        return true
      },
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith('image/'))
        if (!files.length) return false
        paste.current(files)
        return true
      },
    },
    onUpdate: ({ editor }) => {
      const next = editor.getMarkdown()
      // ponytail: 길이 제한은 넘친 입력을 되돌리는 방식이다. 붙여넣기 한 번에 크게 넘치면 그 입력 전체가 취소된다
      if (next.length > limits.markdown) { editor.commands.undo(); return }
      emitted.current = next
      onChangeRef.current(next)
    },
  })

  // 충돌 해결이나 다른 팀원의 저장으로 값이 바뀌면 편집기 내용을 맞춘다
  useEffect(() => {
    if (!editor || doc || value === emitted.current) return
    emitted.current = value
    editor.commands.setContent(value, { contentType: 'markdown', emitUpdate: false })
  }, [editor, value, doc])

  useEffect(() => { editor?.setEditable(!disabled) }, [editor, disabled])

  const state = useEditorState({ editor, selector: ({ editor }) => ({
    active: editor ? tools.map((tool) => tool.active(editor)) : [], table: editor ? tableAt(editor) : undefined,
    image: editor?.isActive('image') ?? false,
    picked: editor ? !!editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to).trim() : false,
    notes: editor ? notesAt(editor.state) : [],
  }) })
  useEffect(() => (editor && comments ? bindComments(editor, comments) : undefined), [editor, comments])
  const table = state?.table
  const images = useImageUpload(editor, projectId, rules)
  const notice = images.notice
  // 표 칸에는 이미지를 넣지 않는다
  useEffect(() => { paste.current = (files) => { if (!table && !disabled) images.pick(files, '붙여 넣은 이미지') } })

  return <div className={page ? undefined : styles.editor} data-disabled={disabled || undefined}>
    <div ref={toolbar} className={page ? memo.tools : styles.editorTools} role="toolbar" aria-label="마크다운 서식">
      {tools.map((tool, index) => <Fragment key={tool.label}>
        {page && index > 0 && tools[index - 1].group !== tool.group && <span className={memo.divider} aria-hidden="true" />}
        <Button variant="text" disabled={disabled || !editor}
          aria-pressed={state?.active[index] ?? false} onMouseDown={(event) => event.preventDefault()}
          onClick={() => editor && tool.run(editor)}>{tool.label}</Button>
      </Fragment>)}
      {page && <span className={memo.divider} aria-hidden="true" />}
      {/* 표 편집 도구는 도구 줄에 펼치지 않고 메뉴에 넣어 표 칸을 눌러도 본문이 밀리지 않게 한다 */}
      {editor && table
        ? <Menu label="표 편집" className={styles.tableMenu} onOpen={fitMenu} button={{ 'aria-pressed': true, disabled }}>
          {(close) => <TableMenu editor={editor} table={table} close={close} />}
        </Menu>
        : <Button variant="text" disabled={disabled || !editor} onMouseDown={(event) => event.preventDefault()}
          onClick={() => editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>표</Button>}
      {projectId && (state?.image
        ? <Button variant="text" aria-pressed disabled={disabled} onMouseDown={(event) => event.preventDefault()} onClick={() => {
          if (!editor) return
          const alt = window.prompt('이미지 설명을 입력해 주세요', editor.getAttributes('image').alt ?? '')?.trim()
          if (alt) editor.chain().focus().updateAttributes('image', { alt }).run()
        }}>이미지 설명</Button>
        : <Button variant="text" disabled={disabled || !editor || !!table} onMouseDown={(event) => event.preventDefault()}
          onClick={() => picker.current?.click()}>이미지</Button>)}
      {projectId && <input ref={picker} type="file" hidden multiple accept={rules.map((rule) => rule.mimeType).join(',') || 'image/*'}
        onChange={(event) => { images.pick(Array.from(event.target.files ?? [])); event.target.value = '' }} />}
      {notice && notice.state !== 'done' && <div className={styles.imageNotice} role={notice.state === 'sending' ? 'status' : 'alert'}>
        <p>{notice.state === 'sending'
          ? notice.names.length > 1 ? `이미지 ${notice.names.length}장을 올리는 중이에요` : `이미지를 올리는 중이에요 ${notice.names[0]}`
          : noticeText[notice.state]}</p>
        {notice.state === 'sending' ? <Button variant="text" onClick={images.cancel}>취소</Button> : <>
          {notice.state === 'failed' && <Button variant="text" onClick={images.retry}>다시 시도</Button>}
          <Button variant="text" onClick={images.close}>닫기</Button>
        </>}
      </div>}
      <p role="status" className={styles.visuallyHidden}>{notice?.state === 'done' ? '이미지를 넣었어요' : ''}</p>
    </div>
    {page
      // 종이 바깥 여백을 눌러도 본문 끝에서 이어 쓴다
      ? <div className={memo.canvas} onMouseDown={(event) => {
        if (!editor || editor.view.dom.contains(event.target as Node)) return
        event.preventDefault(); editor.commands.focus('end')
      }}><EditorContent editor={editor} /></div>
      : <EditorContent editor={editor} />}
    {/* 막대의 이벤트는 원래 이벤트를 감싼 객체로 와서 key를 원래 이벤트에서 읽는다 */}
    {editor && (onAsk || comments) && <BubbleMenu ref={bar} pluginKey={barKey} editor={editor} className={styles.selectionBar} role="toolbar" aria-label="고른 글"
      {...barProps} onKeyDown={(event) => { if (event.nativeEvent.key === 'Escape') dismiss(editor.view) }}>
      {state?.picked && onAsk && <Button variant="text" onClick={() => {
        // 창을 닫으면 스크롤하지 않고 초점만 돌려준 뒤 고른 글을 열 때와 같은 화면 높이에 둔다
        // 창이 열린 동안 위쪽 글이 늘거나 줄어도 고른 글을 따라간다
        const top = () => editor.view.coordsAtPos(editor.state.selection.from).top
        const before = top()
        onAsk(picked(editor), () => {
          if (editor.isDestroyed) return
          editor.view.focus()
          window.scrollTo(window.scrollX, window.scrollY + top() - before)
        })
      }}>AI에게 묻기</Button>}
      {state?.picked && comments && <Button variant="text" onClick={() => {
        const anchor = anchorOf(editor.state)
        if (anchor) comments.set({ draft: { anchor, back: () => { if (!editor.isDestroyed) editor.view.focus() } } })
      }}>노트 남기기</Button>}
      {comments && !!state?.notes.length && <Button variant="text" onClick={() => focusNote(state.notes[0])}>노트 보기</Button>}
    </BubbleMenu>}
  </div>
}
