import { vi } from 'vitest'

// 測試用：以 handler 取代 fetch。handler 收到解析後的請求，回傳 Response（或 Promise）。
export interface MockRequest {
  method: string
  path: string
  body: unknown
  headers: Record<string, string>
}
export type MockHandler = (req: MockRequest) => Response | Promise<Response>

export function jsonResponse(
  status: number,
  body?: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

export function mockFetch(handler: MockHandler) {
  const calls: MockRequest[] = []
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req: MockRequest = {
      method: init?.method ?? 'GET',
      path: String(input),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      headers: { ...(init?.headers as Record<string, string> | undefined) },
    }
    calls.push(req)
    return handler(req)
  })
  vi.stubGlobal('fetch', fn)
  return { fn, calls }
}
