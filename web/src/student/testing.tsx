import { act, render } from '@testing-library/react'
import { vi } from 'vitest'
import type { OrderView } from '../api/types'
import { App } from '../app/App'
import { jsonResponse, mockFetch } from '../test-utils'
import type { MockHandler, MockRequest } from '../test-utils'
import type { Cart, PendingSubmission } from './storage'

// 學生頁面測試共用：假的後端（/auth/me 之外交給各測試的 handler）與 App 掛載。

export const session = { accountId: 1 }

export function backend(handler: MockHandler) {
  return mockFetch(async (req) => {
    if (req.path === '/auth/me') {
      return jsonResponse(200, { accountId: session.accountId, email: `s${session.accountId}@school.edu`, role: 'STUDENT', merchantId: null })
    }
    return handler(req)
  })
}

export function mount(hash: string) {
  window.location.hash = hash
  return render(<App />)
}

export const flush = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })

export function order(over: Partial<OrderView> = {}): OrderView {
  return {
    id: 5,
    merchantId: 1,
    merchantName: '一餐便當',
    status: 'PENDING_ACCEPTANCE',
    total: 225,
    items: [{ productId: 1, name: '雞腿飯', unitPrice: 100, quantity: 2, subtotal: 200, note: '' }],
    cancelReason: null,
    createdAt: '2026-12-07T04:00:00.000Z',
    acceptedAt: null,
    readyAt: null,
    completedAt: null,
    cancelledAt: null,
    uncollectedAt: null,
    pickupCode: '4821',
    ...over,
  }
}

export const cartOf = (over: Partial<Cart> = {}): Cart => ({
  merchantId: 1,
  merchantName: '一餐便當',
  lines: [
    { productId: 1, name: '雞腿飯', unitPrice: 100, quantity: 2, note: '' },
    { productId: 2, name: '紅茶', unitPrice: 25, quantity: 1, note: '' },
  ],
  ...over,
})

export const seedCart = (accountId: number, cart: Cart) =>
  window.localStorage.setItem(`campus.cart.${accountId}`, JSON.stringify(cart))
export const seedPending = (accountId: number, p: Partial<PendingSubmission> = {}) =>
  window.localStorage.setItem(
    `campus.pending.${accountId}`,
    JSON.stringify({
      key: '11111111-1111-4111-8111-111111111111',
      merchantId: 1,
      lines: [
        { productId: 1, quantity: 2, note: '', expectedName: '雞腿飯', expectedUnitPrice: 100 },
        { productId: 2, quantity: 1, note: '', expectedName: '紅茶', expectedUnitPrice: 25 },
      ],
      firstSentAt: Date.now(),
      uncertain: true,
      ...p,
    }),
  )
export const storedCart = (accountId: number): Cart | null => {
  const raw = window.localStorage.getItem(`campus.cart.${accountId}`)
  return raw ? (JSON.parse(raw) as Cart) : null
}
export const storedPending = (accountId: number): PendingSubmission | null => {
  const raw = window.localStorage.getItem(`campus.pending.${accountId}`)
  return raw ? (JSON.parse(raw) as PendingSubmission) : null
}

export const posts = (calls: MockRequest[]) => calls.filter((c) => c.method === 'POST' && c.path === '/orders')
export const submissionGets = (calls: MockRequest[]) => calls.filter((c) => c.path.startsWith('/orders/by-submission/'))
export const NET_FAIL = (): never => {
  throw new TypeError('Failed to fetch')
}
