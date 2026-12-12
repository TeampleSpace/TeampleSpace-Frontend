import { useEffect, useRef, useState } from 'react'
import { billingApi } from '../../../entities/billing/api.ts'
import { formatDate, formatWon } from '../../../entities/billing/model.ts'
import type { Transaction } from '../../../entities/billing/model.ts'
import { ApiError } from '../../../shared/api/client.ts'
import { Button } from '../../../shared/ui/Button.tsx'
import base from './BillingPage.module.css'
import plansStyles from './PlanSelection.module.css'
import { useLoad } from './useLoad.ts'

const firstPage = (signal: AbortSignal) => billingApi.transactions(null, signal)

// 결제는 승인과 실패, 환불된 결제를 나누고 환불 기록은 따로 적는다
const statusText: Record<Transaction['kind'], Record<Transaction['status'], string>> = {
  payment: { done: '결제 완료', failed: '결제 실패', canceled: '환불됨' },
  refund: { done: '환불', failed: '환불 실패', canceled: '환불 취소' },
}

// 영수증은 서버가 준 https 주소만 연다
function receiptHref(url: string | null) {
  if (!url) return undefined
  try { return new URL(url).protocol === 'https:' ? url : undefined } catch { return undefined }
}

export function TransactionList() {
  const first = useLoad(firstPage)
  // 더 보기로 받은 뒤쪽 기록과 다음 커서. 첫 쪽을 다시 읽으면 버린다
  const [rest, setRest] = useState<{ items: Transaction[]; cursor: string | null }>()
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreFailed, setMoreFailed] = useState(false)
  // 더 보기 뒤에는 새로 붙은 첫 줄로 포커스를 옮긴다. 마지막 쪽이면 버튼이 사라지기 때문이다
  const [focusId, setFocusId] = useState<string>()
  useEffect(() => { if (focusId) document.getElementById(`transaction-${focusId}`)?.focus() }, [focusId])

  // 처음 읽기를 다시 하면 내용이 바뀌는 동안 누른 버튼이 사라지니 결제 내역 칸에 포커스를 둔다
  const box = useRef<HTMLElement>(null)
  const items = [...(first.data?.items ?? []), ...(rest?.items ?? [])]
  const cursor = rest ? rest.cursor : first.data?.nextCursor ?? null

  async function more() {
    if (!cursor || loadingMore) return
    setLoadingMore(true)
    setMoreFailed(false)
    try {
      const page = await billingApi.transactions(cursor)
      setRest({ items: [...(rest?.items ?? []), ...page.items], cursor: page.nextCursor })
      setFocusId(page.items[0]?.id)
    } catch (error) {
      // 커서를 받지 않으면 처음부터 다시 읽는다
      if (error instanceof ApiError && error.code === 'INVALID_CURSOR') {
        setRest(undefined)
        first.retry()
      } else setMoreFailed(true)
    } finally {
      setLoadingMore(false)
    }
  }

  return <section ref={box} tabIndex={-1} className={`${base.plan} ${base.history} ${base.focusable}`} aria-labelledby="manage-history">
    <h2 id="manage-history">결제 내역</h2>
    {first.loading ? <p role="status" className={plansStyles.notice}>결제 내역을 불러오고 있어요</p>
      : !first.data ? <div role="alert" className={`${plansStyles.notice} ${plansStyles.failed}`}>
        <p>결제 내역을 불러오지 못했어요</p>
        <Button variant="text" onClick={() => { box.current?.focus(); first.retry() }}>다시 시도</Button>
      </div>
        : items.length === 0 ? <div>
          <p className={base.status}>아직 결제 내역이 없어요</p>
          <p className={base.note}>구독을 시작하면 결제일과 금액, 영수증을 여기에서 볼 수 있어요</p>
        </div>
          : <>
            {/* 좁은 화면에서는 표를 가로로 넘겨 본다 */}
            <div className={base.tableScroll} tabIndex={0} role="region" aria-labelledby="manage-history">
              <table>
                <thead><tr><th scope="col">결제일</th><th scope="col">내용</th><th scope="col">금액</th><th scope="col">상태</th><th scope="col">영수증</th></tr></thead>
                <tbody>
                  {items.map((item) => {
                    const status = statusText[item.kind][item.status]
                    const href = receiptHref(item.receiptUrl)
                    return <tr key={item.id} id={`transaction-${item.id}`} tabIndex={-1}>
                      <td>{formatDate(item.occurredAt)}</td>
                      <td><span className={base.item}>{item.description}{item.testMode && <span className={plansStyles.test}>테스트</span>}</span></td>
                      <td>{formatWon(item.amountMinor)}</td>
                      <td data-tone={item.status === 'failed' ? 'failed' : undefined}>{status}</td>
                      <td>{href && <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`${formatDate(item.occurredAt)} ${status} 영수증 보기, 새 창`}>보기</a>}</td>
                    </tr>
                  })}
                </tbody>
              </table>
            </div>
            {moreFailed && <p role="alert" className={`${plansStyles.notice} ${plansStyles.failed}`}>결제 내역을 더 불러오지 못했어요</p>}
            {/* 실패해도 같은 버튼을 다시 시도로 바꿔 써서 누른 자리에 포커스가 남는다 */}
            {cursor && <Button className={base.more} variant="text" loading={loadingMore} onClick={() => void more()}>{moreFailed ? '다시 시도' : '더 보기'}</Button>}
          </>}
  </section>
}
