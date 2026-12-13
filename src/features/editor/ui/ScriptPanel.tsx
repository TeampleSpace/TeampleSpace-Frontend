import { useId, useRef, useState } from 'react'
import { ApiError } from '../../../shared/api/client.ts'
import { Button } from '../../../shared/ui/Button.tsx'
import { errorMessage } from '../../../shared/ui/errorMessage.ts'
import { JobProgress } from '../../../entities/material/JobProgress.tsx'
import { formatWhen } from '../../../entities/material/model.ts'
import type { Slide } from '../../../entities/presentation/schema.ts'
import { active } from '../script.ts'
import type { ScriptControl } from '../script.ts'
import editor from './SlideEditor.module.css'
import styles from './ScriptPanel.module.css'

const collapsedKey = 'teamplespace.scriptCollapsed'

function readCollapsed() {
  try { return localStorage.getItem(collapsedKey) === '1' } catch { return false }
}

// 편집 영역 아래의 발표 대본. 고른 슬라이드의 키워드와 전환 멘트를 보여 주고 발표 전체의 대본을 만든다
export function ScriptPanel({ control, slide, slideCount, online }: {
  control: ScriptControl
  slide: Slide
  slideCount: number
  online: boolean
}) {
  const { script, loadError, job, creating, createError, canceling, cancelError, create, cancel, reload } = control
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const bodyId = useId()
  const head = useRef<HTMLDivElement>(null)
  const generated = script?.generation != null
  const running = active(job)
  // 한도 초과는 앱 껍데기의 한도 안내가 알리므로 실패 칸을 띄우지 않는다
  const limited = createError instanceof ApiError && !!createError.usageLimit
  const failed = !running && (createError !== undefined && !limited || job?.status === 'failed')
  const detail = createError instanceof ApiError ? errorMessage(createError)
    : createError === undefined && job?.status === 'failed' ? job.error?.message : undefined
  const entry = script?.slides.find((item) => item.slideId === slide.id)
  const staleCount = generated ? script.slides.filter((item) => item.stale).length : 0
  const madeAt = job?.status === 'succeeded' && job.finishedAt ? formatWhen(job.finishedAt) : ''
  const outdated = generated && !!entry?.stale && entry.keywords.length > 0

  function toggle() {
    const next = !collapsed
    setCollapsed(next)
    try { localStorage.setItem(collapsedKey, next ? '1' : '0') } catch { /* 저장이 막혀도 이번 화면에서는 유지한다 */ }
  }

  // 알림 안의 버튼은 누르면 알림과 함께 사라지므로 제목 줄의 버튼으로 포커스를 옮긴다
  function fromAlert(action: () => void) {
    return () => {
      Array.from(head.current?.querySelectorAll('button') ?? []).find((button) => !button.disabled)?.focus()
      action()
    }
  }

  return (
    <section aria-label="발표 대본" className={styles.panel}>
      <div ref={head} className={styles.head}>
        <div className={styles.title}>
          <h3>발표 대본</h3>
          {outdated && <span className={styles.badge}>오래됨</span>}
        </div>
        <div className={styles.actions}>
          {!running && (staleCount > 0
            ? <span className={styles.stale}>오래된 대본 {staleCount}장</span>
            : madeAt && <span role="status" className={styles.meta}>{madeAt}에 만듦</span>)}
          {running ? (
            <Button variant="text" loading={canceling || !!job?.cancelRequestedAt} disabled={!online} onClick={() => void cancel()}>
              만들기 취소
            </Button>
          ) : (
            <Button variant="secondary" loading={creating} disabled={!online || !script} onClick={() => void create()}>
              {generated ? '대본 다시 만들기' : '대본 만들기'}
            </Button>
          )}
          <Button variant="text" aria-expanded={!collapsed} aria-controls={bodyId} onClick={toggle}>
            {collapsed ? '펼치기' : '접기'}
          </Button>
        </div>
      </div>
      <div id={bodyId} hidden={collapsed} className={styles.body}>
        {/* 이미 읽은 대본이 있어도 다시 읽기나 작업 조회가 막히면 알리고 다시 불러오게 한다 */}
        {loadError !== undefined && (
          <div role="alert" className={editor.notice}>
            <p>{script ? '발표 대본을 다시 불러오지 못했어요. 보이는 대본은 이전 내용일 수 있어요' : '발표 대본을 불러오지 못했어요'}</p>
            <Button variant="secondary" onClick={fromAlert(reload)}>다시 불러오기</Button>
          </div>
        )}
        {!script ? (loadError === undefined && <p className={styles.hint}>발표 대본을 불러오고 있어요</p>) : (
          <>
            {failed && (
              <div role="alert" className={editor.notice}>
                <p>{generated ? '발표 대본을 만들지 못했어요. 이전 대본은 그대로 있어요' : '발표 대본을 만들지 못했어요'}</p>
                {detail && <p>{detail}</p>}
                <Button variant="secondary" loading={creating} disabled={!online} onClick={fromAlert(() => void create())}>다시 시도</Button>
              </div>
            )}
            {cancelError !== undefined && <p role="alert" className={styles.error}>만들기를 취소하지 못했어요. 대본은 계속 만들고 있어요</p>}
            {running && job && (
              <div className={styles.running}>
                <p>슬라이드 {slideCount}장의 대본을 만들고 있어요</p>
                <JobProgress job={job} label="발표 대본 만들기 진행률" />
              </div>
            )}
            {!generated ? (
              !running && !failed && <p className={styles.hint}>슬라이드마다 말할 키워드와 다음 장으로 넘어가는 멘트를 만들어요</p>
            ) : !entry || (entry.keywords.length === 0 && entry.stale) ? (
              // 서버는 나중에 추가한 슬라이드와 만들 때 비어 있다가 글이 생긴 슬라이드를 같은 값으로 준다
              <p className={styles.hint}>대본을 만든 뒤에 추가했거나 글이 생긴 슬라이드예요. 다시 만들면 이 슬라이드도 들어가요</p>
            ) : entry.keywords.length === 0 ? (
              <p className={styles.hint}>슬라이드에 내용이 없어 키워드를 만들지 않았어요</p>
            ) : (
              <>
                {entry.stale && <p className={styles.staleNote}>대본을 만든 뒤 이 슬라이드가 바뀌었어요</p>}
                <h4>키워드</h4>
                {/* 새로 만든 대본이 나타날 때 조사 대화와 같은 등장 효과를 다시 보인다 */}
                <ul key={madeAt} className={`${styles.chips} motion-enter`}>
                  {entry.keywords.map((keyword, position) => <li key={position}>{keyword}</li>)}
                </ul>
                {entry.transition && (
                  <>
                    <h4>전환 멘트</h4>
                    <p key={madeAt} className={`${styles.transition} motion-enter`}>{entry.transition}</p>
                  </>
                )}
              </>
            )}
          </>
        )}
      </div>
    </section>
  )
}
