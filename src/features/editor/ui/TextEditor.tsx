import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react'
import type { MutableRefObject } from 'react'
import { withText } from '../../../entities/presentation/schema.ts'
import type { TextElement, TextRange } from '../../../entities/presentation/schema.ts'
import { formatKey, restyle, segments, shifted, toggled } from '../../../entities/presentation/textRanges.ts'
import type { FormatToggle } from '../../../entities/presentation/textRanges.ts'
import { rangeStyle, textBlocks, textStyle } from '../../../entities/presentation/textStyle.ts'
import { TextBody } from '../../../entities/presentation/SlideRenderer.tsx'
import rendererStyles from '../../../entities/presentation/SlideRenderer.module.css'
import { zoomShortcut } from '../coords.ts'
import { fittedHeight } from '../textFit.ts'
import styles from './SlideStage.module.css'

type Content = TextElement['content']
type Mark = { start: number; end: number }
// 고른 글에 줄 서식. 고른 글이 없으면 거짓을 돌려줘 글상자 전체 서식으로 넘긴다
export type RangeChange = { toggle: FormatToggle } | { color: string }
export type RangeTarget = (change: RangeChange) => boolean

// 서버와 같은 상한이다
const maxLength = 2000
const keys: Record<string, FormatToggle> = { KeyB: 'bold', KeyI: 'italic', KeyU: 'underline' }

// 입력창의 글과 토막별 서식 열쇠. 끝에 둔 줄바꿈 자리 표시는 글이 아니다
function readDom(root: Node): [string, string][] {
  const runs: [string, string][] = []
  const push = (text: string, key: string) => {
    const last = runs.at(-1)
    if (!text) return
    if (last && last[1] === key) last[0] += text
    else runs.push([text, key])
  }
  const walk = (node: Node, key: string) => {
    node.childNodes.forEach((child, index) => {
      if (child.nodeType === Node.TEXT_NODE) return push(child.textContent ?? '', key)
      if (!(child instanceof HTMLElement)) return
      if (child.tagName === 'BR') return child.dataset.end === undefined && push('\n', key)
      // 브라우저가 줄을 블록으로 나눴으면 줄바꿈으로 읽는다
      if ((child.tagName === 'DIV' || child.tagName === 'P') && index > 0) push('\n', key)
      walk(child, child.dataset.format ?? key)
    })
  }
  walk(root, '')
  return runs
}

const textOf = (root: Node) => readDom(root).map(([text]) => text).join('')

// 토막의 서식 열쇠. 서식이 없으면 빈 문자열이다
function keyOf(range?: TextRange) {
  const key = range ? formatKey({ ...range, start: undefined, end: undefined }) : ''
  return key === '[]' ? '' : key
}

function modelRuns(content: Content): [string, string][] {
  return segments(content).filter(({ text }) => text).reduce<[string, string][]>((runs, { text, range }) => {
    const key = keyOf(range)
    const last = runs.at(-1)
    if (last && last[1] === key) last[0] += text
    else runs.push([text, key])
    return runs
  }, [])
}

// 서식 구간을 span으로 그린다. 끝의 br은 마지막 빈 줄에도 커서를 둘 수 있게 한다
function paint(box: HTMLElement, element: TextElement) {
  const nodes = segments(element.content).map(({ text, range }) => {
    const key = keyOf(range)
    if (!range || !key) return document.createTextNode(text)
    const span = document.createElement('span')
    span.dataset.format = key
    for (const [name, value] of Object.entries(rangeStyle(range, element.style.fontWeight))) {
      if (value !== undefined) span.style.setProperty(name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`), String(value))
    }
    span.textContent = text
    return span
  })
  const end = document.createElement('br')
  end.dataset.end = ''
  box.replaceChildren(...nodes, end)
}

// 글 위치를 입력창 안의 점으로 바꾼다. 경계에서는 앞 토막 끝에 둬 앞 서식을 이어 쓴다
function point(box: HTMLElement, position: number): [Node, number] {
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
  let at = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0
    if (position <= at + length) return [node, position - at]
    at += length
  }
  return [box, Math.max(0, box.childNodes.length - 1)]
}

function readMark(box: HTMLElement): Mark | undefined {
  const selection = document.getSelection()
  if (!selection?.rangeCount) return undefined
  const range = selection.getRangeAt(0)
  if (!box.contains(range.startContainer) || !box.contains(range.endContainer)) return undefined
  const before = (node: Node, offset: number) => {
    const head = document.createRange()
    head.selectNodeContents(box)
    head.setEnd(node, offset)
    return textOf(head.cloneContents()).length
  }
  return { start: before(range.startContainer, range.startOffset), end: before(range.endContainer, range.endOffset) }
}

function placeMark(box: HTMLElement, { start, end }: Mark) {
  const selection = document.getSelection()
  if (!selection) return
  const range = document.createRange()
  range.setStart(...point(box, start))
  range.setEnd(...point(box, end))
  selection.removeAllRanges()
  selection.addRange(range)
}

// 서식 구간을 그대로 보이며 글을 고치는 입력창. 글만 받고 한글 조합 중에는 다시 그리지 않는다
// 서식을 다시 그리면 브라우저의 되돌리기 기록이 맞지 않아 입력창 안의 되돌리기는 직접 기록한다
export function TextEditor({ element, readOnly, formatRef, onInput, onLimit, onDone }: {
  element: TextElement
  readOnly: boolean
  // 서식 막대가 고른 글에 서식을 주는 통로
  formatRef?: MutableRefObject<RangeTarget | null>
  onInput: (content: Content, composing: boolean) => void
  // 구간이 상한을 넘어 서식을 주지 못했을 때
  onLimit?: () => void
  // Esc로 끝냈으면 키보드로 이어서 조작할 수 있게 요소로 포커스를 돌려준다
  onDone: (escaped: boolean) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const composing = useRef(false)
  // 조합을 시작할 때의 글. 상한을 넘긴 조합을 되돌릴 때 쓴다
  const before = useRef<Content | undefined>(undefined)
  const escaped = useRef(false)
  const mark = useRef<Mark>({ start: element.content.text.length, end: element.content.text.length })
  // 다시 그린 뒤 놓을 커서
  const pending = useRef<Mark | undefined>(undefined)
  const history = useRef<{ past: (Mark & { content: Content })[]; future: (Mark & { content: Content })[]; last?: { kind: string; at: number } }>({ past: [], future: [] })
  const content = element.content

  const { x, y, width, height } = element.geometry
  const { list = 'none', verticalAlign = 'top' } = element.style
  const need = verticalAlign === 'top' ? undefined : fittedHeight(element)
  const pad = need === undefined ? 0 : Math.max(0, height - need) * (verticalAlign === 'middle' ? 0.5 : 1)
  const indent = list === 'none' ? undefined : textBlocks(element)[0].indent

  const current = () => (box.current && readMark(box.current)) ?? mark.current

  // 화면이 문서와 다를 때만 다시 그린다. 조합 중에는 입력기가 쓰는 글을 건드리지 않는다
  function sync(force = false) {
    const node = box.current
    if (!node || composing.current) return
    const focused = document.activeElement === node
    const shown = textOf(node)
    const seen = pending.current ?? (focused ? readMark(node) : undefined) ?? mark.current
    // 팀원이 글을 바꿨으면 커서를 바뀐 자리 뒤로 함께 옮긴다
    const next = pending.current || shown === content.text ? seen : { start: shifted(shown, content.text, seen.start), end: shifted(shown, content.text, seen.end) }
    pending.current = undefined
    if (force || JSON.stringify(readDom(node)) !== JSON.stringify(modelRuns(content))) paint(node, element)
    const length = content.text.length
    mark.current = { start: Math.min(next.start, length), end: Math.min(next.end, length) }
    if (focused) placeMark(node, mark.current)
  }

  useLayoutEffect(() => sync())

  // 새 기록을 남긴다. 이어 치는 글과 고르는 색은 1초 안이면 한 단계로 묶는다
  function remember(kind: string) {
    const log = history.current
    const now = Date.now()
    const joined = kind !== 'other' && log.last?.kind === kind && now - log.last.at < 1000
    if (!joined) log.past = [...log.past.slice(-99), { content, ...mark.current }]
    log.last = { kind, at: now }
    log.future = []
  }

  function travel(back: boolean) {
    const log = history.current
    const step = back ? log.past.pop() : log.future.pop()
    if (!step) return
    ;(back ? log.future : log.past).push({ content, ...current() })
    log.last = undefined
    pending.current = { start: step.start, end: step.end }
    onInput(step.content, false)
  }

  // 고른 자리를 글로 바꾼다. 붙여넣기와 줄바꿈이 쓴다
  function insert(text: string) {
    const { start, end } = current()
    const room = maxLength - (content.text.length - (end - start))
    const put = text.slice(0, Math.max(0, room))
    remember('other')
    pending.current = { start: start + put.length, end: start + put.length }
    onInput(withText(content, content.text.slice(0, start) + put + content.text.slice(end)), false)
  }

  function format(change: RangeChange): boolean {
    const { start, end } = current()
    if (start === end || readOnly) return false
    const ranges = 'toggle' in change ? toggled(content, start, end, change.toggle) : restyle(content, start, end, { color: change.color })
    if (!ranges) {
      onLimit?.()
      return true
    }
    remember('toggle' in change ? 'other' : 'color')
    pending.current = { start, end }
    onInput({ ...content, ranges }, false)
    return true
  }

  // 서식 막대가 늘 지금 글과 고른 자리를 쓰게 그릴 때마다 통로를 바꾼다
  useEffect(() => {
    if (!formatRef) return
    formatRef.current = format
    return () => {
      if (formatRef.current === format) formatRef.current = null
    }
  })

  // 메뉴의 되돌리기와 서식 명령도 입력창 기록으로 받는다
  const onBeforeInput = useEffectEvent((event: InputEvent) => {
    if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
      event.preventDefault()
      travel(event.inputType === 'historyUndo')
    } else if (event.inputType.startsWith('format')) event.preventDefault()
  })

  useEffect(() => {
    const node = box.current
    if (!node) return
    node.focus()
    placeMark(node, mark.current)
    const track = () => {
      const next = readMark(node)
      if (next) mark.current = next
    }
    const before = (event: InputEvent) => onBeforeInput(event)
    document.addEventListener('selectionchange', track)
    node.addEventListener('beforeinput', before)
    return () => {
      document.removeEventListener('selectionchange', track)
      node.removeEventListener('beforeinput', before)
    }
    // 처음 열 때만 포커스를 준다
  }, [])

  function read(composed: boolean) {
    const node = box.current
    if (!node) return
    const text = textOf(node)
    if (text === content.text) return
    if (text.length > maxLength && composed) return sync(true)
    if (composed) remember('type')
    onInput(withText(content, text), !composed)
  }

  return <>
    {/* 목록 표식은 입력창 밑에 같은 줄 배치로 깐다 */}
    {list !== 'none' && (
      <div className={rendererStyles.text} aria-hidden="true"
        style={{ left: x, top: y + pad, width, ...textStyle(element), textDecorationLine: undefined, pointerEvents: 'none' }}>
        <TextBody element={element} plain />
      </div>
    )}
    <div
      ref={box}
      className={styles.textEditor}
      style={{ left: x, top: y, width, height, ...textStyle(element), paddingTop: pad, paddingLeft: indent && `${indent}em` }}
      role="textbox"
      aria-multiline="true"
      aria-label="텍스트 편집"
      aria-readonly={readOnly}
      tabIndex={-1}
      contentEditable={readOnly ? 'false' : 'plaintext-only'}
      spellCheck={false}
      onInput={() => read(!composing.current)}
      onCompositionStart={() => {
        remember('type')
        before.current = content
        composing.current = true
      }}
      onCompositionEnd={() => {
        composing.current = false
        const text = box.current ? textOf(box.current) : content.text
        // 상한을 넘긴 조합은 조합 전 글로 되돌린다
        if (text.length > maxLength) {
          const back = before.current ?? content
          return back === content ? sync(true) : onInput(back, false)
        }
        // 마지막 조합 입력과 글이 같아도 조합이 끝났다고 알려 저장 대기 시간을 센다
        onInput(text === content.text ? content : withText(content, text), false)
      }}
      onPaste={(event) => {
        event.preventDefault()
        if (!readOnly) insert(event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n'))
      }}
      onDrop={(event) => event.preventDefault()}
      onBlur={(event) => {
        // 서식 막대로 옮겨 가면 고른 자리를 둔 채 편집을 이어 간다
        if (event.relatedTarget instanceof Element && event.relatedTarget.closest('[data-keep-editing]')) return
        onDone(escaped.current)
      }}
      onKeyDown={(event) => {
        const mod = (event.ctrlKey || event.metaKey) && !event.altKey
        const code = event.code || `Key${event.key.toUpperCase()}`
        // 입력 중의 키는 요소 조작으로 넘기지 않는다. 저장과 배율 단축키만 편집 화면이 받게 둔다
        if (!(mod && code === 'KeyS') && !zoomShortcut(event)) event.stopPropagation()
        if (event.nativeEvent.isComposing || event.keyCode === 229) return
        if (event.key === 'Escape') {
          escaped.current = true
          event.currentTarget.blur()
          return
        }
        if (readOnly) return
        if (event.key === 'Enter' && !mod) {
          event.preventDefault()
          return insert('\n')
        }
        if (mod && (code === 'KeyZ' || code === 'KeyY')) {
          event.preventDefault()
          return travel(code === 'KeyZ' && !event.shiftKey)
        }
        const toggle = mod && !event.shiftKey ? keys[code] : mod && event.shiftKey && code === 'KeyX' ? 'strike' : undefined
        if (toggle) {
          event.preventDefault()
          format({ toggle })
        }
      }}
      onPointerDown={(event) => event.stopPropagation()}
    />
  </>
}
