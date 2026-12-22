import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse, mockFetch } from '../test-utils'
import { SettingsPage } from './SettingsPage'

const shop = (accepting: boolean) => ({
  id: 1,
  name: '早餐店',
  location: '一樓',
  pickupInstructions: '櫃台',
  accepting,
})
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })

afterEach(() => vi.unstubAllGlobals())

describe('接單開關', () => {
  it('伺服器回應後才切換並顯示結果', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const { calls } = mockFetch(async (req) => {
      if (req.method === 'PATCH') {
        await gate
        return jsonResponse(200, shop(true))
      }
      return jsonResponse(200, shop(false))
    })
    render(<SettingsPage />)
    expect(await screen.findByText('暫停接單')).toBeTruthy()
    fireEvent.click(screen.getByRole('switch'))
    await settle()
    expect(calls.at(-1)!.body).toEqual({ accepting: true })
    // 尚未回應：仍是暫停接單，也沒有成功訊息
    expect(screen.getByText('暫停接單')).toBeTruthy()
    expect(screen.queryByText('已開始接單')).toBeNull()
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false')
    release()
    expect(await screen.findByText('已開始接單')).toBeTruthy()
    expect(screen.getByText('接單中')).toBeTruthy()
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
  })

  it('網路錯誤時顯示「連線中斷，結果未確認」且不切換', async () => {
    mockFetch((req) => {
      if (req.method === 'PATCH') throw new TypeError('network')
      return jsonResponse(200, shop(false))
    })
    render(<SettingsPage />)
    await screen.findByText('暫停接單')
    fireEvent.click(screen.getByRole('switch'))
    expect(await screen.findByText('連線中斷，結果未確認')).toBeTruthy()
    expect(screen.getByText('暫停接單')).toBeTruthy()
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false')
  })
})
