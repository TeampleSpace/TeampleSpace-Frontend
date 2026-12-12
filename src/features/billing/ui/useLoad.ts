import { useEffect, useState } from 'react'

// 요청 하나를 읽고 다시 시도할 수 있게 한다. 다시 시도하면 이전 결과를 내린다
export function useLoad<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{ attempt: number; data?: T; failed?: boolean }>()
  useEffect(() => {
    const controller = new AbortController()
    load(controller.signal).then(
      (data) => setResult({ attempt, data }),
      () => { if (!controller.signal.aborted) setResult({ attempt, failed: true }) },
    )
    return () => controller.abort()
  }, [attempt, load])
  const current = result?.attempt === attempt ? result : undefined
  return { loading: !current, data: current?.data, retry: () => setAttempt((value) => value + 1) }
}
