import type { ErrorBody } from './types'

export const NETWORK_ERROR_MESSAGE = '連線中斷，結果未確認'
export const DEFAULT_TIMEOUT_MS = 10_000

/** 伺服器回了非 2xx；message 直接取自回應主體（SDS 2.2） */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: unknown
  readonly headers: Headers
  constructor(status: number, body: Partial<ErrorBody>, headers: Headers) {
    super(typeof body.message === 'string' && body.message ? body.message : '系統發生錯誤，請稍後再試')
    this.name = 'ApiError'
    this.status = status
    this.code = typeof body.code === 'string' ? body.code : `HTTP_${status}`
    this.details = body.details
    this.headers = headers
  }
  get isServerError(): boolean {
    return this.status >= 500
  }
  /** Retry-After 標頭（秒）；沒有或格式不對回傳 null */
  get retryAfterSeconds(): number | null {
    const raw = this.headers.get('Retry-After')
    if (raw === null || !/^\d+$/.test(raw.trim())) return null
    return Number(raw.trim())
  }
}

/** 沒有收到回應（斷線、逾時）：請求可能已被伺服器處理，結果未確認 */
export class NetworkError extends Error {
  constructor() {
    super(NETWORK_ERROR_MESSAGE)
    this.name = 'NetworkError'
  }
}

/** 登入期間收到 401 時的處理（由 AuthProvider 設定）；未登入時為 null */
let unauthenticatedHandler: (() => void) | null = null
export function setUnauthenticatedHandler(handler: (() => void) | null): void {
  unauthenticatedHandler = handler
}

export interface RequestOptions {
  headers?: Record<string, string>
  /** 呼叫端的中止訊號（例如 usePolling）；中止時拋出 AbortError，不算 NetworkError */
  signal?: AbortSignal
  timeoutMs?: number
}

async function request<T>(
  method: string,
  path: string,
  body: unknown,
  opts: RequestOptions,
): Promise<T> {
  // 記住送出當時的處理函式：上一次登入的請求晚到的 401，不會影響重新登入後的狀態
  const onUnauthenticated = unauthenticatedHandler
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  const external = opts.signal
  const onExternalAbort = () => controller.abort()
  if (external) {
    if (external.aborted) controller.abort()
    else external.addEventListener('abort', onExternalAbort, { once: true })
  }

  try {
    const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers }
    const init: RequestInit = {
      method,
      credentials: 'same-origin',
      headers,
      signal: controller.signal,
    }
    if (method !== 'GET') {
      // 後端所有寫入都要求 application/json，沒有內容時也送 {}
      headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(body ?? {})
    }

    let res: Response
    try {
      res = await fetch(path, init)
    } catch (e) {
      if (timedOut) throw new NetworkError()
      if (external?.aborted) throw e
      throw new NetworkError()
    }

    let text: string
    try {
      text = await res.text()
    } catch {
      if (!timedOut && external?.aborted) throw new DOMException('Aborted', 'AbortError')
      throw new NetworkError()
    }
    let parsed: unknown = undefined
    if (text) {
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = undefined
      }
    }
    if (!res.ok) {
      const errBody =
        typeof parsed === 'object' && parsed !== null ? (parsed as Partial<ErrorBody>) : {}
      if (res.status === 401) onUnauthenticated?.()
      throw new ApiError(res.status, errBody, res.headers)
    }
    return parsed as T
  } finally {
    clearTimeout(timer)
    external?.removeEventListener('abort', onExternalAbort)
  }
}

export const api = {
  get: <T>(path: string, opts: RequestOptions = {}) => request<T>('GET', path, undefined, opts),
  post: <T>(path: string, body?: unknown, opts: RequestOptions = {}) =>
    request<T>('POST', path, body, opts),
  patch: <T>(path: string, body?: unknown, opts: RequestOptions = {}) =>
    request<T>('PATCH', path, body, opts),
}

export function isAbortError(e: unknown): boolean {
  return e instanceof DOMException && e.name === 'AbortError'
}
