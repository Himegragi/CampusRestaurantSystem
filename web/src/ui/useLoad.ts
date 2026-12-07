import { useCallback, useEffect, useRef, useState } from 'react'
import { isAbortError } from '../api/client'

// 一次性載入（不輪詢）：頁面進入時查一次，之後由呼叫端 reload() 或 setData() 更新。
export interface Loaded<T> {
  data: T | undefined
  /** 載入失敗時的訊息（伺服器 message 或「連線中斷，結果未確認」） */
  error: string | null
  loading: boolean
  reload: () => void
  setData: (next: T) => void
}

export function useLoad<T>(fetcher: (signal: AbortSignal) => Promise<T>): Loaded<T> {
  const [data, setData] = useState<T | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)
  const fetcherRef = useRef(fetcher)
  useEffect(() => {
    fetcherRef.current = fetcher
  })

  useEffect(() => {
    const ctl = new AbortController()
    setLoading(true)
    fetcherRef
      .current(ctl.signal)
      .then((d) => {
        if (ctl.signal.aborted) return
        setData(d)
        setError(null)
        setLoading(false)
      })
      .catch((e: unknown) => {
        if (ctl.signal.aborted || isAbortError(e)) return
        setError(e instanceof Error && e.message ? e.message : '系統發生錯誤，請稍後再試')
        setLoading(false)
      })
    return () => ctl.abort()
  }, [tick])

  const reload = useCallback(() => setTick((t) => t + 1), [])
  return { data, error, loading, reload, setData }
}
