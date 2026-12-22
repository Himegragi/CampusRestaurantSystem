import { describe, expect, it } from 'vitest'
import { clearedSessionCookie, readCookie, sessionCookie, SESSION_MAX_AGE_SECONDS } from '@server/identity/cookies'
import { mergeLines } from '@server/menu/stock-reservation'
import { toMerchantOrderView, toOrderView, type Order } from '@server/orders/order.types'

// U：後端的小型純函式

describe('TC-N01-03 Session cookie 屬性', () => {
  it('Set-Cookie 與 SDS 完全相同：HttpOnly、Secure、SameSite=Lax、Path=/、Max-Age=86400', () => {
    expect(SESSION_MAX_AGE_SECONDS).toBe(24 * 3600)
    expect(sessionCookie('ab12')).toBe('sid=ab12; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=86400')
  })

  it('登出清除 cookie：同樣屬性、Max-Age=0、值為空', () => {
    expect(clearedSessionCookie()).toBe('sid=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0')
  })

  it('只讀名稱恰好是 sid 的 cookie（不會誤讀 xsid、sidx）', () => {
    expect(readCookie({ headers: { cookie: 'xsid=1; sidx=2; sid=abc; other=3' } }, 'sid')).toBe('abc')
    expect(readCookie({ headers: { cookie: ['a=1', 'sid=zz'] as unknown as string } }, 'sid')).toBe('zz')
    expect(readCookie({ headers: { cookie: 'xsid=1' } }, 'sid')).toBeUndefined()
    expect(readCookie({ headers: {} }, 'sid')).toBeUndefined()
  })
})

describe('TC-009-02 同一商品多筆明細合併計算', () => {
  it('同商品加總、不同商品保留，依編號由小到大排序', () => {
    expect(
      mergeLines([
        { productId: 9, quantity: 2 },
        { productId: 3, quantity: 1 },
        { productId: 9, quantity: 2 },
        { productId: 3, quantity: 4 },
      ]),
    ).toEqual([
      { productId: 3, quantity: 5 },
      { productId: 9, quantity: 4 },
    ])
  })

  it('合併前後的總份數相同；只有一筆時原樣回傳', () => {
    const lines = Array.from({ length: 20 }, (_, i) => ({ productId: (i % 3) + 1, quantity: (i % 20) + 1 }))
    const total = (ls: Array<{ quantity: number }>) => ls.reduce((s, l) => s + l.quantity, 0)
    expect(total(mergeLines(lines))).toBe(total(lines))
    expect(mergeLines([{ productId: 1, quantity: 20 }])).toEqual([{ productId: 1, quantity: 20 }])
  })
})

describe('TC-019-02 商家看到的訂單欄位是白名單', () => {
  const order: Order = {
    id: 1,
    merchantId: 2,
    merchantName: '一餐',
    status: 'PENDING_ACCEPTANCE',
    total: 160,
    items: [{ productId: 3, name: '雞腿飯', unitPrice: 80, quantity: 2, subtotal: 160, note: '' }],
    cancelReason: null,
    createdAt: new Date('2026-12-20T04:00:00Z'),
    acceptedAt: null,
    readyAt: null,
    completedAt: null,
    cancelledAt: null,
    uncollectedAt: null,
    studentId: 77,
    submissionKey: '11111111-1111-4111-8111-111111111111',
    pickupCode: '0420',
    cancelledBy: null,
  }

  it('商家 View 只有 13 個欄位，沒有取餐碼、學生編號、送單識別、取消者', () => {
    const view = toMerchantOrderView(order)
    expect(Object.keys(view).sort()).toEqual(
      [
        'acceptedAt',
        'cancelReason',
        'cancelledAt',
        'completedAt',
        'createdAt',
        'id',
        'items',
        'merchantId',
        'merchantName',
        'readyAt',
        'status',
        'total',
        'uncollectedAt',
      ].sort(),
    )
    expect(JSON.stringify(view)).not.toContain('0420')
    expect(Object.keys(view.items[0]).sort()).toEqual(['name', 'note', 'productId', 'quantity', 'subtotal', 'unitPrice'])
  })

  it('學生 View 多了取餐碼，仍沒有學生編號與取消者', () => {
    const view = toOrderView(order)
    expect(view.pickupCode).toBe('0420')
    expect(view).not.toHaveProperty('studentId')
    expect(view).not.toHaveProperty('cancelledBy')
    expect(view).not.toHaveProperty('submissionKey')
  })

  it('TC-DR-01 時間以 ISO 8601（UTC，Z 結尾）輸出', () => {
    expect(toOrderView(order).createdAt).toBe('2026-12-20T04:00:00.000Z')
  })
})
