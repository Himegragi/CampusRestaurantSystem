import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { Harness, type Res } from '../../../support/server/harness'
import {
  account,
  available,
  driveTo,
  line,
  merchantAct,
  orderRow,
  placeOrder,
  stocks,
  studentCancel,
  world,
  type World,
} from '../../../support/server/seed'

// I：訂單處理（FR-016～FR-023）。時間欄位用凍結的時鐘核對寫入值；可用量與取消者直接讀資料表。

let h: Harness
beforeAll(async () => {
  h = await Harness.start()
})
afterAll(async () => {
  await h?.close()
})
afterEach(() => {
  h.clock.release()
})

const STATUSES = ['PENDING_ACCEPTANCE', 'PREPARING', 'READY_FOR_PICKUP', 'COMPLETED', 'CANCELLED', 'UNCOLLECTED']
const ACTIONS = ['accept', 'reject', 'cancel', 'ready', 'complete', 'uncollected']
const TIME_COLUMNS = ['created_at', 'accepted_at', 'ready_at', 'completed_at', 'cancelled_at', 'uncollected_at']
const LEGAL: Record<string, Record<string, string>> = {
  PENDING_ACCEPTANCE: { accept: 'PREPARING', reject: 'CANCELLED' },
  PREPARING: { ready: 'READY_FOR_PICKUP', cancel: 'CANCELLED' },
  READY_FOR_PICKUP: { complete: 'COMPLETED', uncollected: 'UNCOLLECTED', cancel: 'CANCELLED' },
}

/** 回應裡所有的鍵（遞迴）與字串值 */
function collect(v: unknown, keys: string[] = [], strings: string[] = []): { keys: string[]; strings: string[] } {
  if (Array.isArray(v)) v.forEach((x) => collect(x, keys, strings))
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      keys.push(k)
      collect(x, keys, strings)
    }
  } else if (typeof v === 'string') strings.push(v)
  return { keys, strings }
}
function expectNoStudentData(r: Res, pickupCode: string) {
  const { keys, strings } = collect(r.body)
  for (const k of ['pickupCode', 'pickup_code', 'studentId', 'student_id', 'email', 'cancelledBy', 'cancelled_by', 'submissionKey']) {
    expect(keys, k).not.toContain(k)
  }
  expect(strings.some((s) => s.includes('@'))).toBe(false)
  expect(r.text).not.toContain(`"${pickupCode}"`)
}

const bodyFor = (action: string, expectedStatus: string, pickupCode: string) => ({
  expectedStatus,
  ...(action === 'reject' || action === 'cancel' ? { reason: '測試原因' } : {}),
  ...(action === 'complete' ? { pickupCode } : {}),
})

describe('TC-016-01 依狀態表轉換，保存每次轉換時間', () => {
  it('待確認 → 製作中 → 可取餐 → 已完成：每個時間欄位在轉換當下寫入一次，之後不再改變，其他欄位為 null', async () => {
    const w = await world(h)
    const t = (m: number) => new Date(Date.UTC(2026, 11, 20, 4, m))
    h.clock.freeze(t(0))
    const o = await placeOrder(h, w, [line(w.products[0], 1)])
    expect(o.createdAt).toBe(t(0).toISOString())
    const steps: Array<[string, string, number, string]> = [
      ['accept', 'PENDING_ACCEPTANCE', 1, 'accepted_at'],
      ['ready', 'PREPARING', 2, 'ready_at'],
      ['complete', 'READY_FOR_PICKUP', 3, 'completed_at'],
    ]
    const written: Record<string, number> = { created_at: t(0).getTime() }
    for (const [action, expectedStatus, minute, column] of steps) {
      h.clock.freeze(t(minute))
      const r = await merchantAct(h, w.merchant.cookie, o.id, action, bodyFor(action, expectedStatus, (await orderRow(h, o.id)).pickup_code))
      expect(r.status).toBe(200)
      written[column] = t(minute).getTime()
      const row = await orderRow(h, o.id)
      for (const c of TIME_COLUMNS) {
        if (c in written) expect(row[c]?.getTime(), c).toBe(written[c])
        else expect(row[c], c).toBeNull()
      }
    }
    const view = await h.get(`/orders/${o.id}`, w.student.cookie)
    expect(view.body).toMatchObject({
      status: 'COMPLETED',
      createdAt: t(0).toISOString(),
      acceptedAt: t(1).toISOString(),
      readyAt: t(2).toISOString(),
      completedAt: t(3).toISOString(),
      cancelledAt: null,
      uncollectedAt: null,
    })
  })

  it.each([
    ['學生取消', 'PENDING_ACCEPTANCE', 'student-cancel', 'cancelled_at', 'cancelledAt'],
    ['商家拒單', 'PENDING_ACCEPTANCE', 'reject', 'cancelled_at', 'cancelledAt'],
    ['商家取消', 'PREPARING', 'cancel', 'cancelled_at', 'cancelledAt'],
    ['商家取消', 'READY_FOR_PICKUP', 'cancel', 'cancelled_at', 'cancelledAt'],
    ['標記未取', 'READY_FOR_PICKUP', 'uncollected', 'uncollected_at', 'uncollectedAt'],
  ])('%s（%s，%s）：在轉換當下寫入 %s，其他時間欄位不變', async (_label, status, action, column, field) => {
    const w = await world(h)
    const t = (m: number) => new Date(Date.UTC(2026, 11, 20, 5, m))
    h.clock.freeze(t(0))
    const o = await placeOrder(h, w, [line(w.products[0], 1)])
    await driveTo(h, w, o.id, status)
    const before = await orderRow(h, o.id)
    expect(before[column]).toBeNull()
    h.clock.freeze(t(7))
    const r =
      action === 'student-cancel'
        ? await studentCancel(h, w.student.cookie, o.id)
        : await merchantAct(h, w.merchant.cookie, o.id, action, bodyFor(action, status, before.pickup_code))
    expect(r.status).toBe(200)
    expect(r.body[field]).toBe(t(7).toISOString())
    const after = await orderRow(h, o.id)
    expect(after[column]?.getTime()).toBe(t(7).getTime())
    for (const c of TIME_COLUMNS.filter((x) => x !== column)) expect(after[c], c).toEqual(before[c])
    expect((await h.get(`/orders/${o.id}`, w.student.cookie)).body[field]).toBe(t(7).toISOString())
  })
})

describe('TC-016-02 不在狀態表上的轉換一律拒絕', () => {
  // 6 種狀態 × 6 種商家動作，每格用一張新訂單，預期狀態都填目前狀態
  const cells = STATUSES.flatMap((status) => ACTIONS.map((action) => [status, action] as const))

  it.each(cells)('目前 %s，商家做 %s', async (status, action) => {
    const w = await world(h)
    const o = await placeOrder(h, w, [line(w.products[0], 1)])
    await driveTo(h, w, o.id, status)
    const before = await orderRow(h, o.id)
    const r = await merchantAct(h, w.merchant.cookie, o.id, action, bodyFor(action, status, before.pickup_code))
    const to = LEGAL[status]?.[action]
    if (to) {
      expect(r.status).toBe(200)
      expect((await orderRow(h, o.id)).status).toBe(to)
    } else {
      expect(r.status).toBe(409)
      expect(r.body).toEqual({ code: 'ORDER_STATE_CHANGED', message: '訂單狀態已改變', details: { status } })
      expect(await orderRow(h, o.id)).toEqual(before)
    }
  })

  it.each(STATUSES)('學生取消 %s 的訂單：只有待商家確認成功', async (status) => {
    const w = await world(h)
    const o = await placeOrder(h, w, [line(w.products[0], 1)])
    await driveTo(h, w, o.id, status)
    const r = await studentCancel(h, w.student.cookie, o.id, status)
    expect(r.status).toBe(status === 'PENDING_ACCEPTANCE' ? 200 : 409)
  })

  it('管理員呼叫學生與商家的訂單端點：403，訂單不變；不認得的動作 404', async () => {
    const w = await world(h)
    const admin = await account(h, 'ADMIN')
    const o = await placeOrder(h, w, [line(w.products[0], 1)])
    const before = await orderRow(h, o.id)
    for (const action of ACTIONS) {
      expect((await merchantAct(h, admin.cookie, o.id, action, bodyFor(action, 'PENDING_ACCEPTANCE', before.pickup_code))).status).toBe(403)
    }
    expect((await studentCancel(h, admin.cookie, o.id)).status).toBe(403)
    expect((await merchantAct(h, w.merchant.cookie, o.id, 'approve', { expectedStatus: 'PENDING_ACCEPTANCE' })).status).toBe(404)
    expect(await orderRow(h, o.id)).toEqual(before)
  })

  it('expectedStatus 缺少或不是有效狀態：400', async () => {
    const w = await world(h)
    const o = await placeOrder(h, w, [line(w.products[0], 1)])
    for (const body of [{}, { expectedStatus: 'pending' }, { expectedStatus: 1 }]) {
      expect((await merchantAct(h, w.merchant.cookie, o.id, 'accept', body)).status).toBe(400)
      expect((await h.post(`/orders/${o.id}/cancel`, body, w.student.cookie)).status).toBe(400)
    }
  })
})

describe('TC-017-01 學生只能取消待商家確認的訂單', () => {
  it('學生取消製作中的訂單：409 附目前狀態，訂單不變', async () => {
    const w = await world(h)
    const o = await placeOrder(h, w, [line(w.products[0], 1)])
    await driveTo(h, w, o.id, 'PREPARING')
    const before = await orderRow(h, o.id)
    const r = await studentCancel(h, w.student.cookie, o.id, 'PENDING_ACCEPTANCE')
    expect(r.status).toBe(409)
    expect(r.body.details).toEqual({ status: 'PREPARING' })
    expect(await orderRow(h, o.id)).toEqual(before)
  })
})

describe('TC-017-02 拒單與商家取消必須填原因（1～100 字）', () => {
  it.each([
    ['reject', 'PENDING_ACCEPTANCE'],
    ['cancel', 'PREPARING'],
    ['cancel', 'READY_FOR_PICKUP'],
  ])('%s（%s）：缺少、空白、101 字回 400 且訂單不變；100 字（全形）可以，原因去除前後空白後保存', async (action, status) => {
    const w = await world(h)
    const o = await placeOrder(h, w, [line(w.products[0], 1)])
    await driveTo(h, w, o.id, status)
    const before = await orderRow(h, o.id)
    for (const reason of [undefined, '', '   ', '原'.repeat(101), 5]) {
      const r = await merchantAct(h, w.merchant.cookie, o.id, action, { expectedStatus: status, reason })
      expect(r.status).toBe(400)
      expect(await orderRow(h, o.id)).toEqual(before)
    }
    const reason = '因'.repeat(99) + '！'
    const ok = await merchantAct(h, w.merchant.cookie, o.id, action, { expectedStatus: status, reason: `  ${reason}  ` })
    expect(ok.status).toBe(200)
    expect(ok.body.cancelReason).toBe(reason)
    const row = await orderRow(h, o.id)
    expect(row).toMatchObject({ status: 'CANCELLED', cancel_reason: reason, cancelled_by: 'MERCHANT' })
    // 學生讀回完整原因
    expect((await h.get(`/orders/${o.id}`, w.student.cookie)).body.cancelReason).toBe(reason)
  })

  it('學生取消：取消者 STUDENT，沒有原因（學生送的 reason 也不保存）', async () => {
    const w = await world(h)
    const o = await placeOrder(h, w, [line(w.products[0], 1)])
    const r = await h.post(`/orders/${o.id}/cancel`, { expectedStatus: 'PENDING_ACCEPTANCE', reason: '不想要了' }, w.student.cookie)
    expect(r.status).toBe(200)
    expect(await orderRow(h, o.id)).toMatchObject({ status: 'CANCELLED', cancelled_by: 'STUDENT', cancel_reason: null })
  })

  it('非取消的轉換不寫取消者與原因', async () => {
    const w = await world(h)
    const o = await placeOrder(h, w, [line(w.products[0], 1)])
    await driveTo(h, w, o.id, 'COMPLETED')
    expect(await orderRow(h, o.id)).toMatchObject({ cancelled_by: null, cancel_reason: null, cancelled_at: null })
  })
})

describe('TC-018-01 待商家確認的訂單被取消或拒單時加回可用量', () => {
  async function setup(): Promise<{ w: World; orderId: number }> {
    const w = await world(h, {
      products: [
        { name: '雞腿飯', unitPrice: 80, available: 10 },
        { name: '紅茶', unitPrice: 25, available: 10 },
        { name: '沒點的', unitPrice: 10, available: 10 },
      ],
    })
    const o = await placeOrder(h, w, [line(w.p('雞腿飯'), 2, '不要辣'), line(w.p('雞腿飯'), 3, '加飯'), line(w.p('紅茶'), 1)])
    expect(await stocks(h, w.products)).toEqual([5, 9, 10])
    return { w, orderId: o.id }
  }

  it('學生取消：兩種商品都加回合併後的數量（雞腿飯 2+3、紅茶 1），沒點的商品不變', async () => {
    const { w, orderId } = await setup()
    expect((await studentCancel(h, w.student.cookie, orderId)).status).toBe(200)
    expect(await stocks(h, w.products)).toEqual([10, 10, 10])
  })

  it('商家拒單：同樣加回', async () => {
    const { w, orderId } = await setup()
    expect((await merchantAct(h, w.merchant.cookie, orderId, 'reject', { expectedStatus: 'PENDING_ACCEPTANCE', reason: '售完' })).status).toBe(200)
    expect(await stocks(h, w.products)).toEqual([10, 10, 10])
  })
})

describe('TC-018-03 接單後取消、完成、未取都不加回', () => {
  it.each([
    ['PREPARING', 'cancel'],
    ['READY_FOR_PICKUP', 'cancel'],
    ['READY_FOR_PICKUP', 'complete'],
    ['READY_FOR_PICKUP', 'uncollected'],
  ])('%s 做 %s：可用量不變', async (status, action) => {
    const w = await world(h)
    const p = w.products[0]
    const o = await placeOrder(h, w, [line(p, 4)])
    await driveTo(h, w, o.id, status)
    const r = await merchantAct(h, w.merchant.cookie, o.id, action, bodyFor(action, status, (await orderRow(h, o.id)).pickup_code))
    expect(r.status).toBe(200)
    expect(await available(h, p.id)).toBe(6)
  })
})

describe('TC-019-01 取餐碼錯誤不能完成', () => {
  it('錯誤：422、狀態不變、訊息不含任一取餐碼；缺少：400；正確：已完成', async () => {
    const w = await world(h)
    const from = h.logs.lines.length
    const o = await placeOrder(h, w, [line(w.products[0], 1)])
    await driveTo(h, w, o.id, 'READY_FOR_PICKUP')
    const code = (await orderRow(h, o.id)).pickup_code as string
    const wrong = String((Number(code) + 1) % 10000).padStart(4, '0')
    const r = await merchantAct(h, w.merchant.cookie, o.id, 'complete', { expectedStatus: 'READY_FOR_PICKUP', pickupCode: wrong })
    expect(r.status).toBe(422)
    expect(r.body).toEqual({ code: 'PICKUP_CODE_MISMATCH', message: '取餐碼不正確' })
    expect(r.text).not.toContain(code)
    expect(r.text).not.toContain(wrong)
    expect((await orderRow(h, o.id)).status).toBe('READY_FOR_PICKUP')
    expect((await merchantAct(h, w.merchant.cookie, o.id, 'complete', { expectedStatus: 'READY_FOR_PICKUP' })).status).toBe(400)
    const done = await merchantAct(h, w.merchant.cookie, o.id, 'complete', { expectedStatus: 'READY_FOR_PICKUP', pickupCode: code })
    expect(done.status).toBe(200)
    expect((await orderRow(h, o.id)).status).toBe('COMPLETED')
    // 只看這張訂單期間的日誌，並排除碰巧相同的時間、編號與 UUID
    expect(h.logs.submissions().some((e) => e.orderId === o.id)).toBe(true)
    expect(h.logs.linesWith(code, from)).toEqual([])
    expect(h.logs.linesWith(wrong, from)).toEqual([])
  })
})

describe('TC-019-02 取餐碼為 4 位數字，只有下單學生看得到', () => {
  it('商家清單與接單、備妥、完成、拒單、未取、製作中與可取餐取消的回應：都沒有取餐碼與學生欄位', async () => {
    const w = await world(h, { products: [{ name: '雞腿飯', unitPrice: 80, available: 50 }] })
    const p = w.products[0]
    const responses: Array<[Res, string]> = []
    const newOrder = async () => {
      const o = await placeOrder(h, w, [line(p, 1)])
      return { id: o.id as number, code: (await orderRow(h, o.id)).pickup_code as string }
    }
    const a = await newOrder()
    responses.push([await merchantAct(h, w.merchant.cookie, a.id, 'accept', { expectedStatus: 'PENDING_ACCEPTANCE' }), a.code])
    responses.push([await merchantAct(h, w.merchant.cookie, a.id, 'ready', { expectedStatus: 'PREPARING' }), a.code])
    responses.push([await merchantAct(h, w.merchant.cookie, a.id, 'complete', { expectedStatus: 'READY_FOR_PICKUP', pickupCode: a.code }), a.code])
    const b = await newOrder()
    responses.push([await merchantAct(h, w.merchant.cookie, b.id, 'reject', { expectedStatus: 'PENDING_ACCEPTANCE', reason: '忙' }), b.code])
    const c = await newOrder()
    await driveTo(h, w, c.id, 'READY_FOR_PICKUP')
    responses.push([await merchantAct(h, w.merchant.cookie, c.id, 'uncollected', { expectedStatus: 'READY_FOR_PICKUP' }), c.code])
    const d = await newOrder()
    await driveTo(h, w, d.id, 'PREPARING')
    responses.push([await merchantAct(h, w.merchant.cookie, d.id, 'cancel', { expectedStatus: 'PREPARING', reason: '缺料' }), d.code])
    const e = await newOrder()
    await driveTo(h, w, e.id, 'READY_FOR_PICKUP')
    responses.push([await merchantAct(h, w.merchant.cookie, e.id, 'cancel', { expectedStatus: 'READY_FOR_PICKUP', reason: '缺料' }), e.code])
    const all = await h.get(`/merchant/orders?status=${STATUSES.join(',')}`, w.merchant.cookie)
    for (const o of [a, b, c, d, e]) responses.push([all, o.code])
    for (const [r, code] of responses) {
      expect(r.status).toBe(200)
      expectNoStudentData(r, code)
    }
  })

  it('學生讀自己的訂單看得到取餐碼，為 4 位數字且等於資料庫的值；資料庫 CHECK 擋下不是 4 位數字的值', async () => {
    const w = await world(h)
    const o = await placeOrder(h, w, [line(w.products[0], 1)])
    const row = await orderRow(h, o.id)
    expect(o.pickupCode).toMatch(/^\d{4}$/)
    expect(o.pickupCode).toBe(row.pickup_code)
    expect((await h.get(`/orders/${o.id}`, w.student.cookie)).body.pickupCode).toBe(row.pickup_code)
    for (const bad of ['123', '12345', 'abcd', '12a4']) {
      await expect(h.sql('UPDATE orders SET pickup_code = $2 WHERE id = $1', [o.id, bad])).rejects.toMatchObject({ code: '23514' })
    }
  })
})

describe('TC-020-01 只有可取餐的訂單能標記未取', () => {
  it('待確認、製作中標記未取：409；可取餐：成功，備妥時間與未取時間都保留', async () => {
    const w = await world(h)
    for (const status of ['PENDING_ACCEPTANCE', 'PREPARING']) {
      const o = await placeOrder(h, w, [line(w.products[0], 1)])
      await driveTo(h, w, o.id, status)
      expect((await merchantAct(h, w.merchant.cookie, o.id, 'uncollected', { expectedStatus: status })).status).toBe(409)
    }
    const readyAt = new Date(Date.UTC(2026, 11, 20, 6, 0))
    const uncollectedAt = new Date(Date.UTC(2026, 11, 20, 6, 30))
    const o = await placeOrder(h, w, [line(w.products[0], 1)])
    h.clock.freeze(readyAt)
    await driveTo(h, w, o.id, 'READY_FOR_PICKUP')
    h.clock.freeze(uncollectedAt)
    const r = await merchantAct(h, w.merchant.cookie, o.id, 'uncollected', { expectedStatus: 'READY_FOR_PICKUP' })
    expect(r.status).toBe(200)
    const row = await orderRow(h, o.id)
    expect(row.status).toBe('UNCOLLECTED')
    expect(row.ready_at?.getTime(), '備妥時間不變').toBe(readyAt.getTime())
    expect(row.uncollected_at?.getTime()).toBe(uncollectedAt.getTime())
  })
})

describe('TC-021-01 學生只查得到自己的訂單', () => {
  it('只列自己的訂單、新到舊、每頁 20 筆', async () => {
    const w = await world(h, { products: [{ name: '小菜', unitPrice: 10, available: 100 }] })
    const other = await account(h, 'STUDENT')
    const ids: number[] = []
    for (let i = 0; i < 21; i++) ids.push((await placeOrder(h, w, [line(w.products[0], 1)])).id)
    await placeOrder(h, w, [line(w.products[0], 1)], other)
    const page1 = await h.get('/orders', w.student.cookie)
    const page2 = await h.get('/orders?page=2', w.student.cookie)
    const page3 = await h.get('/orders?page=3', w.student.cookie)
    expect(page1.body.map((o: { id: number }) => o.id)).toEqual([...ids].reverse().slice(0, 20))
    expect(page2.body.map((o: { id: number }) => o.id)).toEqual([ids[0]])
    expect(page3.body).toEqual([])
    for (const bad of ['0', 'abc', '-1', '1.5']) expect((await h.get(`/orders?page=${bad}`, w.student.cookie)).status).toBe(400)
  })

  it('別人的、不存在的、格式錯誤的訂單編號一律 404；取消別人的訂單也是 404 且不變', async () => {
    const w = await world(h)
    const other = await account(h, 'STUDENT')
    const mine = await placeOrder(h, w, [line(w.products[0], 1)])
    for (const id of [String(mine.id), '987654321', '0', 'abc', '1.5', '-1', '99999999999999999']) {
      expect((await h.get(`/orders/${id}`, other.cookie)).status, id).toBe(404)
    }
    expect((await studentCancel(h, other.cookie, mine.id)).status).toBe(404)
    expect((await orderRow(h, mine.id)).status).toBe('PENDING_ACCEPTANCE')
  })
})

describe('TC-021-02 商家只查得到所屬訂單，可依狀態篩選', () => {
  it('只含所屬商家的訂單、新到舊；預設三個進行中狀態；可重複或逗號多選；不認得的狀態 400', async () => {
    const w = await world(h, { products: [{ name: '小菜', unitPrice: 10, available: 100 }] })
    const other = await world(h)
    await placeOrder(h, other, [line(other.products[0], 1)])
    const byStatus: Record<string, number> = {}
    for (const status of STATUSES) {
      const o = await placeOrder(h, w, [line(w.products[0], 1)])
      await driveTo(h, w, o.id, status)
      byStatus[status] = o.id
    }
    const ids = (r: Res) => r.body.map((o: { id: number }) => o.id)
    const def = await h.get('/merchant/orders', w.merchant.cookie)
    expect(ids(def)).toEqual([byStatus.READY_FOR_PICKUP, byStatus.PREPARING, byStatus.PENDING_ACCEPTANCE])
    const multi = await h.get('/merchant/orders?status=COMPLETED&status=CANCELLED', w.merchant.cookie)
    expect(ids(multi).sort()).toEqual([byStatus.COMPLETED, byStatus.CANCELLED].sort())
    const comma = await h.get('/merchant/orders?status=UNCOLLECTED,COMPLETED', w.merchant.cookie)
    expect(ids(comma).sort()).toEqual([byStatus.UNCOLLECTED, byStatus.COMPLETED].sort())
    const all = await h.get(`/merchant/orders?status=${STATUSES.join(',')}`, w.merchant.cookie)
    expect(ids(all)).toEqual(Object.values(byStatus).sort((a, b) => b - a))
    expect((await h.get('/merchant/orders?status=DONE', w.merchant.cookie)).status).toBe(400)
    expect((await h.get('/merchant/orders?status=', w.merchant.cookie)).status).toBe(400)
  })

  it('跨商家操作 404，訂單不變', async () => {
    const a = await world(h)
    const b = await world(h)
    const o = await placeOrder(h, a, [line(a.products[0], 1)])
    const before = await orderRow(h, o.id)
    for (const action of ACTIONS) {
      expect((await merchantAct(h, b.merchant.cookie, o.id, action, bodyFor(action, 'PENDING_ACCEPTANCE', before.pickup_code))).status).toBe(404)
    }
    expect(await orderRow(h, o.id)).toEqual(before)
  })
})

describe('TC-023-02 送單與接單提交後，對方立即查得到', () => {
  it('學生送單後商家清單立即出現新訂單；商家接單後學生立即看到製作中', async () => {
    const w = await world(h)
    const o = await placeOrder(h, w, [line(w.products[0], 1)])
    const list = await h.get('/merchant/orders', w.merchant.cookie)
    expect(list.body.map((x: { id: number }) => x.id)).toContain(o.id)
    await merchantAct(h, w.merchant.cookie, o.id, 'accept', { expectedStatus: 'PENDING_ACCEPTANCE' })
    expect((await h.get(`/orders/${o.id}`, w.student.cookie)).body.status).toBe('PREPARING')
  })
})
