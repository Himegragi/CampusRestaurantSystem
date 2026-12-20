import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Tx } from '@server/shared/db'
import { StockReservation } from '@server/menu/stock-reservation'
import { OrderRepository } from '@server/orders/order.repository'
import { Harness, type Res } from '../../../support/server/harness'
import {
  account,
  available,
  driveTo,
  line,
  merchantAct,
  orderCount,
  orderRow,
  placeOrder,
  studentCancel,
  submit,
  world,
} from '../../../support/server/seed'

// I：並行與鎖（NFR-002、FR-005、FR-009、FR-015、FR-016、FR-018）。
// 黑箱只能「同時送出、看結果」；白箱用一條測試連線先持有鎖，讓請求依指定順序排隊，
// 或在交易中間暫停，因此每條路徑都能確定地走到，並直接核對資料庫。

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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => (resolve = r))
  return { promise, resolve }
}
function settled<T>(p: Promise<T>) {
  const s = { done: false }
  void p.then(
    () => (s.done = true),
    () => (s.done = true),
  )
  return s
}

/** 先鎖住 table 的一列，依序送出請求（每個都確認已在排隊），再放開鎖 */
async function queued(table: 'orders' | 'products', id: number, requests: Array<() => Promise<Res>>): Promise<Res[]> {
  const c = await h.client()
  try {
    await c.query('BEGIN')
    await c.query(`SELECT 1 FROM ${table} WHERE id = $1 FOR UPDATE`, [id])
    const pending: Promise<Res>[] = []
    for (const [i, req] of requests.entries()) {
      pending.push(req())
      await h.waitLockWaiters(i + 1)
    }
    await c.query('COMMIT')
    return await Promise.all(pending)
  } finally {
    c.release()
  }
}

describe('TC-005-02 送單與暫停同時發生，以當下設定判斷', () => {
  it('送單交易的加鎖順序：先以 FOR SHARE 鎖商家，再依編號由小到大 FOR UPDATE 鎖商品，最後依編號扣減', async () => {
    const w = await world(h)
    const [small, big] = [...w.products].sort((a, b) => a.id - b.id)
    const statements: Array<[string, unknown[] | undefined]> = []
    await h.db.transaction(async (tx) => {
      const recording: Tx = {
        query: (text: string, params?: unknown[]) => {
          statements.push([text.replace(/\s+/g, ' '), params])
          return tx.query(text, params)
        },
      }
      const r = await h.app.get(StockReservation).reserveForOrder(recording, {
        merchantId: w.merchantId,
        lines: [{ ...line(big, 1) }, { ...line(small, 2) }, { ...line(big, 1) }],
      })
      expect(r.ok).toBe(true)
      return { commit: false, value: null }
    })
    expect(statements[0][0]).toMatch(/FROM merchants WHERE id = \$1 FOR SHARE/)
    expect(statements[1][0]).toMatch(/FROM products WHERE id = ANY\(\$1::bigint\[\]\) ORDER BY id FOR UPDATE/)
    expect(statements[1][1]).toEqual([[small.id, big.id]])
    const updates = statements.filter(([t]) => t.startsWith('UPDATE products'))
    expect(updates.map(([, p]) => p)).toEqual([
      [small.id, 2],
      [big.id, 2],
    ])
  })

  it('送單先鎖住商家：暫停的更新要等送單提交後才完成；之後的送單被拒', async () => {
    const w = await world(h)
    const repo = h.app.get(OrderRepository)
    const insert = repo.insert.bind(repo)
    const reached = deferred()
    const gate = deferred()
    vi.spyOn(repo, 'insert').mockImplementationOnce(async (...args: Parameters<OrderRepository['insert']>) => {
      reached.resolve()
      await gate.promise
      return insert(...args)
    })
    const order = submit(h, w.student.cookie, w.merchantId, [line(w.products[0], 1)])
    await reached.promise // 送單交易已鎖住商家與商品，停在寫入訂單之前
    const pause = h.patch('/merchant/accepting', { accepting: false }, w.merchant.cookie)
    await h.waitLockWaiters(1)
    const pauseState = settled(pause)
    await sleep(300)
    expect(pauseState.done).toBe(false)
    gate.resolve()
    expect((await order).status).toBe(201)
    expect((await pause).status).toBe(200)
    const later = await submit(h, w.student.cookie, w.merchantId, [line(w.products[0], 1)])
    expect(later.body.code).toBe('MERCHANT_NOT_ACCEPTING')
    expect(await orderCount(h, { merchantId: w.merchantId })).toBe(1)
    expect(await available(h, w.products[0].id)).toBe(9)
  })

  it('暫停先更新且還沒提交：送單等待，暫停提交後被拒，可用量不變', async () => {
    const w = await world(h)
    const c = await h.client()
    await c.query('BEGIN')
    await c.query('UPDATE merchants SET accepting = false WHERE id = $1', [w.merchantId])
    const order = submit(h, w.student.cookie, w.merchantId, [line(w.products[0], 1)])
    await h.waitLockWaiters(1)
    const orderState = settled(order)
    await sleep(300)
    expect(orderState.done).toBe(false)
    await c.query('COMMIT')
    c.release()
    const r = await order
    expect(r.status).toBe(409)
    expect(r.body.code).toBe('MERCHANT_NOT_ACCEPTING')
    expect(await available(h, w.products[0].id)).toBe(10)
    expect(await orderCount(h, { merchantId: w.merchantId })).toBe(0)
  })

  it('暫停先更新後又回滾（沒有真的暫停）：等待中的送單照常成立', async () => {
    const w = await world(h)
    const c = await h.client()
    await c.query('BEGIN')
    await c.query('UPDATE merchants SET accepting = false WHERE id = $1', [w.merchantId])
    const order = submit(h, w.student.cookie, w.merchantId, [line(w.products[0], 1)])
    await h.waitLockWaiters(1)
    await c.query('ROLLBACK')
    c.release()
    expect((await order).status).toBe(201)
  })
})

describe('TC-009-03 同時搶最後 1 份，只有 1 人成功', () => {
  it('可用量 1，10 位學生的送單都排在商品鎖後面：恰好 1 筆 201、9 筆 INSUFFICIENT_STOCK，最後為 0', async () => {
    const w = await world(h, { products: [{ name: '最後一份', unitPrice: 50, available: 1 }] })
    const p = w.products[0]
    const students = await Promise.all(Array.from({ length: 10 }, () => account(h, 'STUDENT')))
    const results = await queued(
      'products',
      p.id,
      students.map((s) => () => submit(h, s.cookie, w.merchantId, [line(p, 1)])),
    )
    expect(results.filter((r) => r.status === 201)).toHaveLength(1)
    const rejected = results.filter((r) => r.status === 409)
    expect(rejected).toHaveLength(9)
    for (const r of rejected) expect(r.body).toMatchObject({ code: 'INSUFFICIENT_STOCK', details: [{ productId: p.id, available: 0 }] })
    expect(await available(h, p.id)).toBe(0)
    expect(await orderCount(h, { merchantId: w.merchantId })).toBe(1)
  })

  it('不排隊直接同時送出 10 筆，重複 5 輪：每輪恰好 1 筆成立，可用量不為負', async () => {
    for (let round = 0; round < 5; round++) {
      const w = await world(h, { products: [{ name: '限量', unitPrice: 50, available: 1 }] })
      const students = await Promise.all(Array.from({ length: 10 }, () => account(h, 'STUDENT')))
      const results = await Promise.all(students.map((s) => submit(h, s.cookie, w.merchantId, [line(w.products[0], 1)])))
      expect(results.filter((r) => r.status === 201)).toHaveLength(1)
      expect(results.filter((r) => r.status === 409)).toHaveLength(9)
      expect(await available(h, w.products[0].id)).toBe(0)
    }
  })

  it('兩張訂單以相反明細順序 (A,B)、(B,A) 同時送出 20 輪：不會死結，總量一致', async () => {
    const w = await world(h, { products: [{ name: 'A', unitPrice: 10, available: 100 }, { name: 'B', unitPrice: 10, available: 100 }] })
    const other = await account(h, 'STUDENT')
    const [a, b] = w.products
    for (let round = 0; round < 20; round++) {
      const results = await Promise.all([
        submit(h, w.student.cookie, w.merchantId, [line(a, 1), line(b, 1)]),
        submit(h, other.cookie, w.merchantId, [line(b, 1), line(a, 1)]),
      ])
      expect(results.map((r) => r.status)).toEqual([201, 201])
    }
    expect([await available(h, a.id), await available(h, b.id)]).toEqual([60, 60])
    expect(h.logs.text).not.toMatch(/deadlock/i)
  })
})

describe('TC-015-02 同一送單識別同時送出只成立一張訂單', () => {
  // 先鎖住商品列，兩個請求都在鎖前排隊：兩者都已查過「沒有這個識別的訂單」
  async function sameKeyRace(stock: number) {
    const w = await world(h, { products: [{ name: '雞腿飯', unitPrice: 80, available: stock }] })
    const p = w.products[0]
    const reservation = h.app.get(StockReservation)
    const reserve = vi.spyOn(reservation, 'reserveForOrder')
    const key = randomUUID()
    const send = () => submit(h, w.student.cookie, w.merchantId, [line(p, 1)], key)
    const results = await queued('products', p.id, [send, send])
    const outcomes = await Promise.all(reserve.mock.results.map((r) => r.value))
    return { w, p, results, outcomes }
  }

  it('剩 1 份：第二個請求的檢查失敗（可用量不足），改查到原單回 200；只有一張訂單', async () => {
    const { w, p, results, outcomes } = await sameKeyRace(1)
    expect(outcomes.map((o) => (o.ok ? 'ok' : o.code))).toEqual(['ok', 'INSUFFICIENT_STOCK'])
    expect(results.map((r) => r.status)).toEqual([201, 200])
    expect(results[1].body).toEqual(results[0].body)
    expect(await orderCount(h, { studentId: w.student.accountId })).toBe(1)
    expect(await available(h, p.id)).toBe(0)
  })

  it('剩 2 份：兩個請求的檢查都通過，第二個寫入時違反唯一限制，交易回滾後查到原單回 200；可用量只扣一次', async () => {
    const { w, p, results, outcomes } = await sameKeyRace(2)
    expect(outcomes.map((o) => (o.ok ? 'ok' : o.code))).toEqual(['ok', 'ok'])
    expect(results.map((r) => r.status)).toEqual([201, 200])
    expect(results[1].body).toEqual(results[0].body)
    expect(await orderCount(h, { studentId: w.student.accountId })).toBe(1)
    expect(await available(h, p.id)).toBe(1)
  })

  it('同一識別 5 個請求同時送出：1 個 201、4 個 200，主體相同', async () => {
    const w = await world(h)
    const key = randomUUID()
    const results = await Promise.all(Array.from({ length: 5 }, () => submit(h, w.student.cookie, w.merchantId, [line(w.products[0], 1)], key)))
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 201])
    for (const r of results) expect(r.body).toEqual(results[0].body)
    expect(await available(h, w.products[0].id)).toBe(9)
  })
})

describe('TC-016-03 兩個操作同時發生，只有一方成功', () => {
  // 依「回 200 的一方」推導最終狀態，再核對資料庫、409 附的狀態與可用量
  async function verify(orderId: number, productId: number, results: Res[], expected: { status: string; restocked: boolean; cancelledBy?: string }) {
    const [win, lose] = results
    expect(win.status).toBe(200)
    expect(win.body.status).toBe(expected.status)
    expect(lose.status).toBe(409)
    expect(lose.body).toEqual({ code: 'ORDER_STATE_CHANGED', message: '訂單狀態已改變', details: { status: expected.status } })
    const row = await orderRow(h, orderId)
    expect(row.status).toBe(expected.status)
    expect(row.cancelled_by).toBe(expected.cancelledBy ?? null)
    expect(await available(h, productId)).toBe(expected.restocked ? 10 : 8)
  }

  it('商家接單先排到、學生取消後到：接單成功，取消 409 附「製作中」，可用量不加回', async () => {
    const w = await world(h)
    const p = w.products[0]
    const o = await placeOrder(h, w, [line(p, 2)])
    const results = await queued('orders', o.id, [
      () => merchantAct(h, w.merchant.cookie, o.id, 'accept', { expectedStatus: 'PENDING_ACCEPTANCE' }),
      () => studentCancel(h, w.student.cookie, o.id),
    ])
    await verify(o.id, p.id, results, { status: 'PREPARING', restocked: false })
  })

  it('學生取消先排到、商家接單後到：取消成功並加回，接單 409 附「已取消」', async () => {
    const w = await world(h)
    const p = w.products[0]
    const o = await placeOrder(h, w, [line(p, 2)])
    const results = await queued('orders', o.id, [
      () => studentCancel(h, w.student.cookie, o.id),
      () => merchantAct(h, w.merchant.cookie, o.id, 'accept', { expectedStatus: 'PENDING_ACCEPTANCE' }),
    ])
    await verify(o.id, p.id, results, { status: 'CANCELLED', restocked: true, cancelledBy: 'STUDENT' })
  })

  it('兩個商家分頁對製作中訂單：備妥先到 → 取消 409 附「可取餐」', async () => {
    const w = await world(h)
    const p = w.products[0]
    const o = await placeOrder(h, w, [line(p, 2)])
    await driveTo(h, w, o.id, 'PREPARING')
    const results = await queued('orders', o.id, [
      () => merchantAct(h, w.merchant.cookie, o.id, 'ready', { expectedStatus: 'PREPARING' }),
      () => merchantAct(h, w.merchant.cookie, o.id, 'cancel', { expectedStatus: 'PREPARING', reason: '缺料' }),
    ])
    await verify(o.id, p.id, results, { status: 'READY_FOR_PICKUP', restocked: false })
  })

  it('兩個商家分頁對製作中訂單：取消先到 → 備妥 409 附「已取消」；製作中取消不加回', async () => {
    const w = await world(h)
    const p = w.products[0]
    const o = await placeOrder(h, w, [line(p, 2)])
    await driveTo(h, w, o.id, 'PREPARING')
    const results = await queued('orders', o.id, [
      () => merchantAct(h, w.merchant.cookie, o.id, 'cancel', { expectedStatus: 'PREPARING', reason: '缺料' }),
      () => merchantAct(h, w.merchant.cookie, o.id, 'ready', { expectedStatus: 'PREPARING' }),
    ])
    await verify(o.id, p.id, results, { status: 'CANCELLED', restocked: false, cancelledBy: 'MERCHANT' })
    expect((await orderRow(h, o.id)).cancel_reason).toBe('缺料')
  })

  it('用舊畫面的狀態操作：409 附目前狀態，訂單不變（即使轉換本身合法）', async () => {
    const w = await world(h)
    const o = await placeOrder(h, w, [line(w.products[0], 1)])
    await driveTo(h, w, o.id, 'READY_FOR_PICKUP')
    const before = await orderRow(h, o.id)
    const r = await merchantAct(h, w.merchant.cookie, o.id, 'ready', { expectedStatus: 'PREPARING' })
    expect(r.status).toBe(409)
    expect(r.body.details).toEqual({ status: 'READY_FOR_PICKUP' })
    const r2 = await merchantAct(h, w.merchant.cookie, o.id, 'cancel', { expectedStatus: 'PREPARING', reason: 'x' })
    expect(r2.body.details).toEqual({ status: 'READY_FOR_PICKUP' })
    expect(await orderRow(h, o.id)).toEqual(before)
  })
})

describe('TC-018-02 重複或同時取消只加回一次', () => {
  it('先後取消兩次：第二次 409，只加回一次', async () => {
    const w = await world(h)
    const p = w.products[0]
    const o = await placeOrder(h, w, [line(p, 3)])
    expect((await studentCancel(h, w.student.cookie, o.id)).status).toBe(200)
    const again = await studentCancel(h, w.student.cookie, o.id)
    expect(again.status).toBe(409)
    expect(again.body.details).toEqual({ status: 'CANCELLED' })
    expect(await available(h, p.id)).toBe(10)
  })

  it('兩個學生取消排在同一個鎖後：一個 200、一個 409，只加回一次', async () => {
    const w = await world(h)
    const p = w.products[0]
    const o = await placeOrder(h, w, [line(p, 3)])
    const results = await queued('orders', o.id, [() => studentCancel(h, w.student.cookie, o.id), () => studentCancel(h, w.student.cookie, o.id)])
    expect(results.map((r) => r.status)).toEqual([200, 409])
    expect(await available(h, p.id)).toBe(10)
  })

  it('商家拒單與學生取消同時：只有一方成功，只加回一次，取消者是成功的一方', async () => {
    for (const rejectFirst of [true, false]) {
      const w = await world(h)
      const p = w.products[0]
      const o = await placeOrder(h, w, [line(p, 3)])
      const reject = () => merchantAct(h, w.merchant.cookie, o.id, 'reject', { expectedStatus: 'PENDING_ACCEPTANCE', reason: '太忙' })
      const cancel = () => studentCancel(h, w.student.cookie, o.id)
      const results = await queued('orders', o.id, rejectFirst ? [reject, cancel] : [cancel, reject])
      expect(results.map((r) => r.status)).toEqual([200, 409])
      expect(await available(h, p.id)).toBe(10)
      expect((await orderRow(h, o.id)).cancelled_by).toBe(rejectFirst ? 'MERCHANT' : 'STUDENT')
    }
  })
})
