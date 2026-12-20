import { act, render } from '@testing-library/react'
import { vi } from 'vitest'
import { App } from '@web/app/App'

// C 層的假後端：以 vi.stubGlobal 取代 fetch，依「方法 + 路徑」回應，並記錄每個請求。
// C 層只能證明前端怎麼處理回應；伺服器的行為以 I 層（tests/server/integration）為準。

export interface Req {
  method: string
  path: string
  body: any
  headers: Record<string, string>
  signal?: AbortSignal
}
type Handler = (req: Req) => Response | Promise<Response>

export const json = (status: number, body?: unknown, headers: Record<string, string> = {}): Response =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })

/** 模擬斷線（fetch 本身失敗） */
export const netFail = (): never => {
  throw new TypeError('Failed to fetch')
}

export function deferred<T = Response>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** 永遠不回應，但會在 signal 中止時失敗（模擬逾時） */
export const hang = (req: Req): Promise<Response> =>
  new Promise((_, reject) => req.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))

export type Role = 'STUDENT' | 'MERCHANT' | 'ADMIN'
export const ACCOUNTS = {
  STUDENT: { accountId: 1, email: 'student@campus.test', role: 'STUDENT', merchantId: null },
  MERCHANT: { accountId: 2, email: 'shop@campus.test', role: 'MERCHANT', merchantId: 1 },
  ADMIN: { accountId: 3, email: 'admin@campus.test', role: 'ADMIN', merchantId: null },
} as const

export class FakeApi {
  readonly calls: Req[] = []
  private routes: Array<{ method: string; path: string | RegExp; handler: Handler }> = []

  /** role 為 null 時 /auth/me 回 401（未登入） */
  constructor(role: Role | null = 'STUDENT') {
    this.on('GET', '/auth/me', () =>
      role ? json(200, ACCOUNTS[role]) : json(401, { code: 'UNAUTHENTICATED', message: '請先登入' }),
    )
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
        const req: Req = {
          method: init.method ?? 'GET',
          path: String(input),
          body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
          headers: { ...(init.headers as Record<string, string>) },
          signal: init.signal ?? undefined,
        }
        this.calls.push(req)
        // 後加的路由優先，測試可以覆寫預設回應
        for (const r of [...this.routes].reverse()) {
          if (r.method !== req.method) continue
          const ok = typeof r.path === 'string' ? (r.path.includes('?') ? req.path === r.path : req.path.split('?')[0] === r.path) : r.path.test(req.path)
          if (ok) return r.handler(req)
        }
        return json(501, { code: 'UNMATCHED', message: `測試沒有設定 ${req.method} ${req.path}` })
      }),
    )
  }

  /** handler 可以是函式，或直接給 200 的回應主體 */
  on(method: string, path: string | RegExp, handler: Handler | object | unknown[]): this {
    const h: Handler = typeof handler === 'function' ? (handler as Handler) : () => json(200, handler)
    this.routes.push({ method, path, handler: h })
    return this
  }

  /** 依序回應：第 n 次呼叫用第 n 個，用完後重複最後一個 */
  sequence(method: string, path: string | RegExp, handlers: Handler[]): this {
    let i = 0
    return this.on(method, path, (req) => handlers[Math.min(i++, handlers.length - 1)](req))
  }

  /** 不是 GET 的請求（寫入） */
  writes(): Req[] {
    return this.calls.filter((c) => c.method !== 'GET')
  }

  count(method: string, prefix: string): number {
    return this.calls.filter((c) => c.method === method && c.path.startsWith(prefix)).length
  }
}

export function mountApp(hash: string) {
  window.location.hash = hash
  return render(<App />)
}

/** 搭配 vi.useFakeTimers()：讓計時器與 promise 前進 */
export const tick = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })

export const LOADING = '處理中…'
export const NETWORK = '連線中斷，結果未確認'
