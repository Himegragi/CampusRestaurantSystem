import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, NetworkError } from '../api/client'

// NFR-006：每個會改資料的操作都走這個 hook。
// idle → loading（按鈕停用）→ success（只在伺服器回 2xx 後）／error（伺服器訊息）／network（結果未確認）。

export type ActionState<T = unknown> =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'success'; data: T }
  | { phase: 'error'; message: string; error: unknown }
  | { phase: 'network'; message: string; error: NetworkError }

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: unknown; skipped?: boolean }

export interface UseAction<A extends unknown[], T> {
  state: ActionState<T>
  /** 為 true 時請停用按鈕 */
  pending: boolean
  /** 執行；執行中再次呼叫會被忽略（回傳 `{ ok: false, skipped: true }`） */
  run: (...args: A) => Promise<ActionResult<T>>
  reset: () => void
}

export function useAction<A extends unknown[], T>(fn: (...args: A) => Promise<T>): UseAction<A, T> {
  const [state, setState] = useState<ActionState<T>>({ phase: 'idle' })
  const fnRef = useRef(fn)
  const busy = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    fnRef.current = fn
  })
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const run = useCallback(async (...args: A): Promise<ActionResult<T>> => {
    if (busy.current) return { ok: false, error: undefined, skipped: true }
    busy.current = true
    if (mounted.current) setState({ phase: 'loading' })
    try {
      const data = await fnRef.current(...args)
      if (mounted.current) setState({ phase: 'success', data })
      return { ok: true, data }
    } catch (error) {
      if (mounted.current) {
        if (error instanceof NetworkError) {
          setState({ phase: 'network', message: error.message, error })
        } else if (error instanceof ApiError) {
          setState({ phase: 'error', message: error.message, error })
        } else {
          setState({ phase: 'error', message: '系統發生錯誤，請稍後再試', error })
        }
      }
      return { ok: false, error }
    } finally {
      busy.current = false
    }
  }, [])

  const reset = useCallback(() => setState({ phase: 'idle' }), [])

  return { state, pending: state.phase === 'loading', run, reset }
}
