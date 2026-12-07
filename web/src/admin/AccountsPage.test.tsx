import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse, mockFetch } from '../test-utils'
import type { MockHandler } from '../test-utils'
import { AccountsPage } from './AccountsPage'

afterEach(() => vi.unstubAllGlobals())

const base: MockHandler = (req) => {
  if (req.path === '/merchants') return jsonResponse(200, [{ id: 3, name: '早餐店', location: null, accepting: true }])
  return jsonResponse(200, [{ accountId: 1, email: 'm@school.edu', role: 'MERCHANT', merchantId: 3 }])
}

describe('管理端帳號', () => {
  it('列表顯示商家名稱', async () => {
    mockFetch(base)
    render(<AccountsPage />)
    expect(await screen.findByText('m@school.edu')).toBeTruthy()
    expect(await screen.findAllByText('早餐店')).not.toHaveLength(0)
  })

  it('商家帳號必須選商家，否則不送請求', async () => {
    const { calls } = mockFetch(base)
    render(<AccountsPage />)
    await screen.findByText('m@school.edu')
    fireEvent.change(screen.getByLabelText('電子郵件'), { target: { value: 'new@school.edu' } })
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))
    expect(await screen.findByText('商家帳號必須選擇商家')).toBeTruthy()
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0)
  })

  it('商家帳號送出 merchantId', async () => {
    const { calls } = mockFetch((req) => (req.method === 'POST' ? jsonResponse(201, { accountId: 2 }) : base(req)))
    render(<AccountsPage />)
    await screen.findByText('m@school.edu')
    fireEvent.change(screen.getByLabelText('電子郵件'), { target: { value: 'new@school.edu' } })
    fireEvent.change(screen.getByLabelText('所屬商家'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))
    expect(await screen.findByText('已新增帳號')).toBeTruthy()
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({
      email: 'new@school.edu',
      role: 'MERCHANT',
      merchantId: 3,
    })
  })

  it('管理員帳號不送 merchantId，也沒有商家選單', async () => {
    const { calls } = mockFetch((req) => (req.method === 'POST' ? jsonResponse(201, { accountId: 2 }) : base(req)))
    render(<AccountsPage />)
    await screen.findByText('m@school.edu')
    fireEvent.change(screen.getByLabelText('角色'), { target: { value: 'ADMIN' } })
    expect(screen.queryByLabelText('所屬商家')).toBeNull()
    fireEvent.change(screen.getByLabelText('電子郵件'), { target: { value: 'boss@school.edu' } })
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))
    expect(await screen.findByText('已新增帳號')).toBeTruthy()
    const body = calls.find((c) => c.method === 'POST')!.body as Record<string, unknown>
    expect(body).toEqual({ email: 'boss@school.edu', role: 'ADMIN' })
    expect('merchantId' in body).toBe(false)
  })

  it('409 MERCHANT_HAS_ACCOUNT 顯示伺服器訊息', async () => {
    mockFetch((req) =>
      req.method === 'POST'
        ? jsonResponse(409, { code: 'MERCHANT_HAS_ACCOUNT', message: '這個商家已經有帳號' })
        : base(req),
    )
    render(<AccountsPage />)
    await screen.findByText('m@school.edu')
    fireEvent.change(screen.getByLabelText('電子郵件'), { target: { value: 'new@school.edu' } })
    fireEvent.change(screen.getByLabelText('所屬商家'), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: '新增帳號' }))
    expect(await screen.findByText('這個商家已經有帳號')).toBeTruthy()
  })
})
