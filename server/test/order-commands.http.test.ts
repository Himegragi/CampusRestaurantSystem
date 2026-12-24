import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../src/app.module'
import { SessionStore } from '../src/identity/session.store'
import { PickupCodeGenerator } from '../src/orders/pickup-code.generator'
import { Db } from '../src/shared/db'
import { createSessionCookie, insertMerchant, resetIdentityTables, seedOrderWorld, SeededProduct } from './helpers'

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((r) => (resolve = r))
  return { promise, resolve }
}

// 所有鍵（遞迴）與字串值
function collect(v: unknown, keys: string[] = [], strings: string[] = []) {
  if (Array.isArray(v)) v.forEach((x) => collect(x, keys, strings))
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      keys.push(k)
      collect(x, keys, strings)
    }
  } else if (typeof v === 'string') strings.push(v)
  return { keys, strings }
}
const expectNoStudentData = (body: unknown) => {
  const { keys, strings } = collect(body)
  for (const k of ['pickupCode', 'studentId', 'student_id', 'email', 'cancelledBy', 'cancelled_by']) {
    expect(keys).not.toContain(k)
  }
  expect(strings.some((s) => s.includes('@'))).toBe(false)
}

describe('Orders 狀態操作與商家端點（階段 4b）', () => {
  let app: INestApplication
  let server: ReturnType<INestApplication['getHttpServer']>
  let db: Db
  let sessions: SessionStore
  let merchantId: number
  let products: SeededProduct[]
  let merchant: string
  let student: string

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = mod.createNestApplication()
    await app.init()
    server = app.getHttpServer()
    db = app.get(Db)
    sessions = app.get(SessionStore)
  })
  afterAll(async () => {
    await app.close()
  })
  beforeEach(async () => {
    await resetIdentityTables(db)
    ;({ merchantId, products, merchantCookie: merchant, studentCookie: student } = await seedOrderWorld(db, sessions))
    vi.spyOn(app.get(PickupCodeGenerator), 'generate').mockReturnValue('4827')
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const [chicken, tea] = [0, 1]
  const json = (r: request.Test, cookie: string | undefined, body?: unknown) => {
    if (cookie) r.set('Cookie', cookie)
    return body === undefined ? r : r.set('Content-Type', 'application/json').send(JSON.stringify(body))
  }
  const line = (i: number, quantity: number) => ({
    productId: products[i].id,
    quantity,
    note: '',
    expectedName: products[i].name,
    expectedUnitPrice: products[i].unitPrice,
  })
  // 以 POST /orders 建立訂單，回傳編號
  const place = async (lines = [line(chicken, 1), line(chicken, 1), line(tea, 1)], cookie = student) => {
    const res = await json(request(server).post('/orders').set('Idempotency-Key', randomUUID()), cookie, {
      merchantId,
      lines,
    })
    expect(res.status).toBe(201)
    return res.body.id as number
  }
  const act = (id: number | string, action: string, body: unknown, cookie: string | null = merchant) =>
    json(request(server).post(`/merchant/orders/${id}/${action}`), cookie ?? undefined, body)
  const cancelAsStudent = (id: number | string, body: unknown, cookie: string | null = student) =>
    json(request(server).post(`/orders/${id}/cancel`), cookie ?? undefined, body)
  const list = (query = '', cookie: string | null = merchant) =>
    json(request(server).get(`/merchant/orders${query}`), cookie ?? undefined)
  const row = async (id: number) => (await db.query('SELECT * FROM orders WHERE id = $1', [id])).rows[0]
  const stock = async (i: number) =>
    (await db.query('SELECT available FROM products WHERE id = $1', [products[i].id])).rows[0].available as number
  const PENDING = 'PENDING_ACCEPTANCE'
  const PREPARING = 'PREPARING'
  const READY = 'READY_FOR_PICKUP'
  const toPreparing = async (id: number) => expect((await act(id, 'accept', { expectedStatus: PENDING })).status).toBe(200)
  const toReady = async (id: number) => {
    await toPreparing(id)
    expect((await act(id, 'ready', { expectedStatus: PREPARING })).status).toBe(200)
  }

  // 輪詢 pg_stat_activity，直到至少 n 個符合的查詢正在等鎖
  const waitForLockWaits = async (pattern: string, n: number) => {
    for (let i = 0; i < 1000; i++) {
      const { rows } = await db.query(
        `SELECT count(*)::int AS c FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE $1 AND pid <> pg_backend_pid()`,
        [pattern],
      )
      if (rows[0].c >= n) return
      await new Promise((r) => setTimeout(r, 10))
    }
    throw new Error('等不到鎖等待')
  }
  // 先由另一條連線鎖住訂單列，等兩個請求都卡在 SELECT … FOR UPDATE，再放開
  const raceOnOrder = async (id: number, a: () => Promise<request.Response>, b: () => Promise<request.Response>) => {
    const locked = deferred()
    const gate = deferred()
    const holder = db.transaction(async (tx) => {
      await tx.query('SELECT 1 FROM orders WHERE id = $1 FOR UPDATE', [id])
      locked.resolve()
      await gate.promise
      return { commit: true, value: null }
    })
    await locked.promise
    try {
      // supertest 的請求要 await（呼叫 then）才會真的送出
      const pa = (async () => await a())()
      const pb = (async () => await b())()
      await waitForLockWaits('SELECT%FROM orders%FOR UPDATE%', 2)
      gate.resolve()
      await holder
      return await Promise.all([pa, pb])
    } finally {
      gate.resolve() // 失敗時也要放開，避免鎖住後續測試
    }
  }

  describe('FR-016 狀態推進', () => {
    it('待確認 → 製作中 → 可取餐 → 已完成，每個時間欄位只寫一次，其他欄位為 null', async () => {
      const id = await place()
      const cols = ['accepted_at', 'ready_at', 'completed_at', 'cancelled_at', 'uncollected_at']
      const times = (r: any) => cols.map((c) => r[c]?.getTime() ?? null)
      let before = times(await row(id))
      expect(before).toEqual([null, null, null, null, null])

      const steps: [string, string, object, string, number][] = [
        ['accept', PENDING, {}, 'PREPARING', 0],
        ['ready', PREPARING, {}, 'READY_FOR_PICKUP', 1],
        ['complete', READY, { pickupCode: '4827' }, 'COMPLETED', 2],
      ]
      for (const [action, expectedStatus, extra, status, col] of steps) {
        const res = await act(id, action, { expectedStatus, ...extra })
        expect(res.status).toBe(200)
        expect(res.body.status).toBe(status)
        const after = times(await row(id))
        after.forEach((t, i) => {
          if (i < col) expect(t).toBe(before[i])
          else if (i === col) {
            expect(t).not.toBeNull()
            expect(before[i]).toBeNull()
          } else expect(t).toBeNull()
        })
        before = after
      }
      expect((await row(id)).cancel_reason).toBeNull()
    })

    it('expectedStatus 與目前不符 → 409 並附目前狀態', async () => {
      const id = await place()
      const res = await act(id, 'ready', { expectedStatus: PREPARING })
      expect(res.status).toBe(409)
      expect(res.body).toMatchObject({ code: 'ORDER_STATE_CHANGED', message: '訂單狀態已改變', details: { status: PENDING } })
      const res2 = await act(id, 'ready', { expectedStatus: PENDING }) // 預期正確但轉換不合法
      expect(res2.status).toBe(409)
      expect(res2.body.details).toEqual({ status: PENDING })
      expect((await row(id)).status).toBe(PENDING)
    })

    it('並行（a）：商家接單與學生取消同一張待確認訂單，只有一方成功', async () => {
      const id = await place()
      const [r1, r2] = await raceOnOrder(
        id,
        () => act(id, 'accept', { expectedStatus: PENDING }),
        () => cancelAsStudent(id, { expectedStatus: PENDING }),
      )
      const statuses = [r1.status, r2.status].sort()
      expect(statuses).toEqual([200, 409])
      const loser = r1.status === 409 ? r1 : r2
      expect(loser.body.message).toBe('訂單狀態已改變')
      expect(['PREPARING', 'CANCELLED']).toContain((await row(id)).status)
      expect(loser.body.details.status).toBe((await row(id)).status)
    })

    it('並行（b）：兩個商家分頁對製作中訂單分別 ready 與 cancel，只有一方成功', async () => {
      const id = await place()
      await toPreparing(id)
      const [r1, r2] = await raceOnOrder(
        id,
        () => act(id, 'ready', { expectedStatus: PREPARING }),
        () => act(id, 'cancel', { expectedStatus: PREPARING, reason: '食材用完' }),
      )
      expect([r1.status, r2.status].sort()).toEqual([200, 409])
      const loser = r1.status === 409 ? r1 : r2
      expect(loser.body.message).toBe('訂單狀態已改變')
    })
  })

  describe('FR-017 取消與拒單', () => {
    it('學生取消製作中訂單 → 409', async () => {
      const id = await place()
      await toPreparing(id)
      const res = await cancelAsStudent(id, { expectedStatus: PREPARING })
      expect(res.status).toBe(409)
      expect(res.body.details).toEqual({ status: PREPARING })
    })

    it('拒單與商家取消缺原因、空白、101 字 → 400；100 字（含全形）可', async () => {
      const id = await place()
      const bad: unknown[] = [undefined, '', '   ', 5, 'x'.repeat(101), '字'.repeat(101)]
      for (const reason of bad) {
        const res = await act(id, 'reject', { expectedStatus: PENDING, reason })
        expect(res.status, String(reason)).toBe(400)
        expect(res.body.code).toBe('VALIDATION_ERROR')
      }
      expect((await row(id)).status).toBe(PENDING)
      await toReady(id)
      for (const reason of bad) {
        expect((await act(id, 'cancel', { expectedStatus: READY, reason })).status).toBe(400)
      }
      const res = await act(id, 'cancel', { expectedStatus: READY, reason: '  ' + '字'.repeat(100) + '  ' })
      expect(res.status).toBe(200)
      expect(res.body.cancelReason).toBe('字'.repeat(100))
    })

    it('expectedStatus 缺少或不合法、complete 缺取餐碼 → 400；未知 action 與壞 id → 404', async () => {
      const id = await place()
      for (const body of [{}, { expectedStatus: 'DONE' }, { expectedStatus: 3 }]) {
        expect((await act(id, 'accept', body)).status).toBe(400)
      }
      expect((await cancelAsStudent(id, {})).status).toBe(400)
      expect((await act(id, 'complete', { expectedStatus: READY })).status).toBe(400)
      expect((await act(id, 'complete', { expectedStatus: READY, pickupCode: 4827 })).status).toBe(400)
      expect((await act(id, 'explode', { expectedStatus: PENDING })).status).toBe(404)
      expect((await act('abc', 'accept', { expectedStatus: PENDING })).status).toBe(404)
      expect((await act('0', 'accept', { expectedStatus: PENDING })).status).toBe(404)
      expect((await cancelAsStudent('abc', { expectedStatus: PENDING })).status).toBe(404)
    })

    it('cancelled_by 與 cancel_reason：學生取消 STUDENT、拒單與商家取消 MERCHANT', async () => {
      const a = await place()
      const b = await place()
      const c = await place()
      expect((await cancelAsStudent(a, { expectedStatus: PENDING })).status).toBe(200)
      expect((await act(b, 'reject', { expectedStatus: PENDING, reason: '今天賣完' })).status).toBe(200)
      await toPreparing(c)
      expect((await act(c, 'cancel', { expectedStatus: PREPARING, reason: '機器壞了' })).status).toBe(200)
      expect(await row(a)).toMatchObject({ status: 'CANCELLED', cancelled_by: 'STUDENT', cancel_reason: null })
      expect(await row(b)).toMatchObject({ cancelled_by: 'MERCHANT', cancel_reason: '今天賣完' })
      expect(await row(c)).toMatchObject({ cancelled_by: 'MERCHANT', cancel_reason: '機器壞了' })
      expect((await row(a)).cancelled_at).not.toBeNull()
    })
  })

  it('學生取消的回應是學生版訂單（含取餐碼），與重新查詢的內容相同', async () => {
    const id = await place()
    const res = await cancelAsStudent(id, { expectedStatus: PENDING })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ id, status: 'CANCELLED', pickupCode: '4827' })
    const mine = await json(request(server).get(`/orders/${id}`), student)
    expect(res.body).toEqual(mine.body)
  })

  describe('FR-018 可用量處理', () => {
    let otherProduct: number
    let otherStock: () => Promise<number>
    let siblingStock: () => Promise<number>
    beforeEach(async () => {
      const m2 = await insertMerchant(db, '別家')
      otherProduct = Number(
        (await db.query('INSERT INTO products (merchant_id, name, unit_price, available) VALUES ($1,$2,$3,$4) RETURNING id', [m2, '別家餐', 50, 7])).rows[0].id,
      )
      otherStock = async () => (await db.query('SELECT available FROM products WHERE id = $1', [otherProduct])).rows[0].available
      siblingStock = async () => stock(tea)
    })

    it('學生取消與商家拒單：只加回訂單的合併數量（雞腿飯 2+3、紅茶 1），其他商品不變', async () => {
      for (const cancel of [
        (id: number) => cancelAsStudent(id, { expectedStatus: PENDING }),
        (id: number) => act(id, 'reject', { expectedStatus: PENDING, reason: '不接' }),
      ]) {
        const only = await place([line(chicken, 2), line(chicken, 3)])
        expect(await stock(chicken)).toBe(5)
        expect(await stock(tea)).toBe(10)
        expect((await cancel(only)).status).toBe(200)
        expect(await stock(chicken)).toBe(10)
        expect(await siblingStock()).toBe(10)
        expect(await otherStock()).toBe(7)
      }
    })

    it('商品已下架或可用量被設為 9999，仍加回（9999 + q）', async () => {
      const id = await place([line(chicken, 2), line(chicken, 3)])
      await db.query('UPDATE products SET listed = false, available = 9999 WHERE id = $1', [products[chicken].id])
      expect((await cancelAsStudent(id, { expectedStatus: PENDING })).status).toBe(200)
      expect(await stock(chicken)).toBe(10004)
    })

    it('重複取消：第二次 409，只加回一次', async () => {
      const id = await place([line(chicken, 2)])
      expect((await cancelAsStudent(id, { expectedStatus: PENDING })).status).toBe(200)
      const again = await cancelAsStudent(id, { expectedStatus: PENDING })
      expect(again.status).toBe(409)
      expect(again.body.details).toEqual({ status: 'CANCELLED' })
      expect(await stock(chicken)).toBe(10)
    })

    it('兩個並行取消：一個 200、一個 409，只加回一次', async () => {
      const id = await place([line(chicken, 2)])
      const [r1, r2] = await raceOnOrder(
        id,
        () => cancelAsStudent(id, { expectedStatus: PENDING }),
        () => cancelAsStudent(id, { expectedStatus: PENDING }),
      )
      expect([r1.status, r2.status].sort()).toEqual([200, 409])
      expect(await stock(chicken)).toBe(10)
    })

    it('商家從製作中、可取餐取消不加回；完成、未取也不加回', async () => {
      const a = await place([line(chicken, 1)])
      await toPreparing(a)
      expect((await act(a, 'cancel', { expectedStatus: PREPARING, reason: 'x' })).status).toBe(200)
      const b = await place([line(chicken, 1)])
      await toReady(b)
      expect((await act(b, 'cancel', { expectedStatus: READY, reason: 'x' })).status).toBe(200)
      const c = await place([line(chicken, 1)])
      await toReady(c)
      expect((await act(c, 'complete', { expectedStatus: READY, pickupCode: '4827' })).status).toBe(200)
      const d = await place([line(chicken, 1)])
      await toReady(d)
      expect((await act(d, 'uncollected', { expectedStatus: READY })).status).toBe(200)
      expect(await stock(chicken)).toBe(6)
    })
  })

  describe('FR-019 取餐碼', () => {
    it('錯誤取餐碼 → 422，狀態不變，訊息不含任一取餐碼；正確 → 已完成', async () => {
      const id = await place()
      await toReady(id)
      const res = await act(id, 'complete', { expectedStatus: READY, pickupCode: '0000' })
      expect(res.status).toBe(422)
      expect(res.body).toEqual({ code: 'PICKUP_CODE_MISMATCH', message: '取餐碼不正確' })
      expect(JSON.stringify(res.body)).not.toMatch(/4827|0000/)
      expect((await row(id)).status).toBe(READY)
      expect((await row(id)).completed_at).toBeNull()
      const ok = await act(id, 'complete', { expectedStatus: READY, pickupCode: '4827' })
      expect(ok.status).toBe(200)
      expect(ok.body.status).toBe('COMPLETED')
    })

    it('商家清單與每個操作回應都沒有取餐碼與學生欄位；學生看得到取餐碼', async () => {
      const id = await place()
      const bodies: unknown[] = [(await list()).body]
      bodies.push((await act(id, 'accept', { expectedStatus: PENDING })).body)
      bodies.push((await act(id, 'ready', { expectedStatus: PREPARING })).body)
      bodies.push((await list()).body)
      bodies.push((await act(id, 'complete', { expectedStatus: READY, pickupCode: '4827' })).body)
      const other = await place()
      bodies.push((await act(other, 'reject', { expectedStatus: PENDING, reason: '不接' })).body)
      const third = await place()
      await toReady(third)
      bodies.push((await act(third, 'uncollected', { expectedStatus: READY })).body)
      bodies.push((await list('?status=COMPLETED,CANCELLED,UNCOLLECTED')).body)
      expect((bodies[0] as unknown[]).length).toBe(1)
      for (const b of bodies) expectNoStudentData(b)
      const mine = await json(request(server).get(`/orders/${id}`), student)
      expect(mine.body.pickupCode).toBe('4827')
    })
  })

  describe('FR-020 未取', () => {
    it('只有可取餐可標記未取，備妥時間與未取時間都保留', async () => {
      const id = await place()
      expect((await act(id, 'uncollected', { expectedStatus: PENDING })).status).toBe(409)
      await toPreparing(id)
      expect((await act(id, 'uncollected', { expectedStatus: PREPARING })).status).toBe(409)
      expect((await act(id, 'ready', { expectedStatus: PREPARING })).status).toBe(200)
      const res = await act(id, 'uncollected', { expectedStatus: READY })
      expect(res.status).toBe(200)
      expect(res.body.status).toBe('UNCOLLECTED')
      expect(res.body.readyAt).not.toBeNull()
      expect(res.body.uncollectedAt).not.toBeNull()
      const r = await row(id)
      expect(r.ready_at).not.toBeNull()
      expect(r.uncollected_at).not.toBeNull()
    })
  })

  describe('FR-021 查詢與歸屬', () => {
    it('商家清單：只含所屬訂單、新到舊、預設三個狀態、可多選篩選、不認得的狀態 400', async () => {
      const m2 = await insertMerchant(db, '別家')
      await db.query('UPDATE merchants SET accepting = true WHERE id = $1', [m2])
      const pid = Number(
        (await db.query('INSERT INTO products (merchant_id, name, unit_price, available) VALUES ($1,$2,$3,$4) RETURNING id', [m2, '別家餐', 50, 7])).rows[0].id,
      )
      const foreign = (
        await json(request(server).post('/orders').set('Idempotency-Key', randomUUID()), student, {
          merchantId: m2,
          lines: [{ productId: pid, quantity: 1, note: '', expectedName: '別家餐', expectedUnitPrice: 50 }],
        })
      ).body.id

      const a = await place() // 待確認
      const b = await place() // 製作中
      await toPreparing(b)
      const c = await place() // 可取餐
      await toReady(c)
      const d = await place() // 已取消
      await cancelAsStudent(d, { expectedStatus: PENDING })
      const e = await place() // 已完成
      await toReady(e)
      await act(e, 'complete', { expectedStatus: READY, pickupCode: '4827' })

      const ids = (res: request.Response) => res.body.map((o: any) => o.id)
      const def = await list()
      expect(def.status).toBe(200)
      expect(ids(def)).toEqual([c, b, a])
      expect(ids(def)).not.toContain(foreign)
      expect(ids(await list('?status=CANCELLED'))).toEqual([d])
      expect(ids(await list('?status=CANCELLED&status=COMPLETED'))).toEqual([e, d])
      expect(ids(await list('?status=CANCELLED,COMPLETED,PREPARING'))).toEqual([e, d, b])
      expect(ids(await list('?status=UNCOLLECTED'))).toEqual([])
      expect((await list('?status=BOGUS')).status).toBe(400)
      expect((await list('?status=CANCELLED,BOGUS')).status).toBe(400)
      expect((await list('?status=')).status).toBe(400)
    })

    it('跨商家、跨學生一律 404，訂單不變', async () => {
      const id = await place()
      const merchant2 = await createSessionCookie(db, sessions, {
        email: 'm2@example.com',
        role: 'MERCHANT',
        merchantId: await insertMerchant(db, '別家'),
      })
      const student2 = await createSessionCookie(db, sessions, { email: 's2@example.com', role: 'STUDENT' })
      const byMerchant2 = await act(id, 'accept', { expectedStatus: PENDING }, merchant2)
      expect(byMerchant2.status).toBe(404)
      expect(byMerchant2.body.message).toBe('找不到訂單')
      const byStudent2 = await cancelAsStudent(id, { expectedStatus: PENDING }, student2)
      expect(byStudent2.status).toBe(404)
      expect(byStudent2.body.message).toBe('找不到訂單')
      expect((await act(999999, 'accept', { expectedStatus: PENDING })).status).toBe(404)
      expect((await row(id)).status).toBe(PENDING)
      expect(await stock(chicken)).toBe(8)
      expect((await list('', merchant2)).body).toEqual([])
    })

    it('角色：學生呼叫商家端點、管理員呼叫兩邊、未登入都被擋', async () => {
      const id = await place()
      const admin = await createSessionCookie(db, sessions, { email: 'a@example.com', role: 'ADMIN' })
      expect((await list('', student)).status).toBe(403)
      expect((await act(id, 'accept', { expectedStatus: PENDING }, student)).status).toBe(403)
      expect((await list('', admin)).status).toBe(403)
      expect((await act(id, 'accept', { expectedStatus: PENDING }, admin)).status).toBe(403)
      expect((await cancelAsStudent(id, { expectedStatus: PENDING }, admin)).status).toBe(403)
      expect((await cancelAsStudent(id, { expectedStatus: PENDING }, merchant)).status).toBe(403)
      expect((await list('', null)).status).toBe(401)
      expect((await cancelAsStudent(id, { expectedStatus: PENDING }, null)).status).toBe(401)
    })
  })
})
