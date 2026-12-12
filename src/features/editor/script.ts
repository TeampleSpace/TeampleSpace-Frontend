import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../../shared/api/client.ts'
import { materialsApi } from '../../entities/material/api.ts'
import { isUncertain } from '../../entities/material/errors.ts'
import type { Job } from '../../entities/material/model.ts'
import { scriptApi } from '../../entities/presentation/script.ts'
import type { Script } from '../../entities/presentation/script.ts'

export const active = (job?: Job) => job?.status === 'queued' || job?.status === 'running'

// 같은 작업은 더 늦게 바뀐 쪽을, 다른 작업은 더 늦게 만든 쪽을 남긴다
function newer(current: Job | undefined, incoming: Job | null | undefined) {
  if (!incoming) return current
  if (!current) return incoming
  if (incoming.id === current.id) return incoming.updatedAt >= current.updatedAt ? incoming : current
  return incoming.createdAt >= current.createdAt ? incoming : current
}

// 발표 대본과 대본 작업. 슬라이드를 옮겨도 작업 조회가 이어지도록 편집기 바깥에서 쓴다
export function useScript(presentationId: string | undefined, version: number | undefined, enabled: boolean) {
  const [script, setScript] = useState<Script>()
  const [loadError, setLoadError] = useState<unknown>()
  const [job, setJob] = useState<Job>()
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<unknown>()
  const [canceling, setCanceling] = useState(false)
  const [cancelError, setCancelError] = useState<unknown>()
  // 작업이 끝났거나 다시 불러오기를 누르면 늘린다
  const [reloads, setReloads] = useState(0)
  // 마지막으로 읽은 문서 버전. 버전이 바뀔 때만 기다렸다 읽는다
  const seen = useRef<number | undefined>(undefined)
  const sending = useRef(false)
  // 응답을 못 받은 만들기 요청은 같은 키로 다시 보내 작업이 한 번만 돌게 한다
  const key = useRef<string | null>(null)

  // 문서가 바뀌면 서버가 정한 오래됨을 다시 읽는다. 입력이 이어지면 멈춘 뒤에 한 번만 읽는다
  useEffect(() => {
    if (!enabled || !presentationId) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const latest = await scriptApi.get(presentationId, controller.signal)
        setScript(latest)
        setLoadError(undefined)
        setJob((current) => newer(current, latest.job))
      } catch (reason) {
        if (!controller.signal.aborted) setLoadError(reason)
      }
    }, seen.current !== undefined && seen.current !== version ? 800 : 0)
    seen.current = version
    return () => { controller.abort(); clearTimeout(timer) }
  }, [enabled, presentationId, version, reloads])

  const runningId = active(job) ? job?.id : undefined
  useEffect(() => {
    if (!runningId) return
    const id = runningId
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    async function check() {
      let delay = 1500
      try {
        const latest = await materialsApi.job(id, controller.signal)
        if (controller.signal.aborted) return
        setJob((current) => newer(current, latest))
        if (!active(latest)) {
          setReloads((count) => count + 1)
          return
        }
      } catch (reason) {
        if (controller.signal.aborted) return
        // 권한을 잃었거나 작업이 없어지면 조회를 멈추고 다시 불러오기를 기다린다
        if (reason instanceof ApiError && reason.status < 500 && !reason.retryable) {
          setLoadError(reason)
          return
        }
        if (reason instanceof ApiError && reason.retryAfterSeconds) delay = Math.max(delay, reason.retryAfterSeconds * 1000)
      }
      timer = setTimeout(() => void check(), delay)
    }
    void check()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [runningId, reloads])

  async function create() {
    if (!presentationId || sending.current || active(job)) return
    sending.current = true
    key.current ??= crypto.randomUUID()
    setCreating(true)
    setCreateError(undefined)
    setCancelError(undefined)
    try {
      const created = await scriptApi.create(presentationId, key.current)
      key.current = null
      setJob((current) => newer(current, created))
    } catch (reason) {
      if (!isUncertain(reason)) key.current = null
      setCreateError(reason)
    } finally {
      sending.current = false
      setCreating(false)
    }
  }

  async function cancel() {
    if (!job || !active(job) || canceling) return
    setCanceling(true)
    setCancelError(undefined)
    try {
      const latest = await materialsApi.cancelJob(job.id)
      setJob((current) => newer(current, latest))
    } catch (reason) {
      setCancelError(reason)
    } finally {
      setCanceling(false)
    }
  }

  function reload() {
    setLoadError(undefined)
    setReloads((count) => count + 1)
  }

  return { script, loadError, job, creating, createError, canceling, cancelError, create, cancel, reload }
}
export type ScriptControl = ReturnType<typeof useScript>
