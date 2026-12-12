import { useContext, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { usageLimitEvent } from '../../../shared/api/client.ts'
import type { UsageLimit, UsageLimitNotice as Notified } from '../../../shared/api/client.ts'
import { Button } from '../../../shared/ui/Button.tsx'
import buttons from '../../../shared/ui/Button.module.css'
import { Modal } from '../../../shared/ui/Modal.tsx'
import modal from '../../../shared/ui/Modal.module.css'
import { SessionContext } from '../../../entities/session/sessionContext.ts'
import { billingApi } from '../../../entities/billing/api.ts'
import { formatDate, formatSize, planName } from '../../../entities/billing/model.ts'
import { useLoad } from './useLoad.ts'

// 한 단계 위 플랜. 아직 모르면 undefined, 가장 높은 플랜이면 null
type Next = { name: string; limit: number | null } | null | undefined
type Line = string | false | null | undefined
type Text = { title: string; first: Line[]; second: Line[] }

const plan = (usage: UsageLimit) => `${planName(usage.planKey)} 플랜`
const top = (usage: UsageLimit, next: Next) => next === null && `${plan(usage)}의 한도예요`

// 횟수 한도의 위 플랜 안내. 무료는 위 플랜의 한도를, 유료는 바로 더 쓸 수 있는 횟수를 적는다
function more(usage: UsageLimit, next: Next) {
  if (!next) return top(usage, next)
  if (next.limit === null) return `${next.name} 플랜으로 바꾸면 제한 없이 쓸 수 있어요`
  return usage.planKey === 'free'
    ? `${next.name} 플랜으로 바꾸면 월 ${next.limit}회까지 쓸 수 있어요`
    : `${next.name} 플랜으로 바꾸면 바로 ${next.limit - usage.used}회를 더 쓸 수 있어요`
}

const monthly = (title: string, still: string) => (usage: UsageLimit, next: Next): Text => ({
  title,
  first: [`${plan(usage)}의 월 ${usage.limit}회를 다 썼어요`, usage.resetsAt && `${formatDate(usage.resetsAt)}에 다시 채워져요`],
  second: [more(usage, next), still],
})

// 한도 이름별 문구. 모르는 이름은 일반 안내를 쓴다
const texts: Record<string, (usage: UsageLimit, next: Next, fileBytes?: number) => Text> = {
  presentationGeneration: monthly('이번 달 PPT 생성을 모두 썼어요', '이미 만든 PPT의 수정과 내보내기는 지금도 할 수 있어요'),
  materialAi: monthly('이번 달 자료 요약과 조사를 모두 썼어요', '자료 추가와 메모 작성은 지금도 할 수 있어요'),
  ownedProjects: (usage, next) => ({
    title: '프로젝트를 더 만들 수 없어요',
    first: [`${plan(usage)}에서 직접 만들 수 있는 프로젝트는 ${usage.limit}개까지예요`, `지금 ${usage.used}개를 소유하고 있어요`],
    second: [top(usage, next), '프로젝트를 삭제하거나 소유권을 넘기면 다시 만들 수 있어요', '초대받은 프로젝트 참여에는 제한이 없어요'],
  }),
  uploadBytes: (usage, next, fileBytes) => ({
    title: '자료를 더 올릴 수 없어요',
    first: [`${plan(usage)}의 업로드 용량 ${formatSize(usage.limit)} 중 ${formatSize(usage.used)}를 쓰고 있어요`,
      `이 파일${fileBytes === undefined ? '' : `(${formatSize(fileBytes)})`}을 올리면 한도를 넘어요`],
    second: [top(usage, next), '올린 자료를 지우면 다시 올릴 수 있어요',
      next && `${next.name} 플랜은 ${next.limit === null ? '제한이 없어요' : `${formatSize(next.limit)}까지예요`}`, '이미 올린 자료는 그대로 볼 수 있어요'],
  }),
}
const unknown: Text = { title: '지금 플랜의 한도에 닿았어요', first: ['플랜을 바꾸면 더 쓸 수 있어요'], second: [] }
const sentences = (lines: Line[]) => lines.filter(Boolean).join('. ')

// 한도 초과로 거절된 요청을 안내한다. 요청을 보낸 화면의 입력은 그대로 남는다
export function UsageLimitNotice() {
  // 세션이 없는 화면은 결제 설정을 알 수 없으니 꺼진 것으로 본다
  const enabled = useContext(SessionContext)?.capabilities?.featureFlags.billing === true
  const [notice, setNotice] = useState<Notified>()
  useEffect(() => {
    const show = (event: Event) => setNotice((event as CustomEvent<Notified>).detail)
    window.addEventListener(usageLimitEvent, show)
    return () => window.removeEventListener(usageLimitEvent, show)
  }, [])
  // 결제 설정이 꺼진 서버는 한도를 적용하지 않으므로 안내하지 않는다
  return enabled && notice ? <Notice notice={notice} onClose={() => setNotice(undefined)} /> : null
}

function Notice({ notice: { usage, body }, onClose }: { notice: Notified; onClose: () => void }) {
  const load = useLoad(billingApi.plans)
  const plans = load.data?.plans
  const index = plans?.findIndex((item) => item.planKey === usage.planKey) ?? -1
  const above = index < 0 ? undefined : plans?.[index + 1]
  const next: Next = index < 0 ? undefined
    : above ? { name: planName(above.planKey), limit: above.limits[usage.metric] ?? null } : null
  const fileBytes = (body as { sizeBytes?: unknown } | undefined)?.sizeBytes
  const text = texts[usage.metric]?.(usage, next, typeof fileBytes === 'number' ? fileBytes : undefined) ?? unknown
  const second = sentences(text.second)
  // 버튼이 바뀌어 포커스를 잃지 않도록 요금제를 읽은 뒤에 연다. 읽지 못해도 연다
  if (load.loading) return null
  // 가장 높은 플랜은 바꿀 플랜이 없어 닫기만 둔다
  return <Modal open size="confirm" title={text.title} description={sentences(text.first)} onClose={onClose}
    footer={<>
      {next !== null && <Link className={`${buttons.button} ${buttons.primary}`} to="/account/subscription" onClick={onClose} data-autofocus>
        {usage.planKey === 'free' ? '플랜 보기' : '플랜 변경'}
      </Link>}
      <Button variant={next === null ? 'primary' : 'secondary'} onClick={onClose} data-autofocus={next === null || undefined}>닫기</Button>
    </>}>
    {second && <p className={modal.description}>{second}</p>}
  </Modal>
}
