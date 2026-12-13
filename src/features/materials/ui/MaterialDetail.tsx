import { useCallback, useEffect, useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { Button } from '../../../shared/ui/Button.tsx'
import { RequestError } from '../../../shared/ui/RequestError.tsx'
import { formatBytes, formatWhen, jobErrorMessages, kindLine, statusLabel } from '../../../entities/material/model.ts'
import type { Material } from '../../../entities/material/model.ts'
import { SourceLink } from './ExternalLink.tsx'
import { Menu } from './Menu.tsx'
import { Badge } from './MaterialVerification.tsx'
import verifyStyles from './MaterialVerification.module.css'
import styles from './Materials.module.css'
import linkStyles from './Links.module.css'

export type ManageAction = 'rename' | 'delete'

// 선택한 자료의 상세. 처리 상태에 따라 본문 자리를 바꾼다
export function MaterialDetail({ material, retrying, retryError, onRetry, onManage, onPasteMemo, actions, jobControls, summary, children }: {
  material: Material; retrying: boolean; retryError: unknown
  onRetry: () => void; onManage: (action: ManageAction) => void; onPasteMemo?: () => void
  // 제목 옆에 두는 동작과 관리 메뉴에 더하는 항목
  actions?: ReactNode; jobControls?: ReactNode; summary?: ReactNode; children?: ReactNode
}) {
  const revision = material.currentRevision
  const source = material.source
  const error = material.job?.error
  const link = material.kind === 'link'
  const canceled = material.job?.status === 'canceled'
  const retryable = error?.retryable !== false || canceled
  const verification = material.verification
  // 작업 영역이나 실패 안내가 사라질 때 초점이 그 안에 있었으면 다시 시도나 제목으로 옮긴다
  const headingId = useId()
  const retryId = useId()
  const lostFocus = useRef(false)
  const keepFocus = useCallback((node: HTMLDivElement) => () => { lostFocus.current = node.contains(document.activeElement) }, [])
  useEffect(() => {
    if (!lostFocus.current) return
    lostFocus.current = false
    if (document.activeElement === document.body) (document.getElementById(retryId) ?? document.getElementById(headingId))?.focus()
  })
  return <>
    <header className={styles.detailHeader}>
      <div className={styles.titleRow}>
        <h2 className="motion-feedback" key={material.id} id={headingId} tabIndex={-1}>{material.title}</h2>
        {actions}
        <ManageMenu material={material} onManage={onManage} />
      </div>
      <p className={styles.meta}>
        <span>{kindLine(material)} · {material.createdBy.name} 님이 추가{revision && revision.sourceVersion > 1 ? ` · 개정 ${revision.sourceVersion}` : ''}</span>
        <span className={material.status === 'failed' ? styles.failed : styles.status}>{statusLabel(material)}</span>
        {verification && (verification.status === 'verified'
          ? <span className={verifyStyles.verifiedBy}>{verification.verifiedBy?.name ?? '팀원'} 님이 확인{verification.verifiedAt ? ` · ${formatWhen(verification.verifiedAt)}` : ''}</span>
          : <Badge tone="warn">확인 전</Badge>)}
      </p>
    </header>

    {(source.url || source.fileName || material.description) && <div className={styles.origin}>
      {source.url && <>
        <SourceLink url={source.url} />
        <p className={linkStyles.address}>{source.url}</p>
      </>}
      {source.fileName && <p>{source.fileName}{source.sizeBytes ? ` · ${formatBytes(source.sizeBytes)}` : ''}</p>}
      {material.description && <p className={linkStyles.purpose}>{material.kind === 'link' && <span className={linkStyles.label}>이 링크를 추가한 이유</span>}<span>{material.description}</span></p>}
    </div>}

    {material.status === 'processing' && <div ref={keepFocus}>{material.job && jobControls
      ? jobControls
      : <p className={styles.jobFallback} role="status">{link ? '본문 읽기 상태를 확인하고 있어요.' : '분석 상태를 확인하고 있어요.'}</p>}</div>}

    {material.status === 'failed' && <div className={styles.state} ref={keepFocus}>
      <p>{link ? '링크 본문을 읽지 못했어요' : '자료를 분석하지 못했어요'}</p>
      <p className={styles.stateMessage} role="alert">{canceled ? (link ? '본문 읽기를 취소했어요' : '분석을 취소했어요') : jobErrorMessages[error?.code ?? ''] ?? error?.message ?? '분석 중 문제가 생겼어요'}</p>
      {/* 읽지 못한 링크는 준비된 자료가 아니라서 발표 구성에서 고를 수 없다 */}
      <p className={styles.stateMessage}>{link
        ? '이 링크는 발표 구성의 근거로 쓰지 않아요. 원본 페이지를 새 탭에서 열어 보고 필요한 내용은 노트로 붙여 넣어 주세요.'
        : material.kind === 'file' ? '올린 파일은 그대로 있어요. 다시 분석할 수 있어요.' : '입력한 주소와 설명은 그대로 있어요.'}</p>
      <RequestError error={retryError} />
      <div className={styles.actions}>
        {link && onPasteMemo && <Button variant={retryable ? 'secondary' : 'primary'} onClick={onPasteMemo}>노트로 붙여 넣기</Button>}
        {retryable
          ? <Button id={retryId} loading={retrying} onClick={onRetry}>다시 시도</Button>
          : !link && <p>다시 시도해도 같은 결과가 나와요. 자료를 삭제하고 다른 자료로 추가해 주세요</p>}
      </div>
    </div>}

    {summary}
    {children}
  </>
}

// 자료 관리 메뉴
function ManageMenu({ material, onManage }: {
  material: Material; onManage: (action: ManageAction) => void
}) {
  const reasonId = useId()
  return <Menu label="자료 관리">{(close) => <>
    <Button variant="text" role="menuitem" onClick={() => { close(true); onManage('rename') }}>이름 변경</Button>
    <Button variant="text" role="menuitem" className={styles.dangerText} aria-describedby={material.canDelete ? undefined : reasonId}
      disabled={!material.canDelete} onClick={() => { close(true); onManage('delete') }}>삭제</Button>
    {!material.canDelete && <p id={reasonId}>소유자와 자료를 추가한 사람만 삭제할 수 있어요</p>}
  </>}</Menu>
}
