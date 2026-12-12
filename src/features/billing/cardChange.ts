import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { billingApi, unsettled } from '../../entities/billing/api.ts'
import { ApiError } from '../../shared/api/client.ts'
import { errorMessage } from '../../shared/ui/errorMessage.ts'
import { openCardRegistration, rememberCheckout } from './toss.ts'

// 결제 수단 변경을 시작해 카드 등록창을 연다. 카드는 돌아온 화면에서 서버가 새 카드를 확인한 뒤에만 바뀐다
// onRejected는 서버가 구독 상태 때문에 거절했을 때 화면이 구독을 다시 읽게 한다
export function useCardChange(onRejected?: () => void) {
  const navigate = useNavigate()
  const [opening, setOpening] = useState(false)
  const [problem, setProblem] = useState<unknown>()
  const lock = useRef(false)
  // 응답을 받지 못해 다시 누르면 같은 결제를 돌려받도록 같은 키를 쓴다
  const key = useRef<string | undefined>(undefined)
  // 기다리는 동안 다른 화면으로 가면 카드 등록창으로 끌고 가지 않는다
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  async function start() {
    if (lock.current) return
    lock.current = true
    setOpening(true)
    setProblem(undefined)
    key.current ??= crypto.randomUUID()
    try {
      const started = await billingApi.startCardChange(key.current)
      // 다음 변경은 새 결제로 시작한다. 같은 키면 끝난 결제를 돌려받는다
      key.current = undefined
      if (!alive.current) return
      rememberCheckout(started)
      // 결제 서비스 화면으로 옮겨 가는 동안 버튼을 막아 둔다
      await openCardRegistration(started, (path) => navigate(path))
    } catch (error) {
      // 서버가 거절했으면 다음에는 새 요청으로 보낸다. 결과를 모르면 같은 키로 다시 보낸다
      if (error instanceof ApiError && !unsettled(error)) {
        key.current = undefined
        if (error.code === 'BILLING_SUBSCRIPTION_NOT_ACTIVE') onRejected?.()
      }
      lock.current = false
      setOpening(false)
      setProblem(error)
    }
  }

  return { start, opening, problem: problem === undefined ? undefined : cardChangeText(problem) }
}

// 카드는 시작 단계에서 바뀌지 않으니 기존 카드가 그대로라고 적는다
function cardChangeText(error: unknown) {
  const code = error instanceof ApiError ? error.code : undefined
  if (code === 'RATE_LIMITED') return errorMessage(error)
  if (code === 'BILLING_SUBSCRIPTION_NOT_ACTIVE') return '구독 상태가 바뀌어 결제 수단을 바꿀 수 없어요. 기존 카드는 그대로예요'
  if (code === 'BILLING_CHECKOUT_IN_PROGRESS') return '처리 중인 결제가 있어 지금은 바꿀 수 없어요. 결제가 끝난 뒤 다시 시도해 주세요'
  return '카드 등록창을 열지 못했어요. 기존 카드는 그대로예요'
}
