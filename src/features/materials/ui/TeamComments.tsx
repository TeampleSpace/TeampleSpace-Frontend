import { useEffect, useEffectEvent, useId, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import Markdown from './Markdown.tsx'
import { subscribeProjectEvents } from '../../presence/projectEvents.ts'
import { Button } from '../../../shared/ui/Button.tsx'
import { Field } from '../../../shared/ui/Field.tsx'
import { RequestError } from '../../../shared/ui/RequestError.tsx'
import { useSession } from '../../../entities/session/sessionContext.ts'
import { materialsApi } from '../../../entities/material/api.ts'
import { isAccessLoss, isGone, isUncertain } from '../../../entities/material/errors.ts'
import { formatWhen, limits } from '../../../entities/material/model.ts'
import type { CommentAnchor, MaterialComment, MaterialNote } from '../../../entities/material/model.ts'
import type { CommentLink } from '../commentAnchors.ts'
import styles from './Materials.module.css'

// ponytail: 5초마다 댓글 전체를 다시 읽어 새 댓글과 삭제를 반영한다. 댓글이 많아지거나 자료 화면이 이벤트 구독을 열면 그때 바꾼다
export const commentRefreshMs = 5000

// 서버와 같이 작성 시각, 같으면 식별자 순서로 합친다. 내가 쓴 댓글과 나중에 읽은 댓글이 섞여도 순서를 지킨다
function merge(current: MaterialComment[] | undefined, incoming: MaterialComment[]) {
  const byId = new Map((current ?? []).map((item) => [item.id, item]))
  for (const item of incoming) byId.set(item.id, item)
  return [...byId.values()].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)
    || a.createdAt.localeCompare(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

const idle = { subscribe: () => () => {}, get: () => undefined }

// 자료에 팀원이 짧게 남기는 메모. 예전에 함께 쓰던 팀 메모가 있으면 맨 위에 보여 준다
// link를 주면 본문에서 고른 글에 노트를 달고 노트와 본문 표시 사이를 오간다
export function TeamComments({ materialId, researchProjectId, noteRevision, onDirtyChange, onError, link }: {
  materialId: string; researchProjectId?: string; noteRevision?: number; onDirtyChange: (dirty: boolean) => void; onError: (reason: unknown) => void
  link?: CommentLink
}) {
  const { user } = useSession()
  const [items, setItems] = useState<MaterialComment[]>()
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [legacy, setLegacy] = useState<MaterialNote | null>(null)
  const [loadError, setLoadError] = useState<unknown>()
  const [revision, setRevision] = useState(0)
  const [draft, setDraft] = useState('')
  // 응답을 받지 못한 전송. 같은 키로 다시 보낸다
  const [pending, setPending] = useState<{ body: string; key: string; anchor?: CommentAnchor }>()
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<unknown>()
  const [confirming, setConfirming] = useState<string>()
  const [deleting, setDeleting] = useState(false)
  const [resolving, setResolving] = useState<string>()
  // 삭제와 해결 처리의 실패
  const [actionError, setActionError] = useState<unknown>()
  const resolvedTitle = useRef<HTMLElement>(null)
  const shared = useSyncExternalStore(link?.subscribe ?? idle.subscribe, link?.get ?? idle.get)
  const picking = shared?.draft
  const missing = shared?.missing ?? []
  const lock = useRef(false)
  // 내가 지운 댓글. 지우기 전에 시작한 조회 응답에 남아 있어도 다시 보이지 않게 한다
  const removed = useRef(new Set<string>())
  // 내가 쓴 댓글을 받은 시각. 쓰기 전에 시작한 조회 응답에 없어도 목록에서 빼지 않는다
  const sentAt = useRef(new Map<string, number>())
  const inputId = useId()
  // 삭제 확인을 닫은 뒤 포커스를 돌려줄 곳
  const focusAfter = useRef<string>(undefined)
  useEffect(() => {
    if (confirming || !focusAfter.current) return
    const target = focusAfter.current === 'input' ? document.getElementById(inputId)
      : document.querySelector<HTMLElement>(`[data-comment-delete="${focusAfter.current}"]`)
    focusAfter.current = undefined
    target?.focus()
  }, [confirming, inputId])

  // 본문에서 글을 고르면 노트 입력 칸으로 간다
  useEffect(() => { if (picking) document.getElementById(inputId)?.focus() }, [picking, inputId])
  useEffect(() => { if (items) link?.set({ items }) }, [link, items])

  useEffect(() => {
    const controller = new AbortController()
    void Promise.all([materialsApi.comments(materialId, undefined, controller.signal), materialsApi.note(materialId, controller.signal)])
      .then(([page, note]) => {
        if (controller.signal.aborted) return
        setItems(page.items)
        setNextCursor(page.nextCursor)
        setLegacy(note.markdown.trim() ? note : null)
        setLoadError(undefined)
      })
      .catch((reason) => { if (!controller.signal.aborted) { setLoadError(reason); onError(reason) } })
    return () => controller.abort()
  }, [materialId, revision, noteRevision, onError])

  useEffect(() => {
    if (!researchProjectId) return
    return subscribeProjectEvents(researchProjectId, {
      onOpen: () => setRevision(value => value + 1),
      onMessage: event => {
        if (event.event !== 'material.note.updated') return
        try {
          const update = JSON.parse(event.data)
          if ((update?.payload?.materialId ?? update?.resourceId) === materialId) setRevision(value => value + 1)
        } catch { return }
      },
    })
  }, [researchProjectId, materialId])

  // 다 읽은 상태면 처음부터 다시 읽어 서버 목록으로 바꾼다
  const refresh = useEffectEvent(async () => {
    if (!items || nextCursor) return
    const began = performance.now()
    try {
      const all: MaterialComment[] = []
      let cursor: string | undefined
      do {
        const page = await materialsApi.comments(materialId, cursor)
        all.push(...page.items)
        cursor = page.nextCursor ?? undefined
      } while (cursor)
      // 조회를 시작한 뒤 내가 쓰거나 해결한 노트는 내 응답을 남긴다
      setItems((current) => current && merge(all, current.filter((item) => (sentAt.current.get(item.id) ?? 0) > began))
        .filter((item) => !removed.current.has(item.id)))
    } catch (reason) {
      // 접근을 잃었거나 자료가 사라졌으면 알린다. 잠깐 끊긴 것은 다음 주기에 다시 읽는다
      if (isAccessLoss(reason) || isGone(reason)) onError(reason)
    }
  })
  useEffect(() => {
    // 숨긴 탭에서는 쉬었다가 다시 보이면 다음 주기에 읽는다
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, commentRefreshMs)
    return () => clearInterval(timer)
  }, [materialId])

  const dirty = draft.trim() !== '' || !!pending
  useEffect(() => { onDirtyChange(dirty) }, [dirty, onDirtyChange])
  useEffect(() => () => onDirtyChange(false), [onDirtyChange])

  async function more() {
    if (!nextCursor || lock.current) return
    lock.current = true
    try {
      const page = await materialsApi.comments(materialId, nextCursor)
      setItems((current) => merge(current, page.items).filter((item) => !removed.current.has(item.id)))
      setNextCursor(page.nextCursor)
      setLoadError(undefined)
    } catch (reason) { setLoadError(reason); onError(reason) }
    finally { lock.current = false }
  }

  async function send() {
    const body = draft.trim()
    if (lock.current || (!body && !pending)) return
    const command = pending ?? { body, key: crypto.randomUUID(), anchor: picking?.anchor }
    lock.current = true
    setSending(true)
    setSendError(undefined)
    try {
      const created = await materialsApi.addComment(materialId, command.body, command.key, command.anchor)
      sentAt.current.set(created.id, performance.now())
      setItems((current) => merge(current, [created]))
      setPending(undefined)
      if (command.anchor && link?.get().draft?.anchor === command.anchor) link.set({ draft: undefined })
      setDraft((value) => value.trim() === command.body ? '' : value)
    } catch (reason) {
      setPending(isUncertain(reason) ? command : undefined)
      setSendError(reason)
      onError(reason)
    } finally { lock.current = false; setSending(false) }
  }

  async function remove(commentId: string) {
    if (lock.current) return
    lock.current = true
    setDeleting(true)
    setActionError(undefined)
    try {
      await materialsApi.deleteComment(materialId, commentId)
      removed.current.add(commentId)
      setItems((current) => current?.filter((item) => item.id !== commentId))
      focusAfter.current = 'input'
      setConfirming(undefined)
    } catch (reason) { setActionError(reason); onError(reason) }
    finally { lock.current = false; setDeleting(false) }
  }

  // 팀원 누구나 해결하고 다시 연다. 노트가 다른 목록으로 옮겨 가므로 초점도 따라간다
  async function toggle(item: MaterialComment) {
    if (lock.current) return
    lock.current = true
    setResolving(item.id)
    setActionError(undefined)
    try {
      const next = await materialsApi.resolveComment(materialId, item.id, !item.resolvedAt)
      sentAt.current.set(next.id, performance.now())
      flushSync(() => setItems((current) => merge(current, [next])))
      ;(next.resolvedAt ? resolvedTitle.current : document.querySelector<HTMLElement>(`[data-note="${CSS.escape(next.id)}"]`))?.focus()
    } catch (reason) { setActionError(reason); onError(reason) }
    finally { lock.current = false; setResolving(undefined) }
  }

  function dropDraft() {
    const back = picking?.back
    link?.set({ draft: undefined })
    back?.()
  }

  if (!items) return <section className={styles.note} aria-label="팀 노트">
    <h3 className={styles.sectionTitle}>팀 노트</h3>
    {loadError
      ? <RequestError error={loadError} action={<Button variant="text" onClick={() => setRevision((value) => value + 1)}>다시 불러오기</Button>} />
      : <p className={styles.noteAuthor} role="status">팀 노트를 불러오고 있어요</p>}
  </section>

  const open = items.filter((item) => !item.resolvedAt)
  const done = items.filter((item) => item.resolvedAt)
  const quote = pending ? pending.anchor : picking?.anchor
  const row = (item: MaterialComment) => <li key={item.id} className={styles.comment} data-note={item.id} tabIndex={-1}>
    <p className={styles.noteAuthor}><strong>{item.author.name}</strong> · {formatWhen(item.createdAt)}{item.resolvedAt && ` · ${item.resolvedBy?.name ?? '팀원'} 해결`}</p>
    {item.anchor && (link && !item.resolvedAt && !missing.includes(item.id)
      ? <button type="button" className={styles.noteQuote} onClick={() => link.reveal(item.id)}>
        <span className={styles.visuallyHidden}>본문에서 보기 </span>{item.anchor.exact}
      </button>
      : <p className={styles.noteQuote}>
        {missing.includes(item.id) && <span className={styles.quoteChanged}>원문이 바뀌었어요</span>}{item.anchor.exact}
      </p>)}
    <p className={styles.plain}>{item.body}</p>
    {confirming === item.id
      ? <div className={styles.actions}>
        <span>이 노트를 삭제할까요?</span>
        <Button variant="dangerText" loading={deleting} onClick={() => void remove(item.id)}>삭제</Button>
        {/* 실수로 지우지 않게 취소에 먼저 포커스를 둔다 */}
        <Button variant="text" autoFocus disabled={deleting}
          onClick={() => { focusAfter.current = item.id; setConfirming(undefined) }}>취소</Button>
      </div>
      : <div className={styles.actions}>
        <Button variant="text" loading={resolving === item.id} disabled={!!resolving && resolving !== item.id}
          onClick={() => void toggle(item)}>{item.resolvedAt ? '다시 열기' : '해결'}</Button>
        {item.author.userId === user?.id && <Button variant="text" data-comment-delete={item.id}
          onClick={() => { setConfirming(item.id); setActionError(undefined) }}>삭제</Button>}
      </div>}
  </li>

  return <section className={styles.note} aria-label="팀 노트">
    <h3 className={styles.sectionTitle}>팀 노트</h3>
    {legacy && <div className={styles.comment}>
      <p className={styles.noteAuthor}>자료 노트{legacy.updatedByName ? ` · ${legacy.updatedByName}` : ''}{legacy.updatedAt ? ` · ${formatWhen(legacy.updatedAt)}` : ''}</p>
      <Markdown>{legacy.markdown}</Markdown>
    </div>}
    {open.length > 0 && <ul className={styles.comments} aria-label="남긴 노트">{open.map(row)}</ul>}
    {done.length > 0 && <details className={styles.resolvedNotes}>
      <summary ref={resolvedTitle}>해결한 노트 {done.length}개</summary>
      <ul className={styles.comments} aria-label="해결한 노트">{done.map(row)}</ul>
    </details>}
    {items.length === 0 && !legacy && <p className={styles.noteBody}>아직 남긴 노트가 없어요. 팀원에게 첫 노트를 남겨 보세요.</p>}
    {nextCursor && <Button variant="text" onClick={() => void more()}>노트 더 보기</Button>}
    <RequestError error={loadError} />
    <RequestError error={actionError} />
    <form className={styles.commentForm} onSubmit={(event) => { event.preventDefault(); void send() }}>
      {quote && <div className={styles.noteDraft}>
        <p className={styles.noteQuote}>{quote.exact}</p>
        {!pending && <Button variant="text" onClick={dropDraft}>고른 글 빼기</Button>}
      </div>}
      <Field id={inputId} label={quote ? '고른 글에 노트 남기기' : '노트 남기기'} multiline rows={2} maxLength={limits.comment} value={pending ? pending.body : draft}
        disabled={sending || !!pending} description="Enter로 남기고 Shift와 Enter로 줄을 바꿔요"
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          // 한글 조합 중의 Enter는 글자를 확정할 뿐이다
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
          event.preventDefault()
          void send()
        }} />
      <div className={styles.actions}>
        <Button type="submit" loading={sending} disabled={!pending && !draft.trim()}>{pending ? '다시 보내기' : '남기기'}</Button>
      </div>
    </form>
    <RequestError error={sendError} />
  </section>
}
