import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../app/App'
import { jsonResponse, mockFetch } from '../test-utils'
import type { MockHandler } from '../test-utils'

const me = (role: string) => ({ accountId: 1, email: 'a@school.edu', role, merchantId: role === 'MERCHANT' ? 7 : null })

function setup(handler: MockHandler) {
  window.location.hash = '#/login'
  return mockFetch(async (req) => {
    if (req.path === '/auth/me') return jsonResponse(401, { code: 'UNAUTHENTICATED', message: '請先登入' })
    return handler(req)
  })
}

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0) })

async function enterEmail() {
  await flush()
  fireEvent.change(screen.getByLabelText('電子郵件'), { target: { value: 'a@school.edu' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '寄送驗證碼' }))
  })
  await flush()
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  window.location.hash = ''
})

describe('登入頁', () => {
  it('202 後顯示驗證碼輸入並開始 60 秒倒數', async () => {
    const { calls } = setup(() => jsonResponse(202))
    render(<App />)
    await enterEmail()
    expect(calls.find((c) => c.path === '/auth/code')?.body).toEqual({ email: 'a@school.edu' })
    expect(screen.getByLabelText('驗證碼')).toBeTruthy()
    const resend = screen.getByRole('button', { name: '重新寄送驗證碼' }) as HTMLButtonElement
    expect(resend.disabled).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(59_000) })
    expect(resend.disabled).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000) })
    expect(resend.disabled).toBe(false)
  })

  it('429 依 Retry-After 倒數，歸零後可重寄', async () => {
    setup(() =>
      jsonResponse(429, { code: 'RESEND_TOO_SOON', message: '請稍後再重新寄送驗證碼' }, { 'Retry-After': '12' }),
    )
    render(<App />)
    await enterEmail()
    expect(screen.getByText('請稍後再重新寄送驗證碼')).toBeTruthy()
    const resend = screen.getByRole('button', { name: '重新寄送驗證碼' }) as HTMLButtonElement
    expect(resend.disabled).toBe(true)
    expect(screen.queryByText(/驗證碼已寄/)).toBeNull()
    expect(screen.getByLabelText('驗證碼')).toBeTruthy()
    expect(screen.getByText('12 秒後可重寄')).toBeTruthy()
    await act(async () => { await vi.advanceTimersByTimeAsync(11_000) })
    expect(resend.disabled).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000) })
    expect(resend.disabled).toBe(false)
  })

  it('429 帶 Retry-After: 0 時立刻可重寄', async () => {
    setup(() => jsonResponse(429, { code: 'RESEND_TOO_SOON', message: '請稍後再重新寄送驗證碼' }, { 'Retry-After': '0' }))
    render(<App />)
    await enterEmail()
    expect((screen.getByRole('button', { name: '重新寄送驗證碼' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('503 顯示寄信失敗並依 Retry-After 倒數', async () => {
    setup(() => jsonResponse(503, { code: 'EMAIL_SEND_FAILED', message: '驗證碼寄送失敗，請稍後再試' }, { 'Retry-After': '5' }))
    render(<App />)
    await enterEmail()
    expect(screen.getByText('驗證碼寄送失敗，請稍後再試')).toBeTruthy()
    const btn = screen.getByRole('button', { name: '寄送驗證碼' }) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
    expect(btn.disabled).toBe(false)
  })

  it('422 顯示訊息並保留輸入', async () => {
    setup((req) =>
      req.path === '/auth/code'
        ? jsonResponse(202)
        : jsonResponse(422, { code: 'CODE_INVALID', message: '驗證碼錯誤或已過期' }),
    )
    render(<App />)
    await enterEmail()
    fireEvent.change(screen.getByLabelText('驗證碼'), { target: { value: '123456' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '登入' }))
    })
    await flush()
    expect(screen.getByText('驗證碼錯誤或已過期')).toBeTruthy()
    expect((screen.getByLabelText('驗證碼') as HTMLInputElement).value).toBe('123456')
  })

  it.each([
    // 以各區導覽列的連結確認進入了該角色的首頁
    ['STUDENT', '#/student', '我的訂單'],
    ['MERCHANT', '#/merchant', '商家設定'],
    ['ADMIN', '#/admin', '帳號'],
  ])('登入成功後 %s 導向 %s', async (role, hash, text) => {
    let loggedIn = false
    mockFetch((req) => {
      if (req.path === '/auth/me')
        return loggedIn ? jsonResponse(200, me(role)) : jsonResponse(401, { code: 'UNAUTHENTICATED', message: '請先登入' })
      if (req.path === '/auth/code') return jsonResponse(202)
      // 首頁載入的清單（商家、訂單等）回傳空陣列
      if (req.method === 'GET') return jsonResponse(200, [])
      loggedIn = true
      return jsonResponse(200, { role })
    })
    window.location.hash = '#/login'
    render(<App />)
    await enterEmail()
    fireEvent.change(screen.getByLabelText('驗證碼'), { target: { value: '123456' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '登入' }))
    })
    await flush()
    await flush()
    expect(window.location.hash).toBe(hash)
    expect(screen.getByRole('link', { name: text })).toBeTruthy()
  })
})
