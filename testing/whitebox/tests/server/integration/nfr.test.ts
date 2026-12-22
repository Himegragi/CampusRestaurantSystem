import { Controller, Get, Module } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { OrderRepository } from '@server/orders/order.repository'
import { Harness } from '../../../support/server/harness'
import { driveTo, line, merchantAct, orderRow, placeOrder, requestCode, sidOf, submit, world, email } from '../../../support/server/seed'

// I：非功能需求（NFR-001）與資料規則（DR-001、DR-002）。

const SECRET = 'postgres://admin:hunter2@db.internal:5432/campus'

// 測試專用：一定拋出未預期例外的端點（模擬程式錯誤）
@Controller('wb-boom')
class BoomController {
  @Get()
  boom(): never {
    throw new Error(`連線失敗 ${SECRET}`)
  }
}
@Module({ controllers: [BoomController] })
class BoomModule {}

let h: Harness
beforeAll(async () => {
  h = await Harness.start({ imports: [BoomModule] })
})
afterAll(async () => {
  await h?.close()
})
afterEach(() => {
  vi.restoreAllMocks()
  h.clock.release()
})

describe('TC-N01-01 備註與原因以純文字保存與回傳', () => {
  it('含 <script>、事件屬性、HTML 實體的備註、原因、商品名稱：伺服器不轉換、不刪除，原樣存回', async () => {
    const productName = '<b>粗體</b>&amp;'
    const w = await world(h, { products: [{ name: productName, unitPrice: 10, available: 5 }] })
    const note = `<script>alert("x")</script><img src=x onerror=alert(1)>`
    const o = await placeOrder(h, w, [line(w.products[0], 1, note)])
    expect(o.items[0]).toMatchObject({ name: productName, note })
    const reason = '<a href="javascript:alert(1)">原因</a>'
    const r = await merchantAct(h, w.merchant.cookie, o.id, 'reject', { expectedStatus: 'PENDING_ACCEPTANCE', reason })
    expect(r.body.cancelReason).toBe(reason)
    expect((await orderRow(h, o.id)).cancel_reason).toBe(reason)
    expect((await h.sql('SELECT note FROM order_items WHERE order_id = $1', [o.id]))[0].note).toBe(note)
    expect(r.headers.get('content-type')).toMatch(/^application\/json/)
  })
})

describe('TC-N01-02 錯誤訊息與日誌不含驗證碼、取餐碼、Session 編號', () => {
  it('未知例外：500 INTERNAL_ERROR 固定訊息，不洩漏例外內容；堆疊只寫在伺服器日誌', async () => {
    const r = await h.get('/wb-boom')
    expect(r.status).toBe(500)
    expect(r.body).toEqual({ code: 'INTERNAL_ERROR', message: '系統發生錯誤，請稍後再試' })
    expect(r.text).not.toContain('hunter2')
    expect(r.text).not.toContain('連線失敗')
    expect(h.logs.text).toContain('連線失敗')
  })

  it('送單時資料庫查詢失敗：500 不洩漏內部訊息，送單日誌記 500 INTERNAL_ERROR 與原識別', async () => {
    const w = await world(h)
    vi.spyOn(h.app.get(OrderRepository), 'findByKey').mockRejectedValueOnce(new Error(SECRET))
    const key = randomUUID()
    const r = await submit(h, w.student.cookie, w.merchantId, [line(w.products[0], 1)], key)
    expect(r.status).toBe(500)
    expect(r.text).not.toContain('hunter2')
    expect(h.logs.submissions().find((e) => e.submissionKey === key)).toMatchObject({ status: 500, code: 'INTERNAL_ERROR', orderId: null })
  })

  it('學生登入、送單、商家接單、備妥、輸錯與輸對取餐碼完成：日誌不含驗證碼、Session 編號、取餐碼、信箱', async () => {
    const w = await world(h)
    const from = h.logs.lines.length
    const address = email('logcheck')
    const code = await requestCode(h, address)
    const login = await h.post('/auth/login', { email: address, code })
    const sid = sidOf(login.setCookie)!
    const cookie = `sid=${sid}`
    const key = randomUUID()
    const created = await submit(h, cookie, w.merchantId, [line(w.products[0], 1)], key)
    expect(created.status).toBe(201)
    const replay = await submit(h, cookie, w.merchantId, [line(w.products[0], 1)], key)
    expect(replay.status).toBe(200)
    await driveTo(h, w, created.body.id, 'READY_FOR_PICKUP')
    const pickup = created.body.pickupCode as string
    const wrong = String((Number(pickup) + 1) % 10000).padStart(4, '0')
    const bad = await merchantAct(h, w.merchant.cookie, created.body.id, 'complete', { expectedStatus: 'READY_FOR_PICKUP', pickupCode: wrong })
    expect(bad.status).toBe(422)
    expect(bad.text).not.toContain(pickup)
    await merchantAct(h, w.merchant.cookie, created.body.id, 'complete', { expectedStatus: 'READY_FOR_PICKUP', pickupCode: pickup })

    const logs = h.logs.text
    for (const secret of [sid, w.student.sid, w.merchant.sid, address]) expect(logs).not.toContain(secret)
    for (const secret of [code, pickup, wrong]) expect(h.logs.linesWith(secret, from)).toEqual([])
    // 成功的送單日誌：201 與 200 各一行，附訂單編號，只有規定的欄位
    const entries = h.logs.submissions().filter((e) => e.submissionKey === key)
    expect(entries.map((e) => [e.status, e.orderId, e.code])).toEqual([
      [201, created.body.id, null],
      [200, created.body.id, null],
    ])
    for (const e of entries) expect(Object.keys(e).sort()).toEqual(['code', 'merchantId', 'orderId', 'status', 'studentId', 'submissionKey', 'time'])
  })

  it('送單被拒與驗證失敗也各留一行日誌（409 帶錯誤碼、400 為 VALIDATION_ERROR），一樣沒有取餐碼與信箱', async () => {
    const w = await world(h, { accepting: false })
    const k1 = randomUUID()
    const k2 = randomUUID()
    await submit(h, w.student.cookie, w.merchantId, [line(w.products[0], 1)], k1)
    await submit(h, w.student.cookie, w.merchantId, [{ ...line(w.products[0], 1), quantity: 0 }], k2)
    const byKey = Object.fromEntries(h.logs.submissions().map((e) => [e.submissionKey, e]))
    expect(byKey[k1]).toMatchObject({ status: 409, code: 'MERCHANT_NOT_ACCEPTING', orderId: null, merchantId: w.merchantId })
    expect(byKey[k2]).toMatchObject({ status: 400, code: 'VALIDATION_ERROR', orderId: null })
    expect(h.logs.text).not.toContain(w.student.email)
  })
})

describe('TC-DR-01 金額為整數元，時間為 Asia/Taipei', () => {
  it('系統的每條資料庫連線時區都是 Asia/Taipei', async () => {
    // 同時佔用多條連線，確認連線池開出的每一條都套用設定
    const zones = await Promise.all(
      Array.from({ length: 6 }, () => h.db.transaction(async (tx) => {
        await tx.query('SELECT pg_sleep(0.05)')
        const { rows } = await tx.query('SHOW TimeZone')
        return { commit: false, value: rows[0].TimeZone as string }
      })),
    )
    expect(new Set(zones)).toEqual(new Set(['Asia/Taipei']))
    expect((await h.db.query('SHOW TimeZone')).rows[0].TimeZone).toBe('Asia/Taipei')
  })

  it('訂單時間存成 timestamptz：在連線上顯示為 +08，API 以 ISO 8601 UTC 回傳同一個時間點', async () => {
    const w = await world(h)
    const at = new Date('2026-12-20T15:30:00.000Z') // 台北 23:30
    h.clock.freeze(at)
    const o = await placeOrder(h, w, [line(w.products[0], 1)])
    expect(o.createdAt).toBe(at.toISOString())
    const { rows } = await h.db.query('SELECT created_at::text AS t FROM orders WHERE id = $1', [o.id])
    expect(rows[0].t).toBe('2026-12-20 23:30:00+08')
  })

  it('金額欄位是整數型別，回應中的單價、小計、合計都是整數', async () => {
    const w = await world(h)
    const o = await placeOrder(h, w, [line(w.products[0], 3), line(w.products[1], 1)])
    for (const v of [o.total, ...o.items.flatMap((i: { unitPrice: number; subtotal: number }) => [i.unitPrice, i.subtotal])]) {
      expect(Number.isInteger(v)).toBe(true)
    }
    const types = await h.sql(
      `SELECT table_name, column_name, data_type FROM information_schema.columns
        WHERE (table_name, column_name) IN (('products','unit_price'),('orders','total'),('order_items','unit_price'),('order_items','subtotal'))
        ORDER BY 1, 2`,
    )
    expect(types.every((t) => t.data_type === 'integer')).toBe(true)
    expect(types).toHaveLength(4)
    await expect(h.sql('UPDATE products SET unit_price = 1.5 WHERE id = $1', [w.products[0].id])).resolves.toBeDefined()
    // integer 欄位不保存小數：1.5 會被四捨五入成整數
    expect((await h.sql('SELECT unit_price FROM products WHERE id = $1', [w.products[0].id]))[0].unit_price).toBe(2)
  })
})
