import {
  editorSnapshotSchema,
  elementChangeSchema,
  elementDeletedSchema,
  elementSaveResultSchema,
  presenceUpdatedSchema,
  slideListChangeSchema,
  slideUpdatedSchema,
} from '../../entities/presentation/schema.ts'
import type {
  Background,
  Element,
  ElementChange,
  ElementPatch,
  ElementSaveRequest,
  ElementSaveResult,
  Presentation,
  PresenceCursor,
  Slide,
  SlideListChange,
  TextElement,
} from '../../entities/presentation/schema.ts'
import { fittedHeight, grownGeometry } from './textFit.ts'
import { ApiError, TransportError } from '../../shared/api/client.ts'
import type { ApiClient } from '../../shared/api/client.ts'
import { eventEnvelopeSchema } from '../../shared/api/contract.ts'
import { emptySchema } from '../../entities/session/model.ts'
import { StreamRejectedError, openEventStream } from './sse.ts'
import { lendProjectEvents } from '../presence/projectEvents.ts'
import type { SseMessage } from './sse.ts'

export const elementLimit = 200
export const tooManyElements = '슬라이드에 요소가 너무 많아요. 요소를 지운 뒤 다시 시도해 주세요'
export const slidesChanged = '다른 팀원이 슬라이드 목록을 바꿔 최신 순서로 맞췄어요. 다시 시도해 주세요'
export const lastSlide = '마지막 남은 슬라이드는 지울 수 없어요'
const exportTimeoutMs = 120_000
export const unsavedEdits = '저장하지 못했거나 다른 팀원과 겹친 수정이 있어요. 수정을 확인한 뒤 다시 시도해 주세요'

// 편집 세션. 서버 확인본과 아직 보내지 못한 로컬 입력을 따로 들고
// 저장 큐, 이력 묶음, 실시간 이벤트 반영을 한곳에서 처리한다
// 미전송 입력은 현재 탭 메모리에만 둔다

export type SaveStatus = 'clean' | 'dirty' | 'saving' | 'saved' | 'failed' | 'conflict'

export type ElementView = {
  status: SaveStatus
  // 충돌했을 때 내 입력과 함께 보여 줄 서버 최신 내용
  serverLatest?: Element
}

export type SessionState = {
  connection: 'connecting' | 'online' | 'offline'
  // 로그인이 끝났거나 프로젝트에 접근할 수 없어 세션을 멈춘 이유. 다시 연결하지 않는다
  rejected?: ApiError | StreamRejectedError
  // 스냅샷을 한 번이라도 읽었는지. 읽었는데 view가 없으면 아직 문서를 만들기 전이다
  loaded: boolean
  // 서버 확인본 위에 미전송 입력을 얹은 화면용 문서
  view?: Presentation
  // 아직 서버가 확인하지 않은 입력이나 요청이 있는지
  pending: boolean
  memberCount: number
  // 팀원 이름. 다른 팀원의 커서 이름표에 쓴다
  memberNames: Record<string, string>
  // 나를 뺀 팀원의 커서. 연결이 끊기면 비운다
  cursors: PresenceCursor[]
  elements: Record<string, ElementView>
  // 슬라이드 배경을 저장하는 중이거나 저장하지 못한 슬라이드
  backgrounds: Record<string, 'saving' | 'failed'>
  stats: { duplicateEvents: number; staleEvents: number; snapshots: number }
}

type Timer = ReturnType<typeof setTimeout>

// 보낸 요청 한 건. 응답이 불확실하면 이 값을 그대로 다시 보낸다
type Flight = { key: string; body: ElementSaveRequest; seq: number; attempt: number }

// 검토 이력 한 건으로 묶이는 연속 편집
// lastAckAt은 이 묶음의 저장을 서버가 마지막으로 확인해 준 시각이다
type Group = { id: string; openedAt: number; saved: boolean; closing: boolean; lastAckAt?: number }

type Entry = {
  status: SaveStatus
  draft?: ElementPatch
  // 입력이 생길 때마다 올라가는 순번. 응답이 어느 입력까지 담았는지 가린다
  seq: number
  composing: boolean
  flight?: Flight
  group?: Group
  saveTimer?: Timer
  retryTimer?: Timer
  serverLatest?: Element
  // 내 요청 결과가 정해질 때까지 미뤄 둔 서버 변경
  deferred?: Element
}

// 실행 취소 한 단계. 수정은 바꾸기 전과 뒤의 항목 값을, 추가와 삭제는 요소 전체를 든다
type Single =
  | { kind: 'edit'; id: string; before: ElementPatch; after: ElementPatch }
  | { kind: 'create' | 'delete'; element: Element; retry?: AddAttempt }
  | { kind: 'background'; slideId: string; before?: Background; after?: Background }
// 여러 요소를 한 번에 바꾼 동작은 묶어서 한 단계로 되돌린다
type Op = Single | { kind: 'batch'; ops: Single[] }
const bundle = (ops: Single[]): Op => (ops.length === 1 ? ops[0] : { kind: 'batch', ops })
const flat = (op: Op): Single[] => (op.kind === 'batch' ? op.ops : [op])

// 요소 추가 요청 한 건의 식별자들. 결과가 불확실하면 같은 값으로 다시 보낸다
type AddAttempt = { id: string; key: string; mutationId: string }
const newAttempt = (): AddAttempt => ({ id: crypto.randomUUID(), key: crypto.randomUUID(), mutationId: crypto.randomUUID() })

// 모르는 요소는 원래 종류(kind)를 함께 들고 있다
export type InsertElement = {
  [Kind in Element['type']]: Omit<Extract<Element, { type: Kind }>, 'id' | 'slideId' | 'version' | 'deletedAt'>
}[Element['type']]

const historyLimit = 100

// 계약에 따라 보낸 항목은 통째로 교체된다
export function applyPatch(element: Element, patch: ElementPatch): Element {
  return { ...element, ...patch } as Element
}

export type EditorSession = ReturnType<typeof createEditorSession>

export function createEditorSession(options: {
  client: ApiClient
  // 이벤트 스트림 연결에 쓰는 fetch
  fetchImpl: typeof fetch
  projectId: string
  // 텍스트 저장 대기 시간. 설계 제안값 600ms
  saveDelayMs?: number
  // 이력 묶음을 닫는 무입력 시간과 최대 시간
  groupIdleMs?: number
  groupMaxMs?: number
  retryDelaysMs?: number[]
  requestTimeoutMs?: number
  onLog?: (message: string) => void
  // 글상자 글 높이를 잰다. 기본은 화면과 같은 글꼴로 DOM에서 잰다
  fitText?: (element: TextElement) => number | undefined
}) {
  const { client, fetchImpl, projectId } = options
  const fitText = options.fitText ?? fittedHeight
  const saveDelayMs = options.saveDelayMs ?? 600
  const groupIdleMs = options.groupIdleMs ?? 2000
  const groupMaxMs = options.groupMaxMs ?? 30000
  const retryDelaysMs = options.retryDelaysMs ?? [1000, 2000, 4000]
  // 이보다 오래 이어진 구독이 정상 종료되면 서버의 정기 종료로 본다
  const stableStreamMs = 5000
  const requestTimeoutMs = options.requestTimeoutMs ?? 10000
  const log = options.onLog ?? (() => {})

  let doc: Presentation | undefined
  const entries = new Map<string, Entry>()
  let connection: SessionState['connection'] = 'connecting'
  let lastEventId: string | undefined
  // 이벤트 스트림으로 확인한 문서 버전. 건너뛰면 놓친 이벤트가 있다고 본다
  let streamVersion = 0
  const seenEvents = new Set<string>()
  const stats = { duplicateEvents: 0, staleEvents: 0, snapshots: 0 }
  let stream: AbortController | undefined
  let reconnectTimer: Timer | undefined
  let reconnectAttempt = 0
  let running = false
  // 접속자 표시와 메모가 이 연결을 같이 쓴다. 탭마다 이벤트 연결을 하나만 연다
  let shared: ReturnType<typeof lendProjectEvents> | undefined
  let snapshotting: Promise<void> | undefined
  let rejected: SessionState['rejected']
  let loaded = false
  let memberCount = 0
  let memberNames: Record<string, string> = {}
  let cursors: PresenceCursor[] = []
  // 스냅샷을 다시 읽으라는 신호를 받아 기다리지 않고 바로 다시 연결한다
  let resyncNow = false
  // 연달아 받은 다시 동기화 신호 수. 충분히 이어진 연결이 있으면 비운다
  let resyncStreak = 0
  let state: SessionState = {
    connection,
    loaded,
    pending: false,
    memberCount,
    memberNames,
    cursors,
    elements: {},
    backgrounds: {},
    stats: { ...stats },
  }
  const listeners = new Set<() => void>()
  // 내 편집의 실행 취소 기록. 현재 탭에만 둔다
  const undoStack: Op[] = []
  const redoStack: Op[] = []
  // 편집을 끝내기 전까지 바뀐 항목의 처음 값
  const before = new Map<string, Record<string, unknown>>()
  // 함께 바꾼 요소들. 그중 하나의 편집을 끝내면 모두 한 단계로 남긴다
  const together = new Map<string, Set<string>>()
  // 글에 맞춰 높이를 늘리기 전의 높이. 편집을 끝낼 때까지 이 아래로는 줄이지 않는다
  const autoBase = new Map<string, number>()
  // 슬라이드 배경. 화면에는 바로 보이고 잠시 뒤 마지막 값만 보낸다
  // dirty는 아직 보내지 않은 값이 있다는 뜻이고 server와 version은 가장 최근에 안 서버 배경과 그 슬라이드 버전이다
  const backgrounds = new Map<string, { timer?: Timer; dirty: boolean; busy: boolean; failed: boolean; version: number; server?: Background }>()
  // 배경 편집을 끝내기 전의 처음 값
  const backgroundBefore = new Map<string, Background | undefined>()
  // 여러 요소를 한 번에 바꾸는 동안에는 화면을 한 번만 갱신한다
  let quiet = false
  let replaying = false
  let stepping = false
  let redoCleared = 0
  // 요소를 추가한 순번. 그보다 먼저 읽기 시작한 스냅샷에 없는 요소를 지운 것으로 보지 않는다
  let addSeq = 0
  const addedAt = new Map<string, number>()

  function publish() {
    if (quiet) return
    const elements: Record<string, ElementView> = {}
    let view: Presentation | undefined
    if (doc) {
      // ponytail: 바뀔 때마다 문서 전체를 복사한다. 요소가 많아지면 요소별 구독으로 바꾼다
      view = structuredClone(doc)
      for (const slide of view.slides) {
        slide.elements = slide.elements.map((element) => {
          const entry = entries.get(element.id)
          elements[element.id] = {
            status: entry?.status ?? 'clean',
            serverLatest: entry?.serverLatest,
          }
          return entry?.draft ? applyPatch(element, entry.draft) : element
        })
      }
    }
    state = {
      connection,
      rejected,
      loaded,
      view,
      pending: hasPending(),
      memberCount,
      memberNames,
      cursors,
      elements,
      backgrounds: Object.fromEntries([...backgrounds].flatMap(([id, entry]): [string, 'saving' | 'failed'][] =>
        entry.failed ? [[id, 'failed']] : entry.dirty || entry.busy ? [[id, 'saving']] : [])),
      stats: { ...stats },
    }
    for (const listener of listeners) listener()
  }

  function entryOf(elementId: string): Entry {
    let entry = entries.get(elementId)
    if (!entry) {
      entry = { status: 'clean', seq: 0, composing: false }
      entries.set(elementId, entry)
    }
    return entry
  }

  function find(elementId: string) {
    for (const slide of doc?.slides ?? []) {
      const index = slide.elements.findIndex((element) => element.id === elementId)
      if (index >= 0) return { slide, index, element: slide.elements[index] }
    }
    return undefined
  }

  function locate(elementId: string) {
    const found = find(elementId)
    if (!found) throw new Error(`요소를 찾을 수 없습니다 ${elementId}`)
    return found
  }

  function newGroup(): Group {
    return { id: crypto.randomUUID(), openedAt: Date.now(), saved: false, closing: false }
  }

  function dropGroup(entry: Entry) {
    entry.group = undefined
  }

  // 서버는 2초 동안 저장이 없으면 묶음을 닫는다. 시간에 따른 종료는 서버가 판단하므로
  // 클라이언트는 닫는 요청을 보내지 않고, 닫혔을 묶음을 다시 쓰지 않도록 여기서 가려낸다
  function isExpired(group: Group) {
    return group.lastAckAt !== undefined && Date.now() - group.lastAckAt >= groupIdleMs
  }

  // 입력 반영

  function edit(
    elementId: string,
    patch: ElementPatch,
    input: { composing?: boolean } = {},
  ): boolean {
    // 연결이 끊긴 동안과 충돌을 해결하기 전에는 새 편집을 받지 않는다
    if (!doc || connection !== 'online') return false
    // 다른 팀원이 슬라이드를 지워 요소가 사라졌으면 늦게 온 입력을 받지 않는다
    if (!find(elementId)) return false
    const entry = entryOf(elementId)
    if (entry.status === 'conflict') return false

    if (!replaying) {
      patch = grown(elementId, viewOf(elementId), patch)
      const current = viewOf(elementId) as Record<string, unknown>
      const saved = before.get(elementId) ?? {}
      for (const key of Object.keys(patch)) if (!(key in saved)) saved[key] = structuredClone(current[key])
      before.set(elementId, saved)
    }
    entry.draft = { ...entry.draft, ...patch }
    entry.seq += 1
    entry.composing = input.composing ?? false
    // 실패로 멈춘 요청은 같은 키로 다시 보낸다. 새 입력은 그 응답 뒤에 이어서 보낸다
    if (entry.status === 'failed' && entry.flight) retry(elementId)
    else entry.status = entry.flight ? 'saving' : 'dirty'

    // 한글 조합 중에는 저장을 예약하지 않는다. 조합이 끝난 입력부터 대기 시간을 센다
    clearTimeout(entry.saveTimer)
    entry.saveTimer = entry.composing
      ? undefined
      : setTimeout(() => {
          entry.saveTimer = undefined
          send(elementId)
        }, saveDelayMs)

    publish()
    return true
  }

  // 글, 서식, 너비를 바꿔 글이 상자를 넘으면 같은 수정에 높이를 더해 되돌리기 한 단계로 묶는다
  // 열기만 했을 때나 다른 팀원의 수정에는 재지 않는다
  function grown(elementId: string, current: Element, patch: ElementPatch): ElementPatch {
    if (current.type !== 'text') return patch
    const next = applyPatch(current, patch) as TextElement
    // 사용자가 정한 높이가 새 기준이다
    if (next.geometry.height !== current.geometry.height) autoBase.delete(elementId)
    const touched = JSON.stringify(next.content) !== JSON.stringify(current.content) || next.geometry.width !== current.geometry.width ||
      JSON.stringify(next.style) !== JSON.stringify(current.style)
    if (!touched) return patch
    const need = fitText(next)
    if (need === undefined) return patch
    // 편집을 끝내기 전에는 늘린 만큼만 다시 줄일 수 있다. 너비를 한 자씩 입력하는 동안 커진 높이가 남지 않는다
    const base = autoBase.get(elementId) ?? next.geometry.height
    const height = Math.max(base, need)
    if (height === next.geometry.height) return patch
    if (height > base) autoBase.set(elementId, base)
    else autoBase.delete(elementId)
    return { ...patch, geometry: grownGeometry(next, height) }
  }

  // 여러 요소를 한 번에 바꾼다. 받지 않는 요소는 건너뛰고 하나라도 바꿨으면 true를 돌려준다
  function editMany(changes: { id: string; patch: ElementPatch }[]): boolean {
    quiet = true
    let applied: string[]
    try {
      applied = changes.filter(({ id, patch }) => edit(id, patch)).map(({ id }) => id)
    } finally {
      quiet = false
    }
    if (applied.length > 1 && !replaying) {
      const linked = new Set(applied.flatMap((id) => [...(together.get(id) ?? [id])]))
      for (const id of linked) together.set(id, linked)
    }
    publish()
    return applied.length > 0
  }

  // 포커스를 잃거나 선택이 다른 요소로 옮겨 가면 남은 입력을 바로 저장하고 묶음을 닫는다
  function endEdit(elementId: string) {
    autoBase.delete(elementId)
    record(elementId)
    const entry = entries.get(elementId)
    if (!entry) return
    entry.composing = false
    // 충돌 해결 뒤 다시 열어 둔 입력처럼 묶음 없이 남은 입력도 여기서 저장한다
    if (entry.draft && entry.status !== 'conflict') entry.group ??= newGroup()
    closeGroup(elementId)
    publish()
  }

  // 화면을 떠나기 전에 남은 입력을 바로 보낸다. 보내지 못하고 남는 입력이 있으면 true를 돌려준다
  // 이미 보낸 요청은 화면을 떠나도 서버에 반영되므로 남는 입력으로 세지 않는다
  function flush(): boolean {
    for (const [elementId, entry] of entries) if (entry.draft) endEdit(elementId)
    for (const [slideId, entry] of backgrounds) {
      endBackground(slideId)
      if (entry.timer) void sendBackground(slideId)
      // 보내는 중이라 차례를 기다리는 값, 실패한 값, 연결이 끊긴 채 보내는 값은 남는 입력이다
      if (entry.dirty || entry.failed || (connection !== 'online' && entry.busy)) return true
    }
    // 아직 보내지 못하고 차례를 기다리는 추가나 삭제가 있으면 떠나기 전에 알린다
    if (waiting > 0) return true
    return [...entries.values()].some(
      (entry) =>
        entry.status === 'conflict' ||
        entry.status === 'failed' ||
        (connection !== 'online' && Boolean(entry.draft || entry.flight)) ||
        (entry.draft !== undefined && entry.flight?.seq !== entry.seq),
    )
  }

  // 남은 입력을 모두 보내고 저장이 끝날 때까지 기다린다. 저장하지 못한 요소가 있거나 연결이 끊기면 거절한다
  function saveAll(signal?: AbortSignal): Promise<void> {
    flush()
    return new Promise((resolve, reject) => {
      const finish = (error?: unknown) => {
        listeners.delete(check)
        signal?.removeEventListener('abort', check)
        if (error) reject(error)
        else resolve()
      }
      function check() {
        if (signal?.aborted) return finish(signal.reason)
        if ([...entries.values()].some((entry) => entry.status === 'failed' || entry.status === 'conflict') ||
          [...backgrounds.values()].some((entry) => entry.failed)) {
          return finish(new Error(unsavedEdits))
        }
        if (connection !== 'online') return finish(new Error('연결이 복구된 뒤 다시 시도해 주세요'))
        if (!hasPending()) finish()
      }
      listeners.add(check)
      signal?.addEventListener('abort', check)
      check()
    })
  }

  // 수정을 모두 저장한 뒤 발표 파일을 받는다. 큰 발표는 만드는 데 오래 걸려 제한 시간을 길게 둔다
  async function exportFile(format: 'pptx' | 'pdf', signal?: AbortSignal) {
    await saveAll(signal)
    const current = requireOnline()
    return client.download(`/presentations/${current.id}/export?format=${format}`, { signal, timeoutMs: exportTimeoutMs })
  }

  // 화면에 보이는 요소. 서버 확인본 위에 아직 보내지 못한 입력을 얹는다
  function viewOf(elementId: string): Element {
    const element = locate(elementId).element
    const draft = entries.get(elementId)?.draft
    return draft ? applyPatch(element, draft) : element
  }

  // 실행 취소 기록

  // at은 요청을 시작할 때의 기록 위치. 기다리는 사이 쌓인 편집보다 앞에 둔다
  function push(op: Op, at = undoStack.length) {
    undoStack.splice(Math.min(at, undoStack.length), 0, op)
    if (undoStack.length > historyLimit) undoStack.shift()
    redoStack.length = 0
    redoCleared += 1
  }

  // 요청을 기다리는 사이 새 편집이 기록돼도 원래 자리에 넣는다
  // 새 편집으로 다시 실행 기록이 비워졌으면 그 기록에는 넣지 않는다
  function place(stack: Op[], at: number, op: Op, cleared: number) {
    if (stack === redoStack && redoCleared !== cleared) return
    stack.splice(Math.min(at, stack.length), 0, op)
  }

  // 편집을 끝낼 때 처음 값과 지금 값을 한 단계로 남긴다. 함께 바꾼 요소도 같은 단계에 담는다
  function record(elementId: string) {
    const ids = [...(together.get(elementId) ?? [elementId])]
    const ops = ids.flatMap((id) => {
      together.delete(id)
      const op = take(id)
      return op ? [op] : []
    })
    if (ops.length > 0) push(bundle(ops))
  }

  function take(elementId: string): Single | undefined {
    const saved = before.get(elementId)
    if (!saved) return undefined
    before.delete(elementId)
    if (!find(elementId)) return undefined
    const current = viewOf(elementId) as Record<string, unknown>
    const after = Object.fromEntries(Object.keys(saved).map((key) => [key, structuredClone(current[key])]))
    if (JSON.stringify(after) === JSON.stringify(saved)) return undefined
    return { kind: 'edit', id: elementId, before: saved as ElementPatch, after: after as ElementPatch }
  }

  // 지운 요소를 되살리면 새 식별자를 받는다. 남은 기록이 새 요소를 가리키게 한다
  function remap(from: string, to: Element) {
    for (const op of [...undoStack, ...redoStack].flatMap(flat)) {
      if (op.kind === 'edit' && op.id === from) op.id = to.id
      if ((op.kind === 'create' || op.kind === 'delete') && op.element.id === from) op.element = { ...op.element, id: to.id }
    }
  }

  async function step(from: Op[], to: Op[], forward: boolean): Promise<boolean> {
    if (stepping || !doc || connection !== 'online') return false
    recordAll()
    const op = from.pop()
    if (!op) return false
    const fromAt = from.length
    const toAt = to.length
    const cleared = redoCleared
    stepping = true
    const items = flat(op)
    const done = new Set<Single>()
    const gone = new Set<Single>()
    let failure: { error: unknown; item: Single } | undefined
    try {
      // 되돌릴 때는 한 순서의 반대로 처리한다
      for (const item of forward ? items : [...items].reverse()) {
        try {
          const result = await apply(item, forward)
          if (result === 'done') done.add(item)
          if (result === 'gone') gone.add(item)
        } catch (error) {
          failure = { error, item }
          break
        }
      }
      // 기다리는 사이 다른 팀원이 슬라이드를 지웠으면 그 슬라이드의 기록은 어느 쪽에도 남기지 않는다
      const live = (item: Single) => item.kind === 'edit'
        ? find(item.id) !== undefined
        : doc?.slides.some((slide) => slide.id === (item.kind === 'background' ? item.slideId : item.element.slideId)) === true
      // 적용하지 못한 것은 남겨 다시 시도할 수 있게 하고 적용한 것만 반대쪽 기록으로 옮긴다
      const left = items.filter((item) => !done.has(item) && !gone.has(item) && live(item))
      const moved = items.filter((item) => done.has(item) && live(item))
      if (left.length > 0) place(from, fromAt, bundle(left), cleared)
      if (moved.length > 0) place(to, toAt, bundle(moved), cleared)
      if (failure && live(failure.item)) throw failure.error
      return done.size > 0
    } finally {
      stepping = false
      publish()
    }
  }

  // 한 단계 안의 요소 하나를 되돌리거나 다시 한다
  // 지워진 요소의 수정은 gone, 충돌이나 연결 끊김으로 지금 적용하지 못한 수정은 blocked다
  async function apply(op: Single, forward: boolean): Promise<'done' | 'blocked' | 'gone'> {
    if (op.kind === 'background') {
      replaying = true
      setBackground(op.slideId, forward ? op.after : op.before)
      replaying = false
      return 'done'
    }
    if (op.kind === 'edit') {
      const target = find(op.id)
      if (!target || target.element.deletedAt) return 'gone'
      replaying = true
      const applied = edit(op.id, forward ? op.after : op.before)
      replaying = false
      if (!applied) return 'blocked'
      endEdit(op.id)
      return 'done'
    }
    try {
      if ((op.kind === 'create') !== forward) {
        // 추가를 되돌리거나 삭제를 다시 한다
        await remove(op.element.id)
      } else {
        op.retry ??= newAttempt()
        const created = await add(op.element.slideId, op.element, op.retry)
        op.retry = undefined
        remap(op.element.id, created)
        op.element = created
      }
      return 'done'
    } catch (error) {
      // 서버가 거절한 추가는 새 요청으로, 결과를 모르는 추가는 같은 요청으로 다시 보낸다
      if (error instanceof ApiError && error.status < 500) op.retry = undefined
      throw error
    }
  }

  // 요소 추가와 삭제

  function insert(element: Element) {
    if (find(element.id)) return
    const slide = doc?.slides.find((candidate) => candidate.id === element.slideId)
    if (!slide) return
    slide.elements.push(element)
    slide.elementIds.push(element.id)
  }

  function markDeleted(elementId: string, version: number, deletedAt: string) {
    const found = find(elementId)
    if (!found || found.element.deletedAt) return
    found.slide.elements[found.index] = { ...found.element, version: Math.max(version, found.element.version), deletedAt }
    const entry = entries.get(elementId)
    clearTimeout(entry?.saveTimer)
    clearTimeout(entry?.retryTimer)
    entries.delete(elementId)
    before.delete(elementId)
    together.delete(elementId)
  }

  function requireOnline() {
    if (!doc || connection !== 'online') throw new Error('연결이 복구된 뒤 다시 시도해 주세요')
    return doc
  }

  // 같은 내용으로 새 요소를 만든다
  async function add(slideId: string, source: InsertElement, attempt = newAttempt()): Promise<Element> {
    const current = requireOnline()
    // 이미지의 받기 주소와 근거 자료는 보내도 서버가 정한 값을 쓴다
    const { geometry, content, style } = source
    const type = source.type === 'unknown' ? source.kind : source.type
    const request = () =>
      client.request(`/slides/${slideId}/elements`, elementSaveResultSchema, {
        method: 'POST',
        body: {
          generation: current.generation,
          clientMutationId: attempt.mutationId,
          element: { id: attempt.id, type, geometry, content, style },
        },
        idempotencyKey: attempt.key,
        timeoutMs: requestTimeoutMs,
      })
    // 응답을 잃으면 같은 키로 한 번 더 보내 중복 없이 결과를 받는다
    const result = await request().catch((error: unknown) => {
      if (error instanceof TransportError) return request()
      throw error
    })
    addedAt.set(result.resource.id, (addSeq += 1))
    insert(result.resource)
    bumpVersions(result.resource.id, result)
    // 추가 요청에는 출처를 담을 수 없어 이어지는 수정으로 원래 출처를 붙인다
    if (source.sourceRefs.length > 0) {
      replaying = true
      edit(result.resource.id, { sourceRefs: source.sourceRefs })
      replaying = false
      endEdit(result.resource.id)
    }
    publish()
    return viewOf(result.resource.id)
  }

  async function remove(elementId: string) {
    const current = requireOnline()
    const entry = entries.get(elementId)
    if (entry?.flight || entry?.status === 'conflict') throw new Error('저장이 끝난 뒤 다시 시도해 주세요')
    const { slide, element } = locate(elementId)
    // 지우는 동안 남은 입력을 보내지 않는다. 실패하면 이어서 보낸다
    clearTimeout(entry?.saveTimer)
    if (entry) entry.saveTimer = undefined
    const key = crypto.randomUUID()
    const body = { generation: current.generation, baseVersion: element.version, clientMutationId: crypto.randomUUID() }
    const request = () =>
      client.request(`/slides/${slide.id}/elements/${elementId}`, elementDeletedSchema, {
        method: 'DELETE',
        body,
        idempotencyKey: key,
        timeoutMs: requestTimeoutMs,
      })
    try {
      // 응답을 잃으면 같은 키로 한 번 더 물어 결과를 확인한다
      const result = await request().catch((error: unknown) => {
        if (error instanceof TransportError) return request()
        throw error
      })
      // 기다리는 사이 슬라이드째 지워졌으면 더 맞출 것이 없다
      if (!find(elementId)) return
      bumpVersions(elementId, result)
      markDeleted(elementId, result.tombstone.version, result.tombstone.deletedAt)
    } catch (error) {
      // 삭제 이벤트로 이미 지워진 것을 확인했거나 슬라이드째 지워졌으면 성공으로 본다
      const found = find(elementId)
      if (!found || found.element.deletedAt) return
      if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') resync()
      if (entry?.draft) send(elementId)
      throw error
    } finally {
      publish()
    }
  }

  // 사용자가 직접 한 추가와 삭제. 실행 취소 기록에 남긴다
  // 아직 끝내지 않은 편집을 먼저 기록해 되돌리는 순서를 지킨다
  function recordAll() {
    for (const elementId of [...before.keys()]) record(elementId)
    for (const slideId of [...backgroundBefore.keys()]) endBackground(slideId)
  }

  // 추가, 삭제, 되돌리기는 한 번에 하나씩 처리해 기록 순서를 요청 순서와 같게 한다
  let queue: Promise<unknown> = Promise.resolve()
  // 차례를 기다리는 작업과 처리 중인 작업 수. 화면을 떠날 때 미저장으로 본다
  let waiting = 0
  let working = 0
  function serial<T>(work: () => Promise<T>): Promise<T> {
    waiting += 1
    publish()
    const run = queue.then(() => {
      waiting -= 1
      working += 1
      return work()
    }).finally(() => {
      working -= 1
      publish()
    })
    queue = run.catch(() => {})
    return run
  }

  // source가 함수면 차례가 왔을 때의 슬라이드를 보고 놓을 자리를 정한다. 연달아 추가해도 겹치지 않는다
  // 요소 수는 서버와 같이 슬라이드마다 200개까지다. 넘으면 보내지 않고, 서버가 거절해도 같은 이유로 알린다
  function createElement(slideId: string, source: InsertElement | ((slide: Slide) => InsertElement)): Promise<Element> {
    return createElements(slideId, typeof source === 'function' ? (slide) => [source(slide)] : [source]).then(([created]) => created)
  }

  // 여러 요소를 차례로 만들고 한 단계로 되돌리게 남긴다. 중간에 실패하면 만든 것까지만 남긴다
  function createElements(slideId: string, source: InsertElement[] | ((slide: Slide) => InsertElement[])): Promise<Element[]> {
    return serial(async () => {
      recordAll()
      const at = undoStack.length
      const slide = doc?.slides.find((candidate) => candidate.id === slideId)
      if (!slide) throw new Error('슬라이드를 찾을 수 없어요')
      const shown = { ...slide, elements: slide.elements.map((element) => viewOf(element.id)) }
      const sources = typeof source === 'function' ? source(shown) : source
      if (shown.elements.filter((element) => !element.deletedAt).length + sources.length > elementLimit) throw new Error(tooManyElements)
      const created: Element[] = []
      try {
        for (const item of sources) {
          created.push(await add(slideId, item).catch((reason: unknown) => {
            throw reason instanceof ApiError && reason.fieldErrors.some((field) => field.code === 'LIMIT_EXCEEDED') ? new Error(tooManyElements) : reason
          }))
        }
      } finally {
        if (created.length > 0) push(bundle(created.map((element) => ({ kind: 'create' as const, element }))), at)
      }
      return created
    })
  }

  // 같은 요소를 지우는 중이면 새로 보내지 않고 그 결과를 기다린다
  const deleting = new Map<string, Promise<void>>()
  // 지우는 중인 요소는 자동 저장과 편집 종료 저장을 보내지 않는다
  const held = new Set<string>()

  // 지우는 동안 대상의 저장을 미루고, 끝나면 지우지 못한 요소만 남은 저장을 이어 간다
  async function holding(ids: string[], work: () => Promise<void>) {
    for (const id of ids) held.add(id)
    try {
      await work()
    } finally {
      for (const id of ids) {
        held.delete(id)
        if (entries.has(id) && !find(id)?.element.deletedAt) settle(id)
      }
    }
  }

  function deleteElement(elementId: string): Promise<void> {
    const running = deleting.get(elementId)
    if (running) return running
    if (find(elementId)?.element.deletedAt) return Promise.resolve()
    const work = serial(async () => {
      if (find(elementId)?.element.deletedAt) return
      recordAll()
      const shown = viewOf(elementId)
      const at = undoStack.length
      await holding([elementId], () => remove(elementId))
      push({ kind: 'delete', element: shown }, at)
    }).finally(() => deleting.delete(elementId))
    deleting.set(elementId, work)
    return work
  }

  // 여러 요소를 차례로 지우고 한 단계로 되돌리게 남긴다
  // 저장 중이거나 충돌한 요소가 있으면 하나도 지우지 않는다. 중간에 실패하면 지운 것까지만 남긴다
  function deleteElements(ids: string[]): Promise<void> {
    if (ids.length === 1) return deleteElement(ids[0])
    return serial(async () => {
      const targets = ids.filter((id) => find(id) && !find(id)?.element.deletedAt)
      if (targets.some((id) => entries.get(id)?.flight || entries.get(id)?.status === 'conflict')) {
        throw new Error('저장이 끝난 뒤 다시 시도해 주세요')
      }
      recordAll()
      const at = undoStack.length
      const removed: Single[] = []
      // 앞 요소의 삭제 응답을 기다리는 동안 뒤 요소의 저장이 나가 삭제가 막히지 않게 모두 미룬다
      await holding(targets, async () => {
        try {
          for (const id of targets) {
            if (find(id)?.element.deletedAt) continue
            const shown = viewOf(id)
            await remove(id)
            removed.push({ kind: 'delete', element: shown })
          }
        } finally {
          if (removed.length > 0) push(bundle(removed), at)
        }
      })
    })
  }

  // 슬라이드 목록

  // 지운 슬라이드의 요소 저장과 되돌리기 기록을 함께 버린다
  function dropSlide(slideId: string) {
    const slide = doc?.slides.find((candidate) => candidate.id === slideId)
    if (!doc || !slide) return
    const ids = new Set(slide.elements.map((element) => element.id))
    for (const id of ids) {
      const entry = entries.get(id)
      clearTimeout(entry?.saveTimer)
      clearTimeout(entry?.retryTimer)
      entries.delete(id)
      before.delete(id)
      together.delete(id)
    }
    clearTimeout(backgrounds.get(slideId)?.timer)
    backgrounds.delete(slideId)
    backgroundBefore.delete(slideId)
    doc.slides = doc.slides.filter((candidate) => candidate !== slide)
    for (const stack of [undoStack, redoStack]) {
      const kept = stack.flatMap((op) => {
        const left = flat(op).filter((item) => item.kind === 'edit' ? !ids.has(item.id)
          : item.kind === 'background' ? item.slideId !== slideId : item.element.slideId !== slideId)
        return left.length > 0 ? [bundle(left)] : []
      })
      stack.splice(0, stack.length, ...kept)
    }
  }

  // 바뀐 뒤의 전체 순서로 목록을 맞춘다. 모르는 슬라이드가 있으면 false를 돌려 스냅샷으로 다시 맞추게 한다
  function arrange(change: SlideListChange): boolean {
    if (!doc) return true
    // 더 나중 변경을 이미 반영했으면 늦게 온 응답과 이벤트는 버린다
    if (change.orderVersion !== undefined && change.orderVersion < doc.orderVersion) return true
    const { resource } = change
    if (resource && resource.generation !== doc.generation) return false
    if (resource && !doc.slides.some((slide) => slide.id === resource.id)) doc.slides.push(resource)
    const known = new Map(doc.slides.map((slide) => [slide.id, slide]))
    if (change.slideIds.some((id) => !known.has(id))) return false
    for (const slide of [...doc.slides]) if (!change.slideIds.includes(slide.id)) dropSlide(slide.id)
    doc.slides = change.slideIds.map((id) => known.get(id)!)
    doc.slideIds = [...change.slideIds]
    if (change.orderVersion !== undefined) doc.orderVersion = change.orderVersion
    if (change.presentationVersion) doc.version = Math.max(doc.version, change.presentationVersion)
    return true
  }

  // 슬라이드 목록을 바꾸는 요청. 응답을 잃으면 같은 키로 한 번 더 보낸다
  // 그사이 다른 팀원이 목록을 바꿔 거절되면 최신 목록을 읽은 뒤 다시 시도하라고 알린다
  async function changeSlides(path: (current: Presentation) => string, method: 'POST' | 'PUT' | 'DELETE', body: Record<string, unknown>) {
    const current = requireOnline()
    const key = crypto.randomUUID()
    const payload = { generation: current.generation, orderVersion: current.orderVersion, clientMutationId: crypto.randomUUID(), ...body }
    const request = () =>
      client.request(path(current), slideListChangeSchema, { method, body: payload, idempotencyKey: key, timeoutMs: requestTimeoutMs })
    try {
      const result = await request().catch((error: unknown) => {
        if (error instanceof TransportError) return request()
        throw error
      })
      if (!arrange(result)) resync()
    } catch (error) {
      if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') {
        await snapshot().catch(() => {})
        throw new Error(slidesChanged)
      }
      throw error
    } finally {
      publish()
    }
  }

  // 슬라이드 배경

  // 화면에 바로 보이고 잠시 뒤 마지막 값만 보낸다. 지우려면 undefined를 준다
  function setBackground(slideId: string, background: Background | undefined) {
    const slide = doc?.slides.find((candidate) => candidate.id === slideId)
    if (!slide) return
    if (!replaying && !backgroundBefore.has(slideId)) backgroundBefore.set(slideId, structuredClone(slide.background))
    slide.background = structuredClone(background)
    const entry = backgrounds.get(slideId) ?? { dirty: false, busy: false, failed: false, version: 0, server: slide.background }
    backgrounds.set(slideId, entry)
    entry.dirty = true
    entry.failed = false
    clearTimeout(entry.timer)
    entry.timer = setTimeout(() => sendBackground(slideId), 300)
    publish()
  }

  // 배경 편집을 끝낼 때 처음 값과 지금 값을 한 단계로 남긴다
  function endBackground(slideId: string) {
    if (!backgroundBefore.has(slideId)) return
    const first = backgroundBefore.get(slideId)
    backgroundBefore.delete(slideId)
    const after = doc?.slides.find((candidate) => candidate.id === slideId)?.background
    if (JSON.stringify(first) !== JSON.stringify(after)) push({ kind: 'background', slideId, before: first, after: structuredClone(after) })
  }

  // 한 슬라이드에 한 번에 하나씩 보낸다. 보내는 사이 바뀌었으면 끝난 뒤 마지막 값을 다시 보낸다
  async function sendBackground(slideId: string) {
    const entry = backgrounds.get(slideId)
    const slide = doc?.slides.find((candidate) => candidate.id === slideId)
    if (!entry || !doc || !slide) return
    clearTimeout(entry.timer)
    entry.timer = undefined
    if (entry.busy || !entry.dirty || entry.failed) return
    entry.dirty = false
    entry.busy = true
    publish()
    const value = slide.background
    // url은 서버가 정한다
    const background = value?.type === 'image' ? { type: value.type, fileObjectId: value.fileObjectId, fit: value.fit } : value ?? null
    const key = crypto.randomUUID()
    const body = { generation: doc.generation, clientMutationId: crypto.randomUUID(), patch: { background } }
    const request = () =>
      client.request(`/slides/${slideId}`, slideUpdatedSchema, { method: 'PATCH', body, idempotencyKey: key, timeoutMs: requestTimeoutMs })
    try {
      const result = await request().catch((error: unknown) => {
        if (error instanceof TransportError) return request()
        throw error
      })
      slide.version = Math.max(slide.version, result.slideVersion)
      if (doc && result.presentationVersion) doc.version = Math.max(doc.version, result.presentationVersion)
      // 내 알림이 먼저 왔으면 버전이 같다. 그 뒤 다른 팀원이 저장했으면 그 값이 남는다
      if (result.slideVersion >= entry.version) {
        entry.version = result.slideVersion
        entry.server = result.background ?? undefined
      }
      // 보내는 사이 다시 바꿨으면 그 값을 남긴다
      if (!entry.dirty) slide.background = structuredClone(entry.server)
    } catch (error) {
      log(`배경 저장 실패 (${error instanceof ApiError ? error.code : 'network'})`)
      entry.dirty = true
      entry.failed = true
    } finally {
      entry.busy = false
      if (entry.dirty && !entry.failed) void sendBackground(slideId)
      publish()
    }
  }

  function retryBackground(slideId: string) {
    const entry = backgrounds.get(slideId)
    if (!entry?.failed) return
    entry.failed = false
    void sendBackground(slideId)
  }

  // 다른 팀원이 바꾼 배경. 내가 보낼 값이 남아 있으면 그 값이 마지막에 저장되므로 화면은 그대로 둔다
  function receiveBackground(slideId: string, background: Background | undefined, version: number) {
    const slide = doc?.slides.find((candidate) => candidate.id === slideId)
    if (!slide) return
    slide.version = Math.max(slide.version, version)
    const entry = backgrounds.get(slideId) ?? { dirty: false, busy: false, failed: false, version: 0 }
    backgrounds.set(slideId, entry)
    if (version <= entry.version) return
    entry.version = version
    entry.server = background
    if (!entry.dirty && !entry.busy) slide.background = structuredClone(background)
  }

  // 새 슬라이드를 after 바로 뒤에 넣는다. source를 주면 그 슬라이드를 복제한다. 새 슬라이드 식별자를 돌려준다
  // 목록 요청은 한 번에 하나씩 보내 연달아 눌러도 같은 목록 버전으로 겹쳐 보내지 않는다
  function createSlide(after: string | null, source?: string): Promise<string> {
    return serial(async () => {
      const slideId = crypto.randomUUID()
      await changeSlides((current) => `/presentations/${current.id}/slides`, 'POST', {
        slideId,
        afterSlideId: after,
        ...(source ? { sourceSlideId: source } : {}),
      })
      return slideId
    })
  }

  function deleteSlide(slideId: string): Promise<void> {
    return serial(async () => {
      if (requireOnline().slides.length <= 1) throw new Error(lastSlide)
      await changeSlides(() => `/slides/${slideId}`, 'DELETE', {})
    })
  }

  // 슬라이드를 to 자리로 옮긴다. 차례가 왔을 때의 순서로 전체 순서를 만들어 보낸다
  function moveSlide(slideId: string, to: number): Promise<void> {
    return serial(async () => {
      const ids = requireOnline().slideIds.filter((id) => id !== slideId)
      const at = Math.max(0, Math.min(to, ids.length))
      ids.splice(at, 0, slideId)
      if (ids.join() === requireOnline().slideIds.join()) return
      await changeSlides((current) => `/presentations/${current.id}/slide-order`, 'PUT', { slideIds: ids })
    })
  }

  // 편집 종료와 이동처럼 화면에서만 알 수 있는 종료를 서버에 알린다
  function closeGroup(elementId: string) {
    const entry = entries.get(elementId)
    const group = entry?.group
    if (!entry || !group) return

    if (entry.draft || (entry.flight && entry.flight.body.editGroupId === group.id)) {
      // 남은 입력을 저장하는 요청에 종료 표시를 함께 싣는다
      group.closing = true
      if (entry.draft && !entry.flight) {
        clearTimeout(entry.saveTimer)
        entry.saveTimer = undefined
        send(elementId)
      }
    } else if (group.saved && !isExpired(group)) {
      sendFinalizeOnly(elementId, group)
    } else {
      // 저장한 적이 없거나 서버가 이미 시간 기준으로 닫았을 묶음이다
      entry.group = undefined
    }
  }

  // 저장 큐

  function send(elementId: string) {
    const entry = entries.get(elementId)
    // 같은 요소는 한 번에 한 요청만 보낸다. 진행 중 새 입력은 다음 요청으로 남긴다
    if (!entry?.draft || entry.flight || !doc || held.has(elementId)) return
    if (connection !== 'online' || entry.status === 'conflict') return

    const { element } = locate(elementId)
    if (entry.group && isExpired(entry.group)) {
      // 닫혔을 묶음 대신 새 묶음을 연다. 편집을 끝내는 중이었다면 새 묶음도 이 저장으로 닫는다
      const closing = entry.group.closing
      entry.group = { ...newGroup(), closing }
    }
    const group = (entry.group ??= newGroup())
    const finalize = group.closing || Date.now() - group.openedAt >= groupMaxMs

    entry.flight = {
      // 실제 편집마다 새 멱등 키와 새 식별자를 만든다
      key: crypto.randomUUID(),
      seq: entry.seq,
      attempt: 0,
      body: {
        generation: doc.generation,
        baseVersion: element.version,
        editGroupId: group.id,
        clientMutationId: crypto.randomUUID(),
        patch: entry.draft,
        ...(finalize ? { finalizeGroup: true } : {}),
      },
    }
    // 닫는 요청을 보낸 뒤의 입력은 새 묶음에 담는다
    if (finalize) dropGroup(entry)
    entry.status = 'saving'
    publish()
    void transmit(elementId, entry.flight)
  }

  // 내용 없이 묶음만 닫는다. 저장 요청과 다른 멱등 키와 식별자를 쓴다
  function sendFinalizeOnly(elementId: string, group: Group) {
    const entry = entryOf(elementId)
    // 지우는 중이면 닫을 묶음으로 표시만 해 두고 삭제가 실패하면 이어서 닫는다
    if (held.has(elementId)) group.closing = true
    if (!doc || entry.flight || connection !== 'online' || held.has(elementId)) return
    if (entry.group === group) dropGroup(entry)
    entry.flight = {
      key: crypto.randomUUID(),
      seq: entry.seq,
      attempt: 0,
      body: {
        generation: doc.generation,
        baseVersion: locate(elementId).element.version,
        editGroupId: group.id,
        clientMutationId: crypto.randomUUID(),
        finalizeGroup: true,
      },
    }
    void transmit(elementId, entry.flight)
  }

  async function transmit(elementId: string, flight: Flight) {
    const { slide } = locate(elementId)
    flight.attempt += 1
    log(
      `저장 요청 ${flight.attempt}회차 키 ${flight.key.slice(0, 8)} 기준 버전 ${flight.body.baseVersion}` +
        (flight.body.patch ? '' : ' 묶음 종료만'),
    )
    try {
      const result = await client.request(
        `/slides/${slide.id}/elements/${elementId}`,
        elementSaveResultSchema,
        {
          method: 'PATCH',
          body: flight.body,
          idempotencyKey: flight.key,
          timeoutMs: requestTimeoutMs,
        },
      )
      // 기다리는 사이 슬라이드가 지워졌으면 결과를 버린다
      if (find(elementId)) acknowledge(elementId, flight, result)
    } catch (error) {
      if (find(elementId)) handleSaveError(elementId, flight, error)
    }
    publish()
  }

  // 서버 확인본은 더 높은 버전으로만 바꾼다
  function setConfirmed(element: Element) {
    const { slide, index, element: current } = locate(element.id)
    // 지운 요소는 되살리지 않는다. 늦게 온 저장 응답이 삭제를 덮지 않게 한다
    if (current.deletedAt) return
    if (element.version > current.version) slide.elements[index] = element
  }

  // 버전은 리소스별로 따로 올린다
  function bumpVersions(
    elementId: string,
    versions: { slideVersion?: number; presentationVersion?: number },
  ) {
    if (!doc) return
    const { slide } = locate(elementId)
    if (versions.slideVersion) slide.version = Math.max(slide.version, versions.slideVersion)
    if (versions.presentationVersion) {
      doc.version = Math.max(doc.version, versions.presentationVersion)
    }
  }

  // 응답과 이벤트 중 먼저 온 쪽에서 한 번만 확인 처리한다
  function acknowledge(elementId: string, flight: Flight, result: ElementSaveResult) {
    setConfirmed(result.resource)
    bumpVersions(elementId, result)
    const entry = entryOf(elementId)
    if (entry.flight !== flight) return
    clearTimeout(entry.retryTimer)
    entry.flight = undefined

    if (flight.body.patch) {
      if (entry.group?.id === flight.body.editGroupId) {
        entry.group.saved = true
        entry.group.lastAckAt = Date.now()
      }
      if (entry.seq === flight.seq) {
        // 이 요청에 담긴 입력까지만 확인됐다
        entry.draft = undefined
        entry.status = 'saved'
      } else {
        // 그사이 새 입력이 있으면 이전 응답으로 화면을 덮지 않고 계속 저장한다
        entry.status = 'dirty'
      }
      log(`저장 확인 요소 버전 ${result.resource.version}`)
    }
    settle(elementId)
  }

  // 요청 하나가 끝난 뒤 미뤄 둔 서버 변경과 남은 입력을 이어서 처리한다
  function settle(elementId: string) {
    const entry = entryOf(elementId)
    if (entry.deferred) {
      const deferred = entry.deferred
      entry.deferred = undefined
      reconcile(deferred)
    }
    if (entry.status === 'conflict') return
    if (entry.draft) {
      // 대기 시간이 이미 지났으면 바로 이어서 보낸다
      if (!entry.saveTimer && !entry.composing) send(elementId)
    } else if (entry.group?.closing && entry.group.saved) {
      sendFinalizeOnly(elementId, entry.group)
    }
  }

  function handleSaveError(elementId: string, flight: Flight, error: unknown) {
    const entry = entryOf(elementId)
    if (entry.flight !== flight) return

    if (error instanceof TransportError) {
      // 응답이 불확실하면 같은 키, 같은 식별자, 같은 본문으로 다시 보낸다
      const delay = retryDelaysMs[flight.attempt - 1]
      log(`응답 확인 실패 (${error.kind})`)
      if (delay === undefined) {
        entry.status = 'failed'
        return
      }
      retryLater(elementId, flight, delay)
      return
    }

    if (!(error instanceof ApiError)) throw error
    log(`서버 거절 ${error.code}`)

    if (error.code === 'REQUEST_IN_PROGRESS' || error.retryable) {
      // 서버가 알려 준 시간 전에는 다시 보내지 않고 새 키도 만들지 않는다
      retryLater(elementId, flight, (error.retryAfterSeconds ?? 1) * 1000)
      return
    }

    // 서버 쪽 실패는 반영 여부를 알 수 없다. 요청을 남겨 두고 다시 시도할 때 같은 키로 보낸다
    if (error.status >= 500) {
      entry.status = 'failed'
      return
    }
    // 로그인이 끝났거나 프로젝트에 접근할 수 없으면 다시 시도해도 저장되지 않는다. 연결 거절처럼 편집을 멈추고 이유를 알린다
    // 토큰을 새로 받아도 남은 CSRF 거절은 권한 문제가 아니라 다시 시도할 수 있게 둔다
    if (error.status === 401 || (error.status === 403 && error.code !== 'CSRF_INVALID')) {
      entry.status = 'failed'
      rejected = error
      connection = 'offline'
      stop()
      return
    }
    entry.flight = undefined
    if (error.code === 'EDIT_GROUP_CLOSED') {
      // 반영되지 않은 요청이다. 닫힌 묶음을 버리고 새 묶음과 새 요청으로 보낸다
      if (entry.group?.id === flight.body.editGroupId) dropGroup(entry)
      settle(elementId)
      return
    }
    if (error.code === 'VERSION_CONFLICT') {
      // 자동으로 다시 보내 덮어쓰지 않는다. 서버 최신 내용과 내 입력을 함께 남긴다
      entry.status = 'conflict'
      dropGroup(entry)
      if (entry.deferred) {
        entry.serverLatest = entry.deferred
        entry.deferred = undefined
      } else {
        resync()
      }
      return
    }
    entry.status = 'failed'
  }

  function retryLater(elementId: string, flight: Flight, delayMs: number) {
    const entry = entryOf(elementId)
    clearTimeout(entry.retryTimer)
    entry.retryTimer = setTimeout(() => {
      // 연결이 끊겨 있으면 다시 연결된 뒤에 보낸다
      if (entry.flight === flight && connection === 'online') void transmit(elementId, flight)
    }, delayMs)
  }

  // 저장 실패 뒤 사용자가 누르는 다시 시도. 같은 요청을 그대로 보낸다
  function retry(elementId: string) {
    const entry = entries.get(elementId)
    if (!entry || entry.status !== 'failed') return
    if (entry.flight) {
      entry.flight.attempt = 0
      entry.status = 'saving'
      void transmit(elementId, entry.flight)
    } else {
      entry.status = 'dirty'
      send(elementId)
    }
    publish()
  }

  // 서버 변경 반영

  function reconcile(server: Element, clientMutationId?: string) {
    const entry = entryOf(server.id)
    if (server.version <= locate(server.id).element.version) return
    if (entry.flight && clientMutationId === entry.flight.body.clientMutationId) {
      // 내 저장이 응답보다 이벤트로 먼저 도착했다
      acknowledge(server.id, entry.flight, {
        clientMutationId,
        resource: server,
        eventId: '',
      })
      return
    }
    if (entry.flight) {
      entry.deferred = server
      return
    }
    if (entry.draft) {
      entry.serverLatest = server
      entry.status = 'conflict'
      clearTimeout(entry.saveTimer)
      entry.saveTimer = undefined
      dropGroup(entry)
      log('다른 사람의 수정과 내 입력이 겹쳤습니다')
      return
    }
    setConfirmed(server)
  }

  // 다른 경로로 저장한 변경 응답을 이벤트를 기다리지 않고 반영한다. 같은 이벤트가 나중에 와도 버전으로 걸러진다
  function accept(changes: ElementChange[]) {
    for (const change of changes) {
      if (!find(change.resource.id)) continue
      bumpVersions(change.resource.id, change)
      reconcile(change.resource)
    }
    publish()
  }

  function resolveConflict(elementId: string, keep: 'server' | 'mine') {
    const entry = entries.get(elementId)
    if (!entry || entry.status !== 'conflict' || !entry.serverLatest) return
    setConfirmed(entry.serverLatest)
    entry.serverLatest = undefined
    if (keep === 'server') {
      before.delete(elementId)
      entry.draft = undefined
      entry.status = 'clean'
    } else {
      // 최신 버전 위에 내 입력을 다시 열어 둔다. 바로 강제 저장하지 않는다
      entry.status = 'dirty'
    }
    publish()
  }

  function handleMessage(message: SseMessage) {
    // 커서 목록은 이벤트 순번 없이 오고 받을 때마다 통째로 바꾼다
    if (message.event === 'presence.updated') {
      let data: unknown
      try {
        data = JSON.parse(message.data)
      } catch {
        return
      }
      const parsed = presenceUpdatedSchema.safeParse(data)
      if (!parsed.success) return
      cursors = parsed.data.cursors
      publish()
      return
    }
    if (message.event === 'snapshot_required') {
      log('이벤트 보관 범위를 벗어나 다시 동기화합니다')
      lastEventId = undefined
      resyncNow = true
      stream?.abort()
      return
    }
    let json: unknown
    try {
      json = JSON.parse(message.data)
    } catch {
      return
    }
    const parsed = eventEnvelopeSchema.safeParse(json)
    if (!parsed.success) return
    const event = parsed.data

    // ponytail: 본 이벤트 식별자를 계속 쌓는다. 긴 세션이 문제가 되면 최근 것만 남긴다
    if (seenEvents.has(event.eventId)) {
      stats.duplicateEvents += 1
      publish()
      return
    }
    seenEvents.add(event.eventId)
    lastEventId = event.eventId

    if (event.presentationVersion !== undefined) {
      if (event.presentationVersion > streamVersion + 1) {
        // 문서 버전이 건너뛰었으면 놓친 변경이 있으므로 스냅샷을 다시 읽는다
        log('이벤트 사이에 빠진 버전이 있어 다시 동기화합니다')
        resync()
        return
      }
      streamVersion = Math.max(streamVersion, event.presentationVersion)
    }

    // 팀원이 바뀌거나 문서를 새로 만들면 스냅샷을 다시 읽는다
    if (event.type === 'membership.changed' || event.type === 'presentation.replaced') resync()

    if (event.type === 'element.updated') {
      const result = elementChangeSchema.safeParse(event.payload)
      if (result.success && !find(result.data.resource.id)) {
        // 다른 팀원이 추가한 요소다. 슬라이드를 알면 바로 더하고 모르면 스냅샷으로 다시 맞춘다
        const { resource } = result.data
        if (doc?.slides.some((slide) => slide.id === resource.slideId)) {
          addedAt.set(resource.id, (addSeq += 1))
          insert(resource)
          bumpVersions(resource.id, result.data)
        } else {
          resync()
        }
      } else if (result.success) {
        const { resource } = result.data
        // 같은 요소의 오래된 버전이나 이미 반영한 내용은 무시한다
        if (resource.version <= locate(resource.id).element.version) stats.staleEvents += 1
        bumpVersions(resource.id, result.data)
        reconcile(resource, event.clientMutationId)
      } else {
        // 계약과 다른 내용은 조용히 넘기지 않고 스냅샷으로 다시 맞춘다
        resync()
      }
    }
    if (event.type === 'slide.updated') {
      const result = slideUpdatedSchema.safeParse(event.payload)
      if (!result.success || !event.resourceId) resync()
      else receiveBackground(event.resourceId, result.data.background ?? undefined, result.data.slideVersion)
    }
    if (event.type === 'slide.created' || event.type === 'slide.deleted' || event.type === 'slide.order.updated') {
      const result = slideListChangeSchema.safeParse(event.payload)
      if (!result.success || !arrange(result.data)) resync()
    }
    if (event.type === 'element.deleted') {
      const result = elementDeletedSchema.safeParse(event.payload)
      if (result.success && find(result.data.tombstone.id)) {
        const { tombstone } = result.data
        bumpVersions(tombstone.id, result.data)
        markDeleted(tombstone.id, tombstone.version, tombstone.deletedAt)
      } else if (!result.success) {
        resync()
      }
    }
    publish()
  }

  // 스냅샷과 연결

  // 이벤트로 시작한 스냅샷이 실패하면 커서를 비우고 다시 연결해 스냅샷부터 읽는다
  function resync() {
    snapshot().catch(() => {
      log('스냅샷을 읽지 못해 다시 동기화합니다')
      lastEventId = undefined
      resyncNow = true
      stream?.abort()
    })
  }

  // 문서와 이벤트 커서를 같은 시점에서 읽고 내 입력과 비교한다
  function snapshot(): Promise<void> {
    const since = addSeq
    snapshotting ??= client
      // 응답이 없으면 제한 시간에 끊어 다시 연결이 새 요청을 만들게 한다
      .request(`/projects/${projectId}/sync-snapshot?scope=editor`, editorSnapshotSchema, { timeoutMs: requestTimeoutMs })
      .then((result) => {
        stats.snapshots += 1
        loaded = true
        memberCount = result.members.length
        memberNames = Object.fromEntries(result.members.map((member) => [member.userId, member.displayName]))
        lastEventId = result.eventCursor
        const incoming = result.presentation
        // 아직 발표 자료를 만들기 전이면 문서가 없다
        if (!incoming) {
          publish()
          return
        }
        if (!doc) {
          doc = incoming
        } else {
          doc.version = incoming.version
          // 내 목록 변경 응답이 스냅샷보다 새로우면 목록은 그대로 두고 요소만 맞춘다
          if (incoming.orderVersion >= doc.orderVersion) {
            for (const slide of incoming.slides) if (!doc.slides.some((local) => local.id === slide.id)) doc.slides.push(slide)
            arrange({ slideIds: incoming.slideIds, orderVersion: incoming.orderVersion })
          }
          for (const slide of incoming.slides) {
            const local = doc.slides.find((candidate) => candidate.id === slide.id)
            if (local) {
              receiveBackground(slide.id, slide.background, slide.version)
              local.version = Math.max(local.version, slide.version)
            }
            for (const element of slide.elements) {
              if (find(element.id)) reconcile(element)
              else insert(element)
            }
            // 스냅샷에는 지운 요소가 없다. 보내는 중인 입력이 없는 요소만 지운 것으로 본다
            // 스냅샷을 읽기 시작한 뒤 내가 추가한 요소도 아직 스냅샷에 없을 수 있다
            // 보내지 못한 입력이 남은 요소라도 서버에서 지워졌으면 입력과 함께 지운다
            for (const element of local?.elements ?? []) {
              const kept = slide.elements.some((candidate) => candidate.id === element.id)
              const added = (addedAt.get(element.id) ?? 0) > since
              if (!kept && !added) markDeleted(element.id, element.version, new Date().toISOString())
            }
          }
        }
        streamVersion = incoming.version
        lastEventId = result.eventCursor
        publish()
      })
      .finally(() => {
        snapshotting = undefined
      })
    return snapshotting
  }

  const hasPending = () =>
    waiting + working > 0 || [...entries.values()].some((entry) => entry.draft || entry.flight) ||
    [...backgrounds.values()].some((entry) => entry.dirty || entry.busy)

  async function connect() {
    if (!running) return
    const controller = new AbortController()
    stream = controller
    let openedAt = 0
    let ended = false
    try {
      // 처음 연결하거나 보내지 못한 입력이 있으면 스냅샷부터 읽어 비교한다
      if (lastEventId === undefined || hasPending()) await snapshot()
      await openEventStream({
        fetchImpl,
        url: `/v1/projects/${projectId}/events`,
        lastEventId,
        signal: controller.signal,
        onOpen: () => {
          openedAt = Date.now()
          connection = 'online'
          reconnectAttempt = 0
          log('연결됨')
          publish()
          resumePending()
          shared?.open()
        },
        onMessage: (message) => {
          handleMessage(message)
          shared?.message(message)
        },
      })
      ended = true
    } catch (error) {
      const denied =
        error instanceof StreamRejectedError ||
        (error instanceof ApiError && [401, 403, 404].includes(error.status))
      if (denied && running && stream === controller) {
        // 로그인이 끝났거나 접근할 수 없으면 자동으로 다시 연결하지 않는다
        rejected = error
        connection = 'offline'
        running = false
        log(error.message)
        publish()
        shared?.close()
        return
      }
    }
    if (!running || stream !== controller) return

    const lasted = openedAt > 0 && Date.now() - openedAt >= stableStreamMs
    if (lasted) resyncStreak = 0
    // 서버는 오래된 구독을 정상 종료한다. 충분히 이어졌던 연결이면 끊김으로 보지 않고 바로 다시 구독한다
    if (ended && lasted) {
      void connect()
      return
    }

    // 연결이 끊기면 새 편집을 막고 입력은 그대로 둔다. 다른 팀원 커서는 더 믿을 수 없어 숨긴다
    connection = 'offline'
    cursors = []
    log('연결 끊김')
    publish()
    shared?.close()
    // 다시 동기화 신호는 처음 것만 바로 처리하고 이어지면 다른 끊김처럼 간격을 늘린다
    const wait = (attempt: number) => Math.min(1000 * 2 ** attempt, 10000)
    const delay = !resyncNow ? wait(reconnectAttempt) : resyncStreak ? wait(resyncStreak - 1) : 0
    if (resyncNow) resyncStreak += 1
    resyncNow = false
    reconnectAttempt += 1
    reconnectTimer = setTimeout(() => void connect(), delay)
  }

  // 기다리지 않고 지금 다시 연결한다
  function reconnect() {
    if (!running || connection === 'online') return
    clearTimeout(reconnectTimer)
    reconnectAttempt = 0
    stream?.abort()
    void connect()
  }

  // 다시 연결되면 확인되지 않은 요청은 같은 키로, 남은 입력은 새 요청으로 보낸다
  function resumePending() {
    for (const [elementId, entry] of entries) {
      if (entry.status === 'conflict') continue
      if (entry.flight) {
        clearTimeout(entry.retryTimer)
        void transmit(elementId, entry.flight)
      } else if (entry.draft && !entry.saveTimer && !entry.composing) {
        send(elementId)
      }
    }
  }

  function start() {
    if (running) return
    running = true
    shared = lendProjectEvents(projectId)
    globalThis.addEventListener?.('pagehide', leavePointer)
    connection = 'connecting'
    void connect()
  }

  // 내 커서 위치. 보내는 중이면 마지막 위치만 남겼다가 끝난 뒤 보낸다
  // ponytail: 위치를 일정 간격으로 보낸다. 더 매끄럽게 하려면 웹소켓으로 바꾼다
  const pointerIntervalMs = 100
  // 서버가 10초 동안 소식이 없으면 지우므로 그 전에 같은 위치를 다시 알린다
  const pointerKeepAliveMs = 5000
  let pointer: { slideId: string | null; x?: number; y?: number } | undefined
  let pointerSent: string | undefined
  let pointerBusy = false
  let pointerTimer: Timer | undefined
  let pointerKeepAlive: Timer | undefined

  function movePointer(slideId: string | null, x?: number, y?: number) {
    pointer = slideId ? { slideId, x: Math.round(x ?? 0), y: Math.round(y ?? 0) } : { slideId: null }
    if (!pointerTimer) pointerTimer = setTimeout(sendPointer, pointerBusy ? pointerIntervalMs : 0)
  }

  async function sendPointer(force = false) {
    pointerTimer = undefined
    if (!running || !pointer || pointerBusy || connection !== 'online') return
    const body = pointer
    const key = JSON.stringify(body)
    if (!force && key === pointerSent) return
    pointerBusy = true
    clearTimeout(pointerKeepAlive)
    try {
      await client.request(`/projects/${projectId}/presence`, emptySchema, { method: 'POST', body, timeoutMs: requestTimeoutMs })
      pointerSent = key
    } catch {
      // 바로 다시 보내지 않고 다음 움직임이나 주기 갱신 때 보낸다
      pointerSent = key
    } finally {
      pointerBusy = false
    }
    if (body.slideId) pointerKeepAlive = setTimeout(() => void sendPointer(true), pointerKeepAliveMs)
    if (pointer && JSON.stringify(pointer) !== pointerSent && !pointerTimer) {
      pointerTimer = setTimeout(sendPointer, pointerIntervalMs)
    }
  }

  // 화면을 떠나면 다른 팀원에게서 내 커서를 바로 지운다. 페이지를 닫아도 끝까지 보낸다
  function leavePointer() {
    if (running && pointerSent && pointer?.slideId) {
      void client
        .request(`/projects/${projectId}/presence`, emptySchema, { method: 'POST', body: { slideId: null }, keepalive: true })
        .catch(() => {})
    }
    pointerSent = undefined
  }

  function stop() {
    leavePointer()
    globalThis.removeEventListener?.('pagehide', leavePointer)
    clearTimeout(pointerTimer)
    clearTimeout(pointerKeepAlive)
    pointer = undefined
    pointerSent = undefined
    running = false
    stream?.abort()
    stream = undefined
    shared?.release()
    shared = undefined
    clearTimeout(reconnectTimer)
    for (const entry of entries.values()) {
      clearTimeout(entry.saveTimer)
      clearTimeout(entry.retryTimer)
    }
  }

  return {
    start,
    stop,
    edit,
    editMany,
    endEdit,
    flush,
    createElement,
    createElements,
    deleteElement,
    deleteElements,
    createSlide,
    deleteSlide,
    moveSlide,
    setBackground,
    endBackground,
    retryBackground,
    undo: () => serial(() => step(undoStack, redoStack, false)),
    redo: () => serial(() => step(redoStack, undoStack, true)),
    retry,
    saveAll,
    exportFile,
    resolveConflict,
    accept,
    reconnect,
    movePointer,
    // 문서가 새로 만들어졌을 때처럼 이벤트 없이 바뀐 내용을 다시 읽는다
    refresh: snapshot,
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
