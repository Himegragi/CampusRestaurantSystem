import { act, render, renderHook, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ApiError, NetworkError } from '../api/client'
import { ActionStatus } from './ActionStatus'
import { useAction } from './useAction'

describe('useAction + ActionStatus', () => {
  it('執行中為 loading，回應後才成功', async () => {
    let resolve!: (v: string) => void
    const { result } = renderHook(() =>
      useAction(() => new Promise<string>((r) => (resolve = r))),
    )
    expect(result.current.state.phase).toBe('idle')
    let p!: Promise<unknown>
    act(() => {
      p = result.current.run()
    })
    expect(result.current.state.phase).toBe('loading')
    expect(result.current.pending).toBe(true)
    // 執行中再次呼叫被忽略
    await act(async () => {
      expect(await result.current.run()).toMatchObject({ ok: false, skipped: true })
    })
    await act(async () => {
      resolve('done')
      await p
    })
    expect(result.current.state).toEqual({ phase: 'success', data: 'done' })
    expect(result.current.pending).toBe(false)
  })

  it('ApiError 顯示伺服器訊息，NetworkError 顯示結果未確認', async () => {
    const api = new ApiError(409, { code: 'X', message: '訂單狀態已改變' }, new Headers())
    const net = new NetworkError()
    const errors = [api, net]
    const { result } = renderHook(() =>
      useAction(async () => {
        throw errors.shift()
      }),
    )
    await act(async () => void (await result.current.run()))
    expect(result.current.state).toMatchObject({ phase: 'error', message: '訂單狀態已改變' })
    await act(async () => void (await result.current.run()))
    expect(result.current.state).toMatchObject({ phase: 'network', message: '連線中斷，結果未確認' })
  })

  it('ActionStatus 的各狀態文字', () => {
    const { rerender } = render(<ActionStatus state={{ phase: 'loading' }} />)
    expect(screen.getByRole('status').textContent).toBe('處理中…')
    rerender(<ActionStatus state={{ phase: 'success', data: 1 }} successMessage="已儲存" />)
    expect(screen.getByText('已儲存')).toBeTruthy()
    rerender(<ActionStatus state={{ phase: 'error', message: '商家目前不接單', error: null }} />)
    expect(screen.getByRole('alert').textContent).toBe('商家目前不接單')
    rerender(<ActionStatus state={{ phase: 'idle' }} />)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })
})
