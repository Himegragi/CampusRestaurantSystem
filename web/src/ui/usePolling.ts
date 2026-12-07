import { useCallback, useEffect, useRef, useState } from 'react'

// SDS 3.3.2：每 5 秒查詢；上一個請求未回來就跳過；每個請求 4 秒逾時；
// 連續兩次失敗 → stale；key 改變或卸載時停止並丟棄舊回應；回到前景或網路恢復時立刻查詢。

export const STALE_MESSAGE = '連線中斷，狀態可能不是最新'

export interface PollingOptions {
  intervalMs?: number
  timeoutMs?: number
}

export interface PollingResult<T> {
  /** 最近一次成功的資料；key 改變後在新資料回來前為 undefined */
  data: T | undefined
  /** 最近一次失敗的錯誤（成功後清除） */
  error: unknown
  /** 連續兩次失敗；頁面應顯示 STALE_MESSAGE */
  stale: boolean
  /** 目前 key 還沒有任何回應 */
  loading: boolean
  /** 立刻重新查詢（例如操作成功後）；會放棄進行中的請求 */
  refresh: () => void
}

interface State<T> {
  key: string
  data: T | undefined
  error: unknown
  stale: boolean
  loading: boolean
}

export class PollingTimeoutError extends Error {
  constructor() {
    super('查詢逾時')
    this.name = 'PollingTimeoutError'
  }
}

export function usePolling<T>(
  key: string,
  fetcher: (signal: AbortSignal) => Promise<T>,
  { intervalMs = 5000, timeoutMs = 4000 }: PollingOptions = {},
): PollingResult<T> {
  const [state, setState] = useState<State<T>>({
    key,
    data: undefined,
    error: null,
    stale: false,
    loading: true,
  })
  const fetcherRef = useRef(fetcher)
  const refreshRef = useRef<() => void>(() => {})
  useEffect(() => {
    fetcherRef.current = fetcher
  })

  useEffect(() => {
    let active = true
    let inFlight = false
    let failures = 0
    let current: AbortController | null = null

    const start = () => {
      if (!active || inFlight) return
      inFlight = true
      const ctl = new AbortController()
      current = ctl
      const timer = setTimeout(() => ctl.abort(), timeoutMs)
      // 就算 fetcher 不理會 signal，逾時時也要結束這次請求
      new Promise<T>((resolve, reject) => {
        ctl.signal.addEventListener('abort', () => reject(new PollingTimeoutError()), { once: true })
        Promise.resolve()
          .then(() => fetcherRef.current(ctl.signal))
          .then(resolve, reject)
      }).then(
        (data) => {
          clearTimeout(timer)
          if (!active || current !== ctl) return
          inFlight = false
          failures = 0
          setState({ key, data, error: null, stale: false, loading: false })
        },
        (error: unknown) => {
          clearTimeout(timer)
          if (!active || current !== ctl) return
          inFlight = false
          failures += 1
          setState((s) => ({
            key,
            data: s.key === key ? s.data : undefined,
            error,
            stale: failures >= 2,
            loading: false,
          }))
        },
      )
    }

    const restart = () => {
      if (current) current.abort()
      current = null
      inFlight = false
      start()
    }
    refreshRef.current = restart

    const onVisible = () => {
      if (document.visibilityState === 'visible') start()
    }
    const onOnline = () => start()

    start()
    const timer = setInterval(start, intervalMs)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    return () => {
      active = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
      current?.abort()
      current = null
    }
  }, [key, intervalMs, timeoutMs])

  const refresh = useCallback(() => refreshRef.current(), [])

  const own = state.key === key
  return {
    data: own ? state.data : undefined,
    error: own ? state.error : null,
    stale: own ? state.stale : false,
    loading: own ? state.loading : true,
    refresh,
  }
}
