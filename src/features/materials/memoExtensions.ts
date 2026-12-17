import StarterKit from '@tiptap/starter-kit'
import { Markdown } from '@tiptap/markdown'
import { Placeholder } from '@tiptap/extensions'
import { TableKit } from '@tiptap/extension-table'
import Image from '@tiptap/extension-image'
import Paragraph from '@tiptap/extension-paragraph'
import Collaboration from '@tiptap/extension-collaboration'
import CollaborationCaret from '@tiptap/extension-collaboration-caret'
import type * as Y from 'yjs'
import type { Awareness } from 'y-protocols/awareness'
import { colorOf } from '../presence/viewers.ts'
import { isProjectImage } from './upload.ts'
import styles from './ui/Materials.module.css'

// id는 함께 편집 중인 팀원을 사람 단위로 구분할 때 쓴다
export type CaretUser = { id?: string; name: string; color: string }

// 팀원이 보낸 색은 쓰지 않고 사용자 ID로 이 화면에서 다시 정한다. ID가 없는 예전 화면은 #RRGGBB만 받는다
export function caretColor(user: { id?: unknown; color?: unknown }) {
  if (typeof user.id === 'string') return colorOf(user.id)
  return typeof user.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(user.color) ? user.color : '#868e96'
}

// 다른 팀원의 커서. 이름표를 커서 위에 붙인다
function caret(user: Record<string, string>) {
  const color = caretColor(user)
  const cursor = document.createElement('span')
  cursor.setAttribute('style', `position: relative; margin: 0 -1px; border-left: 2px solid ${color}; pointer-events: none; word-break: normal;`)
  const label = document.createElement('span')
  label.setAttribute('style', `position: absolute; bottom: 100%; left: -2px; padding: 1px 6px; border-radius: 4px 4px 4px 0; background: ${color}; color: #fff; font-size: 11px; font-weight: 600; line-height: 16px; white-space: nowrap; user-select: none;`)
  label.textContent = user.name
  cursor.append(label)
  return cursor
}

// 기본 단락은 혼자 있는 이미지를 단락 밖으로 꺼낸다. 메모 이미지는 단락 안의 인라인 노드라 그대로 단락 안에 둔다
// 그래야 조사 결과처럼 이미지 다음 줄에 출처 글이 붙어도 문서 구조가 깨지지 않는다
const MemoParagraph = Paragraph.extend({
  parseMarkdown(token, helpers) {
    return token.tokens?.length === 1 && token.tokens[0].type === 'image'
      ? helpers.createNode('paragraph', undefined, helpers.parseInline(token.tokens))
      : this.parent!(token, helpers)
  },
  // 문단 첫머리의 3. 이나 - 같은 글자가 다시 읽을 때 목록과 제목으로 바뀌지 않게 이스케이프한다. 꺾쇠는 원래 &gt;로 바뀐다
  renderMarkdown(node, helpers, context) {
    return this.parent!(node, helpers, context)
      .replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2').replace(/^(?:[-+](?=\s|$)|#(?=[\s#]|$))/, '\\$&')
  },
})

// 메모 이미지. 단락 안에 두고 화면에서는 한 줄을 차지하게 그린다. 마크다운으로는 ![설명](주소)로 저장한다
// 프로젝트 이미지 주소가 아니거나 열리지 않으면 같은 자리에 대체 블록을 그린다
const MemoImage = Image.extend({
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('span')
      dom.className = styles.memoImage
      const draw = (src: unknown, alt: string) => {
        const fallback = () => {
          const box = document.createElement('span')
          box.className = styles.imageFallback
          box.textContent = `이미지를 불러오지 못했어요 ${alt}`.trim()
          dom.replaceChildren(box)
        }
        if (!isProjectImage(src)) return fallback()
        const image = document.createElement('img')
        image.src = src
        image.alt = alt
        image.onerror = fallback
        dom.replaceChildren(image)
      }
      let current = node
      draw(node.attrs.src, node.attrs.alt ?? '')
      return {
        dom,
        update: (next) => {
          if (next.type !== current.type) return false
          if (next.attrs.src !== current.attrs.src || next.attrs.alt !== current.attrs.alt) draw(next.attrs.src, next.attrs.alt ?? '')
          current = next
          return true
        },
      }
    }
  },
}).configure({ inline: true })

// 본문 글자를 저장할 때 조사 인용 [숫자]는 이스케이프하지 않는다. 서버가 이 꼴로 문장의 출처를 찾는다
// 뒤에 ( 나 : 가 오면 링크나 참조 정의로 읽히니 그대로 둔다. 코드 안의 글자는 원래 이스케이프하지 않는다
const MemoMarkdown = Markdown.extend({
  onBeforeCreate(event) {
    this.parent?.(event)
    // ponytail: 비공개 함수를 감싼다. tiptap이 인용을 그대로 두는 옵션을 주면 바꾼다
    const manager = this.editor.markdown as unknown as { escapeMarkdownSyntax: (text: string) => string } | undefined
    if (!manager) return
    const escape = manager.escapeMarkdownSyntax.bind(manager)
    // 링크 없이 적은 주소 안의 밑줄과 물결은 그대로 둔다. 이스케이프하면 주소가 바뀌고 주소 안에서는 서식으로 읽히지 않는다
    manager.escapeMarkdownSyntax = (text) => escape(text).replace(/\\\[(\d+)\\\](?![(:])/g, '[$1]')
      .replace(/(?:https?:\/\/|www\.)[^\s<]+/g, (url) => url.replace(/\\([_~])/g, '$1'))
  },
})

// 메모 편집기의 확장. 공유 문서가 있으면 내용과 되돌리기를 공유 문서가 맡고, 커서 상태가 있으면 팀원 커서를 그린다
export function memoExtensions(doc?: Y.Doc, cursors?: { awareness: Awareness; user: CaretUser }) {
  return [StarterKit.configure({ paragraph: false, underline: false, link: { openOnClick: false, autolink: true }, ...(doc ? { undoRedo: false } : {}) }), MemoMarkdown,
    // 표는 마크다운 GFM 표로 저장한다. 칸 너비 조절은 마크다운에 남지 않아 끈다
    TableKit.configure({ table: { resizable: false } }),
    MemoParagraph, MemoImage,
    Placeholder.configure({ placeholder: '쓰는 대로 서식이 바로 적용돼요. 샵과 공백을 입력하면 제목이 돼요', emptyNodeClass: 'isEmpty' }),
    ...(doc ? [Collaboration.configure({ document: doc })] : []),
    ...(doc && cursors ? [CollaborationCaret.configure({
      provider: { awareness: cursors.awareness }, user: cursors.user, render: caret,
      selectionRender: (user: Record<string, string>) => ({ nodeName: 'span', style: `background-color: ${caretColor(user)}33`, 'data-user': user.name }),
    })] : [])]
}
