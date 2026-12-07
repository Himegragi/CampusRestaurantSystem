import { useCallback, useEffect, useState } from 'react'
import { api, isAbortError } from '../api/client'

export interface FetchState<T> {
  data: T | undefined
  error: unknown
  loading: boolean
  reload: () => void
}

/** 進頁面時查一次（不輪詢）；path 改變就重查 */
export function useFetch<T>(path: string): FetchState<T> {
  const [state, setState] = useState<{ path: string; data?: T; error?: unknown }>({ path: '' })
  const [nonce, setNonce] = useState(0)
  useEffect(() => {
    const ctl = new AbortController()
    api.get<T>(path, { signal: ctl.signal }).then(
      (data) => setState({ path, data }),
      (error: unknown) => {
        if (!isAbortError(error)) setState({ path, error })
      },
    )
    return () => ctl.abort()
  }, [path, nonce])
  const reload = useCallback(() => setNonce((n) => n + 1), [])
  const own = state.path === path
  return {
    data: own ? state.data : undefined,
    error: own ? state.error : undefined,
    loading: !own || (state.data === undefined && state.error === undefined),
    reload,
  }
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : '系統發生錯誤，請稍後再試'
}
