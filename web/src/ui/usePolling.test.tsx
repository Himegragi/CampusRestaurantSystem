import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePolling } from './usePolling'

const tick = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('usePolling', () => {
  it('立刻查一次，之後每 5 秒查一次', async () => {
    const fetcher = vi.fn().mockResolvedValue('a')
    const { result } = renderHook(() => usePolling('k', fetcher))
    await tick(0)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(result.current.data).toBe('a')
    expect(result.current.loading).toBe(false)
    await tick(4999)
    expect(fetcher).toHaveBeenCalledTimes(1)
    await tick(1)
    expect(fetcher).toHaveBeenCalledTimes(2)
    await tick(5000)
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  it('上一個請求還沒回來就跳過這一次', async () => {
    let resolve!: (v: string) => void
    const fetcher = vi.fn(
      () =>
        new Promise<string>((r) => {
          resolve = r
        }),
    )
    // 逾時設長一點，單獨測試跳過
    const { result } = renderHook(() => usePolling('k', fetcher, { timeoutMs: 60_000 }))
    await tick(0)
    await tick(15_000)
    expect(fetcher).toHaveBeenCalledTimes(1)
    await act(async () => resolve('late'))
    expect(result.current.data).toBe('late')
    await tick(5000)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('4 秒逾時會中止請求（signal 被 abort）', async () => {
    const signals: AbortSignal[] = []
    const fetcher = vi.fn((signal: AbortSignal) => {
      signals.push(signal)
      return new Promise<string>(() => {})
    })
    const { result } = renderHook(() => usePolling('k', fetcher))
    await tick(0)
    expect(signals[0].aborted).toBe(false)
    await tick(3999)
    expect(signals[0].aborted).toBe(false)
    await tick(1)
    expect(signals[0].aborted).toBe(true)
    expect(result.current.error).toBeInstanceOf(Error)
    expect(result.current.stale).toBe(false)
  })

  it('連續兩次失敗才 stale，成功後清除', async () => {
    const fetcher = vi
      .fn<(s: AbortSignal) => Promise<string>>()
      .mockResolvedValueOnce('ok')
      .mockRejectedValueOnce(new Error('x'))
      .mockRejectedValueOnce(new Error('y'))
      .mockResolvedValueOnce('back')
    const { result } = renderHook(() => usePolling('k', fetcher))
    await tick(0)
    expect(result.current.stale).toBe(false)
    await tick(5000)
    expect(result.current.error).toBeTruthy()
    expect(result.current.stale).toBe(false)
    expect(result.current.data).toBe('ok')
    await tick(5000)
    expect(result.current.stale).toBe(true)
    expect(result.current.data).toBe('ok')
    await tick(5000)
    expect(result.current.stale).toBe(false)
    expect(result.current.error).toBeNull()
    expect(result.current.data).toBe('back')
  })

  it('key 改變時丟棄舊請求的回應', async () => {
    const resolvers: Record<string, (v: string) => void> = {}
    const fetcher = vi.fn(
      (_s: AbortSignal, key?: string) =>
        new Promise<string>((r) => {
          resolvers[key ?? ''] = r
        }),
    )
    const { result, rerender } = renderHook(
      ({ k }) => usePolling(k, (s) => fetcher(s, k), { timeoutMs: 60_000 }),
      { initialProps: { k: 'A' } },
    )
    await tick(0)
    rerender({ k: 'B' })
    await tick(0)
    expect(result.current.loading).toBe(true)
    await act(async () => resolvers.A('from A'))
    expect(result.current.data).toBeUndefined()
    await act(async () => resolvers.B('from B'))
    expect(result.current.data).toBe('from B')
  })

  it('卸載後停止計時並丟棄回應', async () => {
    let resolve!: (v: string) => void
    const fetcher = vi.fn(
      () =>
        new Promise<string>((r) => {
          resolve = r
        }),
    )
    const { unmount } = renderHook(() => usePolling('k', fetcher, { timeoutMs: 60_000 }))
    await tick(0)
    unmount()
    await tick(20_000)
    expect(fetcher).toHaveBeenCalledTimes(1)
    await act(async () => resolve('x'))
  })

  it('回到前景時立刻查詢', async () => {
    const fetcher = vi.fn().mockResolvedValue('a')
    renderHook(() => usePolling('k', fetcher))
    await tick(0)
    expect(fetcher).toHaveBeenCalledTimes(1)
    await tick(1000)
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(fetcher).toHaveBeenCalledTimes(2)
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('網路恢復（online）時立刻查詢', async () => {
    const fetcher = vi.fn().mockResolvedValue('a')
    renderHook(() => usePolling('k', fetcher))
    await tick(0)
    await tick(1000)
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('refresh 放棄進行中的請求並重新查詢', async () => {
    const resolvers: Array<(v: string) => void> = []
    const fetcher = vi.fn(
      () =>
        new Promise<string>((r) => {
          resolvers.push(r)
        }),
    )
    const { result } = renderHook(() => usePolling('k', fetcher, { timeoutMs: 60_000 }))
    await tick(0)
    act(() => result.current.refresh())
    await tick(0)
    expect(fetcher).toHaveBeenCalledTimes(2)
    await act(async () => resolvers[0]('old'))
    expect(result.current.data).toBeUndefined()
    await act(async () => resolvers[1]('new'))
    expect(result.current.data).toBe('new')
  })
})
