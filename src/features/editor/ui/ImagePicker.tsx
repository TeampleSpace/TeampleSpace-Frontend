import { useContext, useEffect, useRef, useState } from 'react'
import { materialsApi } from '../../../entities/material/api.ts'
import type { ProjectImageItem } from '../../../entities/material/model.ts'
import { SessionContext } from '../../../entities/session/sessionContext.ts'
import { ApiError, TransportError } from '../../../shared/api/client.ts'
import { Button } from '../../../shared/ui/Button.tsx'
import { Modal } from '../../../shared/ui/Modal.tsx'
import { RequestError } from '../../../shared/ui/RequestError.tsx'
import { addImage, imageRule } from '../../materials/upload.ts'
import type { UploadProgress } from '../../materials/upload.ts'
import styles from './ImagePicker.module.css'

// 슬라이드에는 PNG, JPEG, WebP만 놓을 수 있다. 메모와 달리 GIF는 받지 않는다
const slideTypes = ['image/png', 'image/jpeg', 'image/webp']
const problems = {
  type: 'PNG, JPG, WebP 이미지만 올릴 수 있어요',
  size: '10MB보다 큰 이미지는 올릴 수 없어요',
  failed: '이미지를 올리지 못했어요',
}
// 확장자를 뺀 파일 이름을 기본 대체 텍스트로 쓴다
const altOf = (name: string | null) => (name ?? '').replace(/\.[^.]+$/, '').slice(0, 200)
// 요소 수 상한과 편집 세션이 거절한 이유는 직접 알린다. 나머지 요청 오류는 공통 안내를 쓴다
function insertProblem(error: unknown) {
  if (error instanceof ApiError) return error.fieldErrors.some((item) => item.code === 'LIMIT_EXCEEDED')
    ? '슬라이드에 요소가 너무 많아요. 요소를 지운 뒤 다시 시도해 주세요' : undefined
  return error instanceof Error && !(error instanceof TransportError || error instanceof TypeError) ? error.message : undefined
}

export type PickedImage = { fileObjectId: string; url: string; alt: string }
type List = { items: ProjectImageItem[]; next: string | null }

// 프로젝트 이미지를 고르거나 새로 올려 슬라이드에 넣는다. 넣기는 부른 쪽이 맡고 실패하면 창을 닫지 않는다
const purposes = {
  add: ['이미지 추가', '슬라이드에 넣기'],
  replace: ['이미지 바꾸기', '바꾸기'],
  background: ['배경 이미지', '배경으로 쓰기'],
} as const

export function ImagePicker({ projectId, purpose, onClose, onPick }: {
  projectId: string; purpose: keyof typeof purposes; onClose: () => void; onPick: (image: PickedImage) => Promise<void>
}) {
  const rules = useContext(SessionContext)?.capabilities?.uploadTypes
    .filter((rule) => rule.kind === 'image' && slideTypes.includes(rule.mimeType)) ?? []
  const [attempt, setAttempt] = useState(0)
  const [list, setList] = useState<List>()
  // first는 첫 쪽을 받지 못한 경우다. 다시 불러올 때 첫 쪽부터 받는다
  const [listError, setListError] = useState<{ error: unknown; first: boolean }>()
  const [loadingMore, setLoadingMore] = useState(false)
  const [selected, setSelected] = useState<ProjectImageItem>()
  const [uploading, setUploading] = useState(false)
  const [problem, setProblem] = useState<keyof typeof problems>()
  const [inserting, setInserting] = useState(false)
  const [insertError, setInsertError] = useState<unknown>()
  const picker = useRef<HTMLInputElement>(null)
  const grid = useRef<HTMLUListElement>(null)
  // 더 받은 뒤 초점을 옮길 칸. 목록이 그려진 뒤에 옮긴다
  const focusAt = useRef<number>(undefined)
  const abort = useRef(new AbortController())
  // 실패한 올리기는 단계별 진행을 남겨 다시 시도할 때 이어서 올린다
  const failed = useRef<{ file: File; progress: UploadProgress }>(undefined)
  // 효과를 다시 거치면 취소한 신호를 쓰지 않도록 새로 만든다
  useEffect(() => {
    const controller = new AbortController()
    abort.current = controller
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    materialsApi.images(projectId, undefined, controller.signal).then(
      (page) => setList((current) => merge({ items: page.items, next: page.nextCursor }, current)),
      (error) => { if (!controller.signal.aborted) setListError({ error, first: true }) })
    return () => controller.abort()
  }, [projectId, attempt])

  useEffect(() => {
    if (focusAt.current === undefined) return
    grid.current?.querySelectorAll('button')[focusAt.current]?.focus()
    focusAt.current = undefined
  }, [list])

  // 받은 이미지를 뒤에 붙인다. 받는 동안 올린 이미지는 앞에 남기고 같은 이미지는 한 번만 둔다
  function merge(page: List, current?: List): List {
    const items = [...(current?.items ?? []), ...page.items]
    return { items: items.filter((item, index) => items.findIndex((other) => other.fileObjectId === item.fileObjectId) === index), next: page.next }
  }

  async function more() {
    if (!list?.next || loadingMore) return
    setLoadingMore(true)
    setListError(undefined)
    try {
      const shown = list.items.length
      const page = await materialsApi.images(projectId, list.next, abort.current.signal)
      // 마지막 쪽이면 더 보기 버튼이 사라지므로 받은 첫 이미지로 초점을 옮긴다
      focusAt.current = shown
      setList((current) => merge({ items: page.items, next: page.nextCursor }, current))
    } catch (error) {
      if (!abort.current.signal.aborted) setListError({ error, first: false })
    } finally {
      setLoadingMore(false)
    }
  }

  function reload() {
    if (!listError?.first) return void more()
    setListError(undefined)
    setAttempt((value) => value + 1)
  }

  // 형식과 크기는 올리기 전에 확인한다. 최종 판단은 서버가 한다
  async function upload(file: File, progress: UploadProgress = {}) {
    const rule = imageRule(file, rules)
    if (!rule) return setProblem('type')
    if (file.size > rule.maxBytes) return setProblem('size')
    setProblem(undefined)
    setUploading(true)
    try {
      const image = await addImage(materialsApi, projectId, file, rule, progress, abort.current.signal)
      const item = { ...image, fileName: file.name, mimeType: file.type, sizeBytes: file.size, createdAt: new Date().toISOString(), materialId: null }
      failed.current = undefined
      setList((current) => ({ items: [item, ...(current?.items ?? []).filter((other) => other.fileObjectId !== item.fileObjectId)], next: current?.next ?? null }))
      setSelected(item)
    } catch {
      if (abort.current.signal.aborted) return
      failed.current = { file, progress }
      setProblem('failed')
    } finally {
      setUploading(false)
    }
  }

  async function confirm() {
    if (!selected || inserting) return
    setInserting(true)
    setInsertError(undefined)
    try {
      await onPick({ fileObjectId: selected.fileObjectId, url: selected.url, alt: altOf(selected.fileName) })
    } catch (error) {
      setInsertError(error)
      setInserting(false)
    }
  }

  const empty = list?.items.length === 0 && !uploading
  const choose = () => picker.current?.click()

  return (
    <Modal open size="form" title={purposes[purpose][0]} description="프로젝트의 이미지를 고르거나 새로 올려요"
      onClose={() => { if (!inserting) onClose() }}
      footer={<>
        <Button variant="secondary" disabled={inserting} onClick={onClose}>취소</Button>
        <Button loading={inserting} disabled={!selected || uploading} onClick={() => void confirm()}>{purposes[purpose][1]}</Button>
      </>}>
      <div className={styles.body}>
        {empty ? (
          <div className={styles.empty}>
            <p className={styles.emptyTitle}>아직 프로젝트에 이미지가 없어요</p>
            <p>이미지를 올리면 팀원 모두 슬라이드에 넣을 수 있어요</p>
            <Button onClick={choose}>이미지 올리기</Button>
          </div>
        ) : (
          <div className={styles.uploadRow}>
            <Button variant="secondary" disabled={uploading} onClick={choose}>새 이미지 올리기</Button>
            <span>PNG, JPG, WebP, 한 장에 10MB 이하</span>
          </div>
        )}
        {problem && <p role="alert" className={styles.problem}>
          {problems[problem]}
          {problem === 'failed' && <Button variant="text" onClick={() => failed.current && void upload(failed.current.file, failed.current.progress)}>다시 시도</Button>}
        </p>}
        {!list && !listError && <p role="status" className={styles.loading}>이미지를 불러오고 있어요</p>}
        {list && !empty && (
          <ul ref={grid} className={styles.grid} aria-label="프로젝트 이미지">
            {uploading && <li><div className={styles.pending} role="status">올리는 중</div></li>}
            {list.items.map((item) => (
              <li key={item.fileObjectId}>
                <button type="button" className={styles.cell} aria-pressed={selected?.fileObjectId === item.fileObjectId} onClick={() => setSelected(item)}>
                  <img src={item.url} alt="" loading="lazy" />
                  <span>{item.fileName ?? '이름 없는 이미지'}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {listError && <RequestError error={listError.error} action={<Button variant="text" onClick={reload}>다시 불러오기</Button>} />}
        {list?.next && !listError && <Button variant="text" loading={loadingMore} onClick={() => void more()}>더 보기</Button>}
        {insertError !== undefined && (insertProblem(insertError)
          ? <p role="alert" className={styles.problem}>{insertProblem(insertError)}</p>
          : <RequestError error={insertError} />)}
        <input ref={picker} type="file" hidden accept={slideTypes.join(',')} aria-label="이미지 파일"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void upload(file)
          }} />
      </div>
    </Modal>
  )
}
