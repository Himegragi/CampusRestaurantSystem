import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ApiError, api, setUnauthenticatedHandler } from '../api/client'
import type { Account } from '../api/types'

export const SESSION_EXPIRED_MESSAGE = '登入已失效，請重新登入'

export type AuthStatus = 'loading' | 'anonymous' | 'authenticated'

export interface AuthValue {
  status: AuthStatus
  /** GET /auth/me 的結果；未登入時為 null */
  account: Account | null
  /** 讀取目前登入狀態失敗（不是 401）或使用中登入失效時的訊息，顯示在登入頁 */
  error: string | null
  /** 重新讀取 GET /auth/me（登入成功後呼叫） */
  refresh: () => Promise<void>
  /** POST /auth/logout；失敗時拋出，由呼叫端（useAction）顯示 */
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthValue | null>(null)

/** 讀取登入狀態失敗時，登入頁要顯示的訊息；401 只代表尚未登入，不算錯誤 */
function meErrorMessage(e: unknown): string | null {
  if (e instanceof ApiError && e.status === 401) return null
  if (e instanceof Error) return e.message
  return null
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('loading')
  const [account, setAccount] = useState<Account | null>(null)
  const [error, setError] = useState<string | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const refresh = useCallback(async () => {
    try {
      const me = await api.get<Account>('/auth/me')
      if (!mounted.current) return
      setAccount(me)
      setError(null)
      setStatus('authenticated')
    } catch (e) {
      if (!mounted.current) return
      setAccount(null)
      setStatus('anonymous')
      setError(meErrorMessage(e))
    }
  }, [])

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout', {})
    } catch (e) {
      // 401 代表 Session 本來就失效，視同已登出
      if (!(e instanceof ApiError && e.status === 401)) throw e
    }
    if (!mounted.current) return
    setAccount(null)
    setError(null)
    setStatus('anonymous')
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // 使用中 Session 失效（FR-002）：任何 API 回 401 就視為未登入，由 App 導向登入頁。
  // 用 layout effect，才會早於頁面在 effect 裡送出的第一個請求
  useLayoutEffect(() => {
    if (status !== 'authenticated') return
    let active = true
    setUnauthenticatedHandler(() => {
      if (!active) return
      setAccount(null)
      setError(SESSION_EXPIRED_MESSAGE)
      setStatus('anonymous')
    })
    return () => {
      active = false
      setUnauthenticatedHandler(null)
    }
  }, [status])

  const value = useMemo(
    () => ({ status, account, error, refresh, logout }),
    [status, account, error, refresh, logout],
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth 必須在 AuthProvider 內使用')
  return ctx
}
