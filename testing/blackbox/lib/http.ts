import type { APIRequestContext } from '@playwright/test'

/** 一次 HTTP 回應，主體已嘗試解析成 JSON */
export interface Res<T = any> {
  status: number
  headers: Record<string, string>
  /** 所有 Set-Cookie 標頭（可能有多個） */
  setCookie: string[]
  text: string
  /** JSON 主體；不是 JSON 時為 undefined */
  body: T
}

export interface CallOptions {
  data?: unknown
  headers?: Record<string, string>
}

/** 對系統的一條 HTTP 連線（有自己的 cookie） */
export class Api {
  constructor(readonly ctx: APIRequestContext) {}

  async call<T = any>(method: string, path: string, opts: CallOptions = {}): Promise<Res<T>> {
    // API 只接受 application/json（SDS 3.1.5）：POST、PATCH 沒有主體時也送 {}
    const data = opts.data ?? (method === 'GET' ? undefined : {})
    const r = await this.ctx.fetch(path, {
      method,
      data,
      headers: opts.headers,
      failOnStatusCode: false,
      maxRedirects: 0,
    })
    const text = await r.text()
    let body: any
    try {
      body = text === '' ? undefined : JSON.parse(text)
    } catch {
      body = undefined
    }
    const setCookie = r
      .headersArray()
      .filter((h) => h.name.toLowerCase() === 'set-cookie')
      .map((h) => h.value)
    return { status: r.status(), headers: r.headers(), setCookie, text, body }
  }

  get<T = any>(path: string, headers?: Record<string, string>) {
    return this.call<T>('GET', path, { headers })
  }
  post<T = any>(path: string, data?: unknown, headers?: Record<string, string>) {
    return this.call<T>('POST', path, { data, headers })
  }
  patch<T = any>(path: string, data?: unknown, headers?: Record<string, string>) {
    return this.call<T>('PATCH', path, { data, headers })
  }
}

export type Role = 'STUDENT' | 'MERCHANT' | 'ADMIN'

/** 已登入的連線 */
export class Session extends Api {
  constructor(
    ctx: APIRequestContext,
    readonly email: string,
    readonly role: Role,
    readonly accountId: number,
    readonly merchantId: number | null,
    /** 登入時 Set-Cookie 給的 Session 編號 */
    readonly sid: string,
  ) {
    super(ctx)
  }
}

/** 錯誤回應的形狀（SDS 2.2） */
export interface ErrorBody {
  code: string
  message: string
  details?: unknown
}
