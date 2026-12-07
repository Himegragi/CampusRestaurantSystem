import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, NetworkError, api } from './client'

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('api client', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
  })
  const fetchMock = () => vi.mocked(fetch)

  it('GET 回傳 JSON，帶 same-origin 憑證', async () => {
    fetchMock().mockResolvedValue(json(200, { a: 1 }))
    expect(await api.get<{ a: number }>('/x')).toEqual({ a: 1 })
    const init = fetchMock().mock.calls[0][1]!
    expect(init.method).toBe('GET')
    expect(init.credentials).toBe('same-origin')
    expect(init.body).toBeUndefined()
  })

  it('POST 沒有主體時送 {} 與 application/json，可附標頭', async () => {
    fetchMock().mockResolvedValue(json(204, undefined))
    expect(await api.post('/auth/logout', undefined, { headers: { 'Idempotency-Key': 'k' } })).toBeUndefined()
    const init = fetchMock().mock.calls[0][1]!
    expect(init.body).toBe('{}')
    const h = init.headers as Record<string, string>
    expect(h['Content-Type']).toBe('application/json')
    expect(h['Idempotency-Key']).toBe('k')
  })

  it('PATCH 送出 JSON 主體', async () => {
    fetchMock().mockResolvedValue(json(200, { ok: true }))
    await api.patch('/merchant/accepting', { accepting: false })
    const init = fetchMock().mock.calls[0][1]!
    expect(init.method).toBe('PATCH')
    expect(init.body).toBe('{"accepting":false}')
  })

  it('非 2xx 拋出 ApiError，訊息取自伺服器', async () => {
    fetchMock().mockResolvedValue(
      json(409, { code: 'ORDER_STATE_CHANGED', message: '訂單狀態已改變', details: { status: 'PREPARING' } }),
    )
    const err = await api.post('/x', {}).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    const e = err as ApiError
    expect(e.status).toBe(409)
    expect(e.code).toBe('ORDER_STATE_CHANGED')
    expect(e.message).toBe('訂單狀態已改變')
    expect(e.details).toEqual({ status: 'PREPARING' })
    expect(e.isServerError).toBe(false)
  })

  it('5xx 保留伺服器訊息並標示 isServerError；可讀 Retry-After', async () => {
    fetchMock().mockResolvedValue(
      json(503, { code: 'EMAIL_SEND_FAILED', message: '驗證碼寄送失敗，請稍後再試' }, { 'Retry-After': '30' }),
    )
    const e = (await api.post('/auth/code', {}).catch((x: unknown) => x)) as ApiError
    expect(e.isServerError).toBe(true)
    expect(e.message).toBe('驗證碼寄送失敗，請稍後再試')
    expect(e.headers.get('Retry-After')).toBe('30')
    expect(e.retryAfterSeconds).toBe(30)
  })

  it('非 JSON 的錯誤回應仍拋出 ApiError', async () => {
    fetchMock().mockResolvedValue(new Response('<html>bad gateway</html>', { status: 502 }))
    const e = (await api.get('/x').catch((x: unknown) => x)) as ApiError
    expect(e).toBeInstanceOf(ApiError)
    expect(e.isServerError).toBe(true)
    expect(e.message).not.toContain('<html>')
  })

  it('fetch 失敗拋出 NetworkError「連線中斷，結果未確認」', async () => {
    fetchMock().mockRejectedValue(new TypeError('Failed to fetch'))
    const e = await api.post('/orders', {}).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(NetworkError)
    expect(e).not.toBeInstanceOf(ApiError)
    expect((e as Error).message).toBe('連線中斷，結果未確認')
  })

  it('逾時（預設 10 秒，可覆寫）拋出 NetworkError', async () => {
    vi.useFakeTimers()
    fetchMock().mockImplementation(
      (_u, init) =>
        new Promise((_res, rej) => {
          init!.signal!.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError')))
        }),
    )
    const p = api.get('/slow').catch((x: unknown) => x)
    await vi.advanceTimersByTimeAsync(9999)
    let settled = false
    void p.then(() => (settled = true))
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await p).toBeInstanceOf(NetworkError)

    const q = api.get('/slow', { timeoutMs: 100 }).catch((x: unknown) => x)
    await vi.advanceTimersByTimeAsync(100)
    expect(await q).toBeInstanceOf(NetworkError)
  })

  it('呼叫端中止時拋出 AbortError，不是 NetworkError', async () => {
    fetchMock().mockImplementation(
      (_u, init) =>
        new Promise((_res, rej) => {
          init!.signal!.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError')))
        }),
    )
    const ctl = new AbortController()
    const p = api.get('/x', { signal: ctl.signal }).catch((x: unknown) => x)
    ctl.abort()
    const e = await p
    expect(e).not.toBeInstanceOf(NetworkError)
    expect((e as DOMException).name).toBe('AbortError')
  })
})
