import { useEffect, useId, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import styles from './Modal.module.css'

type Props = {
  open: boolean
  title: string
  description?: string
  // dialog는 짧은 안내에 쓰는 560px, confirm은 확인과 진행에 쓰는 640px,
  // form은 입력이 여러 개인 760px 모달, viewer는 원문을 보는 960px 모달이다
  // preview는 왼쪽에 큰 미리보기, 오른쪽에 제목과 설명, 동작을 두는 1120px 모달이다
  size?: 'dialog' | 'confirm' | 'form' | 'viewer' | 'team' | 'invite' | 'preview'
  minHeight?: number
  onClose: () => void
  children?: ReactNode
  footer?: ReactNode
}

// ponytail: 브라우저 기본 dialog 사용. 포커스 가두기, 배경 비활성, Esc, 포커스 복귀를 기본 동작에 맡긴다.
// 원문 팝업처럼 겹치는 오버레이의 복귀 문맥이 필요해지면 Radix 도입을 검토한다
export function Modal({
  open,
  title,
  description,
  size = 'dialog',
  minHeight,
  onClose,
  children,
  footer,
}: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const descriptionId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
      // 기본 선택으로 표시한 요소가 있으면 그곳으로 포커스를 옮긴다
      dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    }
    if (open && !dialog.contains(document.activeElement)) {
      dialog.querySelector<HTMLElement>('[data-autofocus], button, a[href], input, textarea')?.focus()
    }
    if (!open && dialog.open) dialog.close()
  }, [open, title])
  // 열린 채로 화면에서 빠질 때도 먼저 닫아서 포커스를 호출한 곳으로 돌려준다
  useLayoutEffect(() => {
    const dialog = ref.current
    return () => { if (dialog?.open) dialog.close() }
  }, [])

  const descriptionText = description && (
    <p id={descriptionId} className={styles.description}>
      {description}
    </p>
  )

  return (
    <dialog
      ref={ref}
      className={[styles.dialog, styles[size]].join(' ')}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        // 파일 창을 닫을 때 input의 cancel이 올라오므로 창 자신의 취소만 받는다
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        // 배경을 누르면 닫는다
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className={styles.panel} style={minHeight ? { minHeight: `min(${minHeight}px, calc(100dvh - 32px))` } : undefined}>
        <header className={styles.header}>
          <div className={styles.titles}>
            <h2 id={titleId} className={styles.title}>
              {title}
            </h2>
            {/* 입력 모달은 설명을 제목 바로 아래에 둔다 */}
            {(size === 'form' || size === 'viewer' || size === 'invite') && descriptionText}
          </div>
          <button type="button" className={styles.close} aria-label="닫기" onClick={onClose}><span aria-hidden="true" /></button>
        </header>
        {size !== 'form' && size !== 'viewer' && size !== 'invite' && descriptionText}
        {children && <div className={styles.content}>{children}</div>}
        {footer && <footer className={styles.footer} style={minHeight ? { marginTop: 'auto' } : undefined}>{footer}</footer>}
      </div>
    </dialog>
  )
}
