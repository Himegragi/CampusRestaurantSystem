import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { StockReservation } from '@server/menu/stock-reservation'
import { OrderRepository } from '@server/orders/order.repository'
import { Harness } from '../../../support/server/harness'
import {
  account,
  available,
  driveTo,
  line,
  orderCount,
  orderRow,
  placeOrder,
  stocks,
  studentCancel,
  submit,
  world,
  type Line,
} from '../../../support/server/seed'

// I：送單（FR-009～FR-015）。核對回應、訂單與明細資料列、所有相關商品的可用量。

let h: Harness
beforeAll(async () => {
  h = await Harness.start()
})
afterAll(async () => {
  await h?.close()
})
afterEach(() => {
  vi.restoreAllMocks()
})

const items = (orderId: number) => h.sql('SELECT * FROM order_items WHERE order_id = $1 ORDER BY line_no', [orderId])

describe('TC-009-02 同一商品多筆明細合併計算', () => {
  it('可用量 3，同一商品兩筆各 2 份：整單 INSUFFICIENT_STOCK（available 3），可用量仍為 3', async () => {
    const w = await world(h, { products: [{ name: '雞腿飯', unitPrice: 80, available: 3 }] })
    const p = w.products[0]
    const r = await submit(h, w.student.cookie, w.merchantId, [line(p, 2, '不要辣'), line(p, 2, '加飯')])
    expect(r.status).toBe(409)
    expect(r.body).toEqual({ code: 'INSUFFICIENT_STOCK', message: '可用量不足', details: [{ productId: p.id, available: 3 }] })
    expect(await available(h, p.id)).toBe(3)
    expect(await orderCount(h, { merchantId: w.merchantId })).toBe(0)
  })

  it('可用量 4 時成立：扣 4，明細依原順序保留兩列（line_no 1、2）', async () => {
    const w = await world(h, { products: [{ name: '雞腿飯', unitPrice: 80, available: 4 }] })
    const p = w.products[0]
    const order = await placeOrder(h, w, [line(p, 2, '不要辣'), line(p, 2, '加飯')])
    expect(await available(h, p.id)).toBe(0)
    expect((await items(order.id)).map((i) => [i.line_no, i.quantity, i.note])).toEqual([
      [1, 2, '不要辣'],
      [2, 2, '加飯'],
    ])
  })
})

describe('TC-009-05 加回不受 9,999 上限限制', () => {
  it('可用量被設為 9999 後取消待確認訂單：加回成 9999 + 數量', async () => {
    const w = await world(h, { products: [{ name: '飲料', unitPrice: 30, available: 9999 }] })
    const p = w.products[0]
    const order = await placeOrder(h, w, [line(p, 3)])
    expect(await available(h, p.id)).toBe(9996)
    expect((await h.patch(`/merchant/products/${p.id}`, { available: 9999 }, w.merchant.cookie)).status).toBe(200)
    expect((await studentCancel(h, w.student.cookie, order.id)).status).toBe(200)
    expect(await available(h, p.id)).toBe(10002)
  })

  it('商品已下架仍加回', async () => {
    const w = await world(h)
    const p = w.products[0]
    const order = await placeOrder(h, w, [line(p, 4)])
    await h.patch(`/merchant/products/${p.id}`, { listed: false }, w.merchant.cookie)
    await studentCancel(h, w.student.cookie, order.id)
    expect(await h.sql('SELECT available, listed FROM products WHERE id = $1', [p.id])).toEqual([{ available: 10, listed: false }])
  })
})

describe('TC-010-01 修改菜單不影響已成立訂單', () => {
  it('改商品名稱、單價與商家名稱後：訂單的名稱、單價、小計、合計、商家名稱都不變', async () => {
    const w = await world(h)
    const admin = await account(h, 'ADMIN')
    const [rice, tea] = w.products
    const order = await placeOrder(h, w, [line(rice, 2), line(tea, 1)])
    const dbBefore = await items(order.id)
    await h.patch(`/merchant/products/${rice.id}`, { name: '新雞腿飯', unitPrice: 120 }, w.merchant.cookie)
    await h.patch(`/merchant/products/${tea.id}`, { unitPrice: 5 }, w.merchant.cookie)
    await h.patch(`/admin/merchants/${w.merchantId}`, { name: '改名後的商家' }, admin.cookie)

    const again = await h.get(`/orders/${order.id}`, w.student.cookie)
    expect(again.body).toEqual(order)
    expect(again.body.merchantName).toBe(w.merchantName)
    expect(await items(order.id)).toEqual(dbBefore)
    const list = await h.get('/merchant/orders', w.merchant.cookie)
    expect(list.body[0].items.map((i: { name: string; unitPrice: number }) => [i.name, i.unitPrice])).toEqual([
      ['雞腿飯', 80],
      ['紅茶', 25],
    ])
  })
})

describe('TC-011-02 數量與備註的邊界值（伺服器）', () => {
  it.each([
    ['數量 0', { quantity: 0 }],
    ['數量 21', { quantity: 21 }],
    ['數量 1.5', { quantity: 1.5 }],
    ['數量 "2"', { quantity: '2' }],
    ['數量 -1', { quantity: -1 }],
    ['備註 101 字', { note: '備'.repeat(101) }],
    ['備註 101 個字元（含代理對）', { note: '😀'.repeat(101) }],
    ['備註不是文字', { note: 5 }],
  ])('%s：400，不成立訂單、不扣可用量', async (_label, override) => {
    const w = await world(h)
    const p = w.products[0]
    const r = await submit(h, w.student.cookie, w.merchantId, [{ ...line(p, 1), ...override } as Line])
    expect(r.status).toBe(400)
    expect(r.body.code).toBe('VALIDATION_ERROR')
    expect(await available(h, p.id)).toBe(10)
    expect(await orderCount(h, { merchantId: w.merchantId })).toBe(0)
  })

  it('備註 100 個字元（含 emoji 代理對）原樣保存；單筆數量 20 可以', async () => {
    const w = await world(h, { products: [{ name: '雞腿飯', unitPrice: 80, available: 30 }] })
    const note = '😀'.repeat(50) + '好'.repeat(50)
    const order = await placeOrder(h, w, [line(w.products[0], 20, note)])
    expect(order.items[0]).toMatchObject({ quantity: 20, note })
    expect((await items(order.id))[0].note).toBe(note)
    expect(await available(h, w.products[0].id)).toBe(10)
  })

  it('20 筆明細可以成立；21 筆被拒；0 筆被拒', async () => {
    const w = await world(h, { products: [{ name: '小菜', unitPrice: 10, available: 100 }] })
    const p = w.products[0]
    const twenty = Array.from({ length: 20 }, (_, i) => line(p, 1, `第${i + 1}筆`))
    const order = await placeOrder(h, w, twenty)
    expect(await items(order.id)).toHaveLength(20)
    expect((await submit(h, w.student.cookie, w.merchantId, [...twenty, line(p, 1, 'x')])).status).toBe(400)
    expect((await submit(h, w.student.cookie, w.merchantId, [])).status).toBe(400)
  })
})

describe('TC-012-01 合計等於各筆小計之和，由伺服器計算', () => {
  it('前端夾帶錯誤的小計與合計：伺服器以商品現價計算，資料庫的合計等於明細小計之和', async () => {
    const w = await world(h)
    const [rice, tea] = w.products
    const r = await h.post(
      '/orders',
      { merchantId: w.merchantId, total: 1, lines: [{ ...line(rice, 2), subtotal: 1, unitPrice: 1 }, { ...line(tea, 3), subtotal: 1 }] },
      w.student.cookie,
      { 'Idempotency-Key': randomUUID() },
    )
    expect(r.status).toBe(201)
    expect(r.body.items.map((i: { subtotal: number }) => i.subtotal)).toEqual([160, 75])
    expect(r.body.total).toBe(235)
    const [o] = await h.sql('SELECT total FROM orders WHERE id = $1', [r.body.id])
    const [{ sum }] = await h.sql('SELECT sum(subtotal)::int AS sum FROM order_items WHERE order_id = $1', [r.body.id])
    expect(o.total).toBe(235)
    expect(sum).toBe(235)
  })
})

describe('TC-013-01 價格或名稱改變時拒絕送單並回傳最新資料', () => {
  it('改價後用舊價格送單：409 PRICE_CHANGED 附新名稱與新價格，可用量不變', async () => {
    const w = await world(h)
    const [rice, tea] = w.products
    await h.patch(`/merchant/products/${rice.id}`, { unitPrice: 95 }, w.merchant.cookie)
    const r = await submit(h, w.student.cookie, w.merchantId, [line(rice, 1), line(tea, 1)])
    expect(r.status).toBe(409)
    expect(r.body).toEqual({ code: 'PRICE_CHANGED', message: '商品名稱或價格已變動', details: [{ productId: rice.id, name: '雞腿飯', unitPrice: 95 }] })
    expect(await stocks(h, w.products)).toEqual([10, 10])
  })

  it('改名也算：409 PRICE_CHANGED 附新名稱，可用量不變、沒有訂單', async () => {
    const w = await world(h)
    const tea = w.products[1]
    await h.patch(`/merchant/products/${tea.id}`, { name: '冬瓜茶' }, w.merchant.cookie)
    const r = await submit(h, w.student.cookie, w.merchantId, [line(tea, 1)])
    expect(r.status).toBe(409)
    expect(r.body).toEqual({ code: 'PRICE_CHANGED', message: '商品名稱或價格已變動', details: [{ productId: tea.id, name: '冬瓜茶', unitPrice: 25 }] })
    expect(await stocks(h, w.products)).toEqual([10, 10])
    expect(await orderCount(h, { merchantId: w.merchantId })).toBe(0)
  })

  it('同一商品兩筆預期單價 50、60，現價 60：整單 PRICE_CHANGED', async () => {
    const w = await world(h, { products: [{ name: '套餐', unitPrice: 60, available: 10 }] })
    const p = w.products[0]
    const r = await submit(h, w.student.cookie, w.merchantId, [{ ...line(p, 1), expectedUnitPrice: 50 }, line(p, 1)])
    expect(r.status).toBe(409)
    expect(r.body.code).toBe('PRICE_CHANGED')
    expect(r.body.details).toEqual([{ productId: p.id, name: '套餐', unitPrice: 60 }])
    expect(await available(h, p.id)).toBe(10)
  })

  it('改價 → 409 → 以新價格與新識別重送 → 201，可用量只扣一次', async () => {
    const w = await world(h)
    const rice = w.products[0]
    await h.patch(`/merchant/products/${rice.id}`, { unitPrice: 99 }, w.merchant.cookie)
    const first = await submit(h, w.student.cookie, w.merchantId, [line(rice, 2)])
    expect(first.status).toBe(409)
    const latest = first.body.details[0]
    const again = await submit(h, w.student.cookie, w.merchantId, [line({ id: rice.id, name: latest.name, unitPrice: latest.unitPrice }, 2)])
    expect(again.status).toBe(201)
    expect(again.body.total).toBe(198)
    expect(await available(h, rice.id)).toBe(8)
    expect(await orderCount(h, { studentId: w.student.accountId })).toBe(1)
  })
})

describe('TC-014-01 任一項檢查不符，整單不成立且可用量不變', () => {
  const expectNothingChanged = async (w: Awaited<ReturnType<typeof world>>, before: number[]) => {
    expect(await stocks(h, w.products)).toEqual(before)
    expect(await orderCount(h, { merchantId: w.merchantId })).toBe(0)
    expect(await h.sql('SELECT 1 FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.merchant_id = $1', [w.merchantId])).toHaveLength(0)
  }

  it('可用量不足：列出所有不足的商品與目前可用量', async () => {
    const w = await world(h, {
      products: [
        { name: 'A', unitPrice: 10, available: 1 },
        { name: 'B', unitPrice: 10, available: 5 },
        { name: 'C', unitPrice: 10, available: 0 },
      ],
    })
    const before = await stocks(h, w.products)
    const r = await submit(h, w.student.cookie, w.merchantId, [line(w.p('A'), 2), line(w.p('B'), 5), line(w.p('C'), 1)])
    expect(r.status).toBe(409)
    expect(r.body).toMatchObject({
      code: 'INSUFFICIENT_STOCK',
      details: [
        { productId: w.p('A').id, available: 1 },
        { productId: w.p('C').id, available: 0 },
      ],
    })
    await expectNothingChanged(w, before)
  })

  it('商品不可用與價格變動並存：只回 PRODUCT_UNAVAILABLE（只列不可用的商品）', async () => {
    const w = await world(h)
    const [rice, tea] = w.products
    await h.sql('UPDATE products SET listed = false WHERE id = $1', [rice.id])
    await h.sql('UPDATE products SET unit_price = 99 WHERE id = $1', [tea.id])
    const before = await stocks(h, w.products)
    const r = await submit(h, w.student.cookie, w.merchantId, [line(rice, 1), line(tea, 1)])
    expect(r.status).toBe(409)
    expect(r.body).toMatchObject({ code: 'PRODUCT_UNAVAILABLE', details: [{ productId: rice.id }] })
    await expectNothingChanged(w, before)
  })

  it('價格變動與可用量不足並存：回 PRICE_CHANGED', async () => {
    const w = await world(h, { products: [{ name: 'A', unitPrice: 10, available: 1 }, { name: 'B', unitPrice: 10, available: 9 }] })
    await h.sql('UPDATE products SET unit_price = 11 WHERE id = $1', [w.p('B').id])
    const before = await stocks(h, w.products)
    const r = await submit(h, w.student.cookie, w.merchantId, [line(w.p('A'), 5), line(w.p('B'), 1)])
    expect(r.status).toBe(409)
    expect(r.body.code).toBe('PRICE_CHANGED')
    await expectNothingChanged(w, before)
  })

  it('只有「其他商家的商品」一項不符：整單失敗，兩個商家的可用量都不變', async () => {
    const w = await world(h)
    const other = await world(h)
    const before = await stocks(h, w.products)
    const otherBefore = await stocks(h, other.products)
    const r = await submit(h, w.student.cookie, w.merchantId, [line(w.products[0], 1), line(w.products[1], 1), line(other.products[0], 1)])
    expect(r.status).toBe(409)
    expect(r.body).toMatchObject({ code: 'PRODUCT_UNAVAILABLE', details: [{ productId: other.products[0].id }] })
    await expectNothingChanged(w, before)
    expect(await stocks(h, other.products)).toEqual(otherBefore)
  })

  it('保留成功後由呼叫端回滾：可用量不變', async () => {
    const w = await world(h)
    const stock = h.app.get(StockReservation)
    const result = await h.db.transaction(async (tx) => ({
      commit: false,
      value: await stock.reserveForOrder(tx, { merchantId: w.merchantId, lines: w.products.map((p) => ({ ...line(p, 3) })) }),
    }))
    expect(result.ok).toBe(true)
    expect(await stocks(h, w.products)).toEqual([10, 10])
  })

  it('扣減後寫入訂單失敗（模擬資料庫錯誤）：500，扣減一起回滾、沒有訂單，日誌記下原識別', async () => {
    const w = await world(h)
    vi.spyOn(h.app.get(OrderRepository), 'insert').mockRejectedValueOnce(new Error('模擬：連線中斷'))
    const key = randomUUID()
    const r = await submit(h, w.student.cookie, w.merchantId, [line(w.products[0], 2)], key)
    expect(r.status).toBe(500)
    expect(r.body).toEqual({ code: 'INTERNAL_ERROR', message: '系統發生錯誤，請稍後再試' })
    expect(await stocks(h, w.products)).toEqual([10, 10])
    expect(await orderCount(h, { merchantId: w.merchantId })).toBe(0)
    expect(h.logs.submissions().find((e) => e.submissionKey === key)).toMatchObject({ status: 500, code: 'INTERNAL_ERROR', orderId: null })
  })
})

describe('TC-015-01 同一送單識別重送只成立一張訂單', () => {
  it('TC-015-04 同一識別送兩次（連點、回應遺失後重送）：201 → 200 相同主體，可用量只扣一次', async () => {
    const w = await world(h)
    const key = randomUUID()
    const lines = [line(w.products[0], 2)]
    const first = await submit(h, w.student.cookie, w.merchantId, lines, key)
    const second = await submit(h, w.student.cookie, w.merchantId, lines, key)
    expect([first.status, second.status]).toEqual([201, 200])
    expect(second.body).toEqual(first.body)
    expect(await available(h, w.products[0].id)).toBe(8)
    expect(await orderCount(h, { studentId: w.student.accountId })).toBe(1)
  })

  it('同一識別但內容不同：回原訂單，不依新內容成立', async () => {
    const w = await world(h)
    const key = randomUUID()
    const first = await submit(h, w.student.cookie, w.merchantId, [line(w.products[0], 1)], key)
    const second = await submit(h, w.student.cookie, w.merchantId, [line(w.products[1], 5)], key)
    expect(second.status).toBe(200)
    expect(second.body).toEqual(first.body)
    expect(await stocks(h, w.products)).toEqual([9, 10])
  })

  it('識別大小寫不同視為同一個（UUID 正規化成小寫）', async () => {
    const w = await world(h)
    const key = randomUUID()
    await submit(h, w.student.cookie, w.merchantId, [line(w.products[0], 1)], key)
    const upper = await submit(h, w.student.cookie, w.merchantId, [line(w.products[0], 1)], key.toUpperCase())
    expect(upper.status).toBe(200)
    expect((await orderRow(h, upper.body.id)).submission_key).toBe(key)
  })

  it('不同學生用相同識別：各自成立自己的訂單', async () => {
    const w = await world(h)
    const other = await account(h, 'STUDENT')
    const key = randomUUID()
    const a = await submit(h, w.student.cookie, w.merchantId, [line(w.products[0], 1)], key)
    const b = await submit(h, other.cookie, w.merchantId, [line(w.products[0], 1)], key)
    expect([a.status, b.status]).toEqual([201, 201])
    expect(a.body.id).not.toBe(b.body.id)
    expect(await available(h, w.products[0].id)).toBe(8)
  })

  it.each([undefined, '', 'not-a-uuid', '11111111-1111-4111-8111-11111111111'])('Idempotency-Key %j：400，不成立訂單', async (key) => {
    const w = await world(h)
    const headers: Record<string, string> = key === undefined ? {} : { 'Idempotency-Key': key }
    const r = await h.post('/orders', { merchantId: w.merchantId, lines: [line(w.products[0], 1)] }, w.student.cookie, headers)
    expect(r.status).toBe(400)
    expect(await orderCount(h, { studentId: w.student.accountId })).toBe(0)
  })
})

describe('TC-015-03 回應遺失後先查證', () => {
  it('送單前查詢 404、送單後 200 與送單回應相同；都帶 Cache-Control: no-store', async () => {
    const w = await world(h)
    const key = randomUUID()
    const before = await h.get(`/orders/by-submission/${key}`, w.student.cookie)
    expect(before.status).toBe(404)
    expect(before.headers.get('cache-control')).toBe('no-store')
    const created = await submit(h, w.student.cookie, w.merchantId, [line(w.products[0], 1)], key)
    const after = await h.get(`/orders/by-submission/${key.toUpperCase()}`, w.student.cookie)
    expect(after.status).toBe(200)
    expect(after.body).toEqual(created.body)
    expect(after.headers.get('cache-control')).toBe('no-store')
  })

  it('別的學生用同一識別查不到；格式錯誤 400、未登入 401，也都帶 no-store', async () => {
    const w = await world(h)
    const other = await account(h, 'STUDENT')
    const key = randomUUID()
    await submit(h, w.student.cookie, w.merchantId, [line(w.products[0], 1)], key)
    const r1 = await h.get(`/orders/by-submission/${key}`, other.cookie)
    const r2 = await h.get('/orders/by-submission/xyz', w.student.cookie)
    const r3 = await h.get(`/orders/by-submission/${key}`)
    expect([r1.status, r2.status, r3.status]).toEqual([404, 400, 401])
    for (const r of [r1, r2, r3]) expect(r.headers.get('cache-control')).toBe('no-store')
  })
})

describe('TC-007-03 TC-010-01 訂單成立後下架商品', () => {
  it('學生菜單移除、舊購物車送單被拒、已成立訂單內容不變且可照常接單到完成', async () => {
    const w = await world(h)
    const rice = w.products[0]
    const order = await placeOrder(h, w, [line(rice, 1)])
    await h.patch(`/merchant/products/${rice.id}`, { listed: false }, w.merchant.cookie)
    const menu = await h.get(`/merchants/${w.merchantId}/menu`)
    expect(menu.body.products.map((p: { id: number }) => p.id)).not.toContain(rice.id)
    expect((await submit(h, w.student.cookie, w.merchantId, [line(rice, 1)])).body.code).toBe('PRODUCT_UNAVAILABLE')
    await driveTo(h, w, order.id, 'COMPLETED')
    const done = await h.get(`/orders/${order.id}`, w.student.cookie)
    expect(done.body).toMatchObject({ status: 'COMPLETED', items: order.items, total: order.total })
  })
})
