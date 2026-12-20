import { act, renderHook } from '@testing-library/react'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, DEFAULT_TIMEOUT_MS, NetworkError } from '@web/api/client'
import { formatClock, formatMoney, formatTime } from '@web/ui/format'
import { useAction } from '@web/ui/useAction'
import { usePolling } from '@web/ui/usePolling'
import { hang, json, NETWORK, tick, type Req } from '../../support/web/fake-api'

// C（前端單元）：API client、useAction、usePolling、格式化，以及前端原始碼的靜態檢查

function stubFetch(handler: (req: Req) => Response | Promise<Response>) {
  const calls: Array<{ input: string; init: RequestInit }> = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init: RequestInit = {}) => {
      calls.push({ input, init })
      return handler({ method: init.method ?? 'GET', path: input, body: init.body, headers: {}, signal: init.signal ?? undefined })
    }),
  )
  return calls
}

describe('TC-N06-01 API client：失敗、斷線、逾時', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('fetch 失敗（斷線）拋出 NetworkError「連線中斷，結果未確認」', async () => {
    stubFetch(() => {
      throw new TypeError('Failed to fetch')
    })
    const err = await api.get('/x').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(NetworkError)
    expect((err as Error).message).toBe(NETWORK)
  })

  it('預設 10 秒逾時拋出 NetworkError；可以覆寫逾時', async () => {
    expect(DEFAULT_TIMEOUT_MS).toBe(10_000)
    stubFetch(hang)
    const settled = vi.fn()
    const p = api.post('/x', {}).catch((e: unknown) => {
      settled(e)
    })
    await tick(9_999)
    expect(settled).not.toHaveBeenCalled()
    await tick(1)
    await p
    expect(settled.mock.calls[0][0]).toBeInstanceOf(NetworkError)
    const short = api.get('/y', { timeoutMs: 2_000 }).catch((e: unknown) => e)
    await tick(2_000)
    expect(await short).toBeInstanceOf(NetworkError)
  })

  it('非 2xx 拋出 ApiError：訊息、錯誤碼、details、Retry-After 都取自伺服器回應', async () => {
    stubFetch(() => json(429, { code: 'RESEND_TOO_SOON', message: '請稍後再重新寄送驗證碼', details: { a: 1 } }, { 'Retry-After': '42' }))
    const err = (await api.post('/auth/code', { email: 'a@b.co' }).catch((e: unknown) => e)) as ApiError
    expect(err).toBeInstanceOf(ApiError)
    expect([err.status, err.code, err.message, err.retryAfterSeconds]).toEqual([429, 'RESEND_TOO_SOON', '請稍後再重新寄送驗證碼', 42])
    expect(err.details).toEqual({ a: 1 })
  })

  it('錯誤主體不是 JSON（例如代理回 502）：通用訊息與 HTTP_502', async () => {
    stubFetch(() => new Response('<html>Bad Gateway</html>', { status: 502 }))
    const err = (await api.get('/x').catch((e: unknown) => e)) as ApiError
    expect([err.code, err.message, err.isServerError]).toEqual(['HTTP_502', '系統發生錯誤，請稍後再試', true])
  })

  it('寫入一律送 application/json（沒有內容時送 {}），帶同源 cookie；GET 沒有主體', async () => {
    const calls = stubFetch(() => json(200, {}))
    await api.post('/auth/logout')
    await api.get('/auth/me')
    expect(calls[0].init).toMatchObject({ method: 'POST', body: '{}', credentials: 'same-origin' })
    expect((calls[0].init.headers as Record<string, string>)['Content-Type']).toBe('application/json')
    expect(calls[1].init.body).toBeUndefined()
  })

  it('呼叫端中止（輪詢換頁）拋出 AbortError，不算斷線', async () => {
    stubFetch(hang)
    const ctl = new AbortController()
    const p = api.get('/x', { signal: ctl.signal }).catch((e: unknown) => e)
    ctl.abort()
    const err = await p
    expect(err).not.toBeInstanceOf(NetworkError)
    expect((err as DOMException).name).toBe('AbortError')
  })
})

describe('TC-N06-01 useAction：伺服器回應後才成功', () => {
  it('執行中為 loading（pending），回應後才 success；執行中再呼叫會被略過', async () => {
    let resolve!: (v: string) => void
    const fn = vi.fn(() => new Promise<string>((r) => (resolve = r)))
    const { result } = renderHook(() => useAction(fn))
    let first!: Promise<unknown>
    await act(async () => {
      first = result.current.run()
    })
    expect(result.current.state.phase).toBe('loading')
    expect(result.current.pending).toBe(true)
    let second: unknown
    await act(async () => {
      second = await result.current.run()
    })
    expect(second).toEqual({ ok: false, error: undefined, skipped: true })
    expect(fn).toHaveBeenCalledTimes(1)
    await act(async () => {
      resolve('done')
      await first
    })
    expect(result.current.state).toEqual({ phase: 'success', data: 'done' })
  })

  it('ApiError 顯示伺服器訊息；NetworkError 顯示結果未確認；其他例外顯示通用訊息', async () => {
    const errors = [new ApiError(409, { code: 'X', message: '伺服器說不行' }, new Headers()), new NetworkError(), new Error('內部細節')]
    const phases: Array<[string, string]> = []
    for (const e of errors) {
      const { result } = renderHook(() => useAction(() => Promise.reject(e)))
      await act(async () => {
        await result.current.run()
      })
      const s = result.current.state as { phase: string; message: string }
      phases.push([s.phase, s.message])
    }
    expect(phases).toEqual([
      ['error', '伺服器說不行'],
      ['network', NETWORK],
      ['error', '系統發生錯誤，請稍後再試'],
    ])
  })
})

describe('TC-023-01 usePolling：每個請求 4 秒逾時，連續兩次失敗才 stale', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('請求不回應：4 秒算一次失敗，下一輪又逾時後 stale；成功後清除', async () => {
    let mode: 'hang' | 'ok' = 'hang'
    const fetcher = vi.fn((signal: AbortSignal) =>
      mode === 'ok' ? Promise.resolve('data') : new Promise<string>((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))),
    )
    const { result } = renderHook(() => usePolling('k', fetcher))
    await tick(4_000)
    expect(result.current.stale).toBe(false)
    expect(result.current.error).not.toBeNull()
    await tick(5_000) // 第二輪在 5 秒時開始，9 秒時逾時
    expect(result.current.stale).toBe(true)
    mode = 'ok'
    await tick(1_000)
    expect(result.current).toMatchObject({ stale: false, data: 'data', error: null })
  })
})

describe('TC-DR-01 金額為整數元，時間為 Asia/Taipei（格式化）', () => {
  const tz = process.env.TZ
  afterEach(() => {
    process.env.TZ = tz
  })

  it('金額：NT$ 與千分位，沒有小數', () => {
    expect(formatMoney(0)).toBe('NT$ 0')
    expect(formatMoney(95)).toBe('NT$ 95')
    expect(formatMoney(1234567)).toBe('NT$ 1,234,567')
    expect(formatMoney(99.6)).toBe('NT$ 100')
  })

  it.each(['UTC', 'America/Los_Angeles', 'Asia/Tokyo'])('瀏覽器時區為 %s 時，仍以台北時間顯示', (zone) => {
    process.env.TZ = zone
    expect(formatTime('2026-12-20T16:00:00.000Z')).toBe('2026/12/21 00:00')
    expect(formatTime(new Date('2026-12-31T15:59:00Z'))).toBe('2026/12/31 23:59')
    expect(formatClock('2026-12-20T05:07:00.000Z')).toBe('13:07')
  })

  it('沒有值或格式錯誤顯示「—」', () => {
    expect(formatTime(null)).toBe('—')
    expect(formatTime(undefined)).toBe('—')
    expect(formatTime('not a date')).toBe('—')
    expect(formatClock(null)).toBe('—')
  })
})

describe('TC-N01-01 前端程式不把資料當 HTML 插入（原始碼檢查）', () => {
  // jsdom 環境的 import.meta.url 不是 file: 網址；vite-node 提供 __dirname
  const root = resolve(__dirname, '../../../../web/src')
  const files: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) files.push(p)
    }
  }
  walk(root)

  it('掃描到 web/src 的程式檔', () => {
    expect(files.length).toBeGreaterThan(30)
  })

  it.each([
    ['dangerouslySetInnerHTML', /dangerouslySetInnerHTML/],
    ['innerHTML／outerHTML 指派', /\.(inner|outer)HTML\s*=/],
    ['insertAdjacentHTML', /insertAdjacentHTML/],
    ['document.write', /document\.write/],
    ['eval／new Function', /\beval\s*\(|new\s+Function\s*\(/],
  ])('沒有使用 %s', (_label, pattern) => {
    const hits = files.filter((f) => pattern.test(readFileSync(f, 'utf8'))).map((f) => f.slice(root.length))
    expect(hits).toEqual([])
  })
})
