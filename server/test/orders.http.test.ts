import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../src/app.module'
import { SessionStore } from '../src/identity/session.store'
import { OrderRepository } from '../src/orders/order.repository'
import { OrderService } from '../src/orders/order.service'
import { PickupCodeGenerator } from '../src/orders/pickup-code.generator'
import { SubmissionLog } from '../src/orders/submission-log'
import { Db } from '../src/shared/db'
import { createSessionCookie, resetIdentityTables, seedOrderWorld, SeededProduct } from './helpers'

describe('Orders 送單與學生查詢（階段 4a）', () => {
  let app: INestApplication
  let server: ReturnType<INestApplication['getHttpServer']>
  let db: Db
  let sessions: SessionStore
  let repo: OrderRepository
  let merchantId: number
  let products: SeededProduct[]
  let merchantCookie: string
  let student: string
  let logs: any[]

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = mod.createNestApplication()
    await app.init()
    server = app.getHttpServer()
    db = app.get(Db)
    sessions = app.get(SessionStore)
    repo = app.get(OrderRepository)
  })
  afterAll(async () => {
    await app.close()
  })
  beforeEach(async () => {
    await resetIdentityTables(db)
    ;({ merchantId, products, merchantCookie, studentCookie: student } = await seedOrderWorld(db, sessions))
    logs = []
    vi.spyOn(app.get(SubmissionLog).logger, 'log').mockImplementation((msg: unknown) => {
      logs.push(JSON.parse(String(msg)))
    })
    vi.spyOn(app.get(PickupCodeGenerator), 'generate').mockReturnValue('4827')
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const [chicken, tea] = [0, 1]
  const line = (i: number, over: Record<string, unknown> = {}) => ({
    productId: products[i].id,
    quantity: 1,
    note: '',
    expectedName: products[i].name,
    expectedUnitPrice: products[i].unitPrice,
    ...over,
  })
  const post = (body: unknown, key: string | null = randomUUID(), cookie: string | undefined = student) => {
    const r = request(server).post('/orders').set('Content-Type', 'application/json')
    if (key !== null) r.set('Idempotency-Key', key)
    if (cookie) r.set('Cookie', cookie)
    return r.send(JSON.stringify(body))
  }
  const get = (url: string, cookie: string | undefined = student) => {
    const r = request(server).get(url)
    if (cookie) r.set('Cookie', cookie)
    return r
  }
  const stock = async (i: number) =>
    (await db.query('SELECT available FROM products WHERE id = $1', [products[i].id])).rows[0].available as number
  const orderCount = async () => Number((await db.query('SELECT count(*) FROM orders')).rows[0].count)
  const order = (lines: unknown[]) => ({ merchantId, lines })
  const setAvailable = (i: number, n: number) =>
    db.query('UPDATE products SET available = $2 WHERE id = $1', [products[i].id, n])

  describe('FR-010 快照', () => {
    it('改商品名稱、單價與商家名稱後，訂單不變', async () => {
      const res = await post(order([line(chicken, { quantity: 2 })]))
      expect(res.status).toBe(201)
      const admin = await createSessionCookie(db, sessions, { email: 'admin@example.com', role: 'ADMIN' })
      const patch = (url: string, cookie: string, body: unknown) =>
        request(server).patch(url).set('Content-Type', 'application/json').set('Cookie', cookie).send(JSON.stringify(body))
      expect((await patch(`/merchant/products/${products[chicken].id}`, merchantCookie, { name: '改名', unitPrice: 999 })).status).toBe(200)
      expect((await patch(`/admin/merchants/${merchantId}`, admin, { name: '新商家名' })).status).toBe(200)
      const after = await get(`/orders/${res.body.id}`)
      expect(after.body).toEqual(res.body)
      expect(after.body.merchantName).toBe('測試商家')
      expect(after.body.items[0]).toMatchObject({ name: '雞腿飯', unitPrice: 80 })
    })
  })

  describe('FR-012 金額', () => {
    it('小計與合計由伺服器計算，前端夾帶的金額無效', async () => {
      const res = await post({
        ...order([
          { ...line(chicken, { quantity: 2 }), subtotal: 1, unitPrice: 1 },
          { ...line(tea, { quantity: 3 }), subtotal: 1 },
        ]),
        total: 1,
      })
      expect(res.status).toBe(201)
      expect(res.body.items.map((i: any) => i.subtotal)).toEqual([160, 75])
      expect(res.body.total).toBe(235)
      expect(res.body.pickupCode).toBe('4827')
      expect(res.body.status).toBe('PENDING_ACCEPTANCE')
      expect(Object.keys(res.body).sort()).toEqual(
        ['id', 'merchantId', 'merchantName', 'status', 'total', 'items', 'cancelReason', 'createdAt', 'acceptedAt', 'readyAt', 'completedAt', 'cancelledAt', 'uncollectedAt', 'pickupCode'].sort(),
      )
    })

    it('同商品兩行不同備註：保留兩列與備註，可用量扣總和', async () => {
      const res = await post(order([line(chicken, { quantity: 2, note: '不要辣' }), line(chicken, { quantity: 3, note: '加飯' })]))
      expect(res.status).toBe(201)
      expect(res.body.items.map((i: any) => [i.quantity, i.note])).toEqual([[2, '不要辣'], [3, '加飯']])
      expect(await stock(chicken)).toBe(5)
    })
  })

  describe('FR-013/014 整單檢查與日誌', () => {
    const expectRejected = async (res: request.Response, code: string, message: string) => {
      expect(res.status).toBe(409)
      expect(res.body.code).toBe(code)
      expect(res.body.message).toBe(message)
      expect(await orderCount()).toBe(0)
      expect(logs).toHaveLength(1)
      expect(logs[0]).toMatchObject({ status: 409, code, merchantId, orderId: null })
    }

    it('MERCHANT_NOT_ACCEPTING', async () => {
      await db.query('UPDATE merchants SET accepting = false')
      const res = await post(order([line(chicken)]))
      await expectRejected(res, 'MERCHANT_NOT_ACCEPTING', '商家目前不接單')
      expect(res.body.details).toBeUndefined()
      expect(await stock(chicken)).toBe(10)
    })

    it('PRODUCT_UNAVAILABLE（扣減一起回滾）', async () => {
      await db.query('UPDATE products SET listed = false WHERE id = $1', [products[tea].id])
      const res = await post(order([line(chicken), line(tea)]))
      await expectRejected(res, 'PRODUCT_UNAVAILABLE', '商品已下架或不存在')
      expect(res.body.details).toEqual([{ productId: products[tea].id }])
      expect(await stock(chicken)).toBe(10)
    })

    it('PRICE_CHANGED', async () => {
      const res = await post(order([line(chicken, { expectedUnitPrice: 70 })]))
      await expectRejected(res, 'PRICE_CHANGED', '商品名稱或價格已變動')
      expect(res.body.details).toEqual([{ productId: products[chicken].id, name: '雞腿飯', unitPrice: 80 }])
      expect(await stock(chicken)).toBe(10)
    })

    it('INSUFFICIENT_STOCK', async () => {
      const res = await post(order([line(tea), line(chicken, { quantity: 11 })]))
      await expectRejected(res, 'INSUFFICIENT_STOCK', '可用量不足')
      expect(res.body.details).toEqual([{ productId: products[chicken].id, available: 10 }])
      expect(await stock(tea)).toBe(10)
    })

    it('資料庫錯誤：500 INTERNAL_ERROR、可用量不變、日誌有原識別', async () => {
      vi.spyOn(repo, 'insert').mockRejectedValueOnce(new Error('boom'))
      const key = randomUUID()
      const res = await post(order([line(chicken, { quantity: 3 })]), key)
      expect(res.status).toBe(500)
      expect(res.body.code).toBe('INTERNAL_ERROR')
      expect(await stock(chicken)).toBe(10)
      expect(await orderCount()).toBe(0)
      expect(logs).toHaveLength(1)
      expect(logs[0]).toMatchObject({ status: 500, code: 'INTERNAL_ERROR', submissionKey: key })
    })

    it('成功的日誌：201 附訂單編號，不含取餐碼', async () => {
      const key = randomUUID().toUpperCase()
      const res = await post(order([line(chicken)]), key)
      expect(logs).toHaveLength(1)
      expect(logs[0]).toMatchObject({ status: 201, orderId: res.body.id, code: null, merchantId, submissionKey: key.toLowerCase() })
      expect(typeof logs[0].studentId).toBe('number')
      expect(JSON.stringify(logs)).not.toContain('4827')
      expect(JSON.stringify(logs)).not.toMatch(/pickupCode|@/)
    })
  })

  describe('輸入驗證（皆記日誌）', () => {
    const cases: [string, () => request.Test][] = [
      ['缺少 Idempotency-Key', () => post(order([line(chicken)]), null)],
      ['Idempotency-Key 不是 UUID', () => post(order([line(chicken)]), 'abc')],
      ['0 筆明細', () => post(order([]))],
      ['21 筆明細', () => post(order(Array.from({ length: 21 }, () => line(chicken))))],
      ['數量 0', () => post(order([line(chicken, { quantity: 0 })]))],
      ['數量 21', () => post(order([line(chicken, { quantity: 21 })]))],
      ['數量 1.5', () => post(order([line(chicken, { quantity: 1.5 })]))],
      ['備註 101 字', () => post(order([line(chicken, { note: 'a'.repeat(101) })]))],
      ['merchantId 不是正整數', () => post({ merchantId: 'x', lines: [line(chicken)] })],
      ['缺少 expectedName', () => post(order([line(chicken, { expectedName: '' })]))],
    ]
    for (const [name, send] of cases) {
      it(name, async () => {
        const res = await send()
        expect(res.status).toBe(400)
        expect(res.body.code).toBe('VALIDATION_ERROR')
        expect(logs).toHaveLength(1)
        expect(logs[0]).toMatchObject({ status: 400, code: 'VALIDATION_ERROR', orderId: null })
        expect(await orderCount()).toBe(0)
      })
    }

    it('備註 100 個字元（含代理對）可通過，20 筆也可', async () => {
      await setAvailable(tea, 100)
      expect((await post(order([line(chicken, { note: '😀'.repeat(100) })]))).status).toBe(201)
      expect((await post(order(Array.from({ length: 20 }, () => line(tea))))).status).toBe(201)
    })

    it('缺備註視為空字串', async () => {
      const l: any = line(chicken)
      delete l.note
      expect((await post(order([l]))).body.items[0].note).toBe('')
    })
  })

  // HTTP 一律回 500，看不出原因是否被換掉，所以直接呼叫 OrderService
  describe('只有送單識別衝突才轉查原訂單，其他錯誤原樣拋出', () => {
    const KEY_CONSTRAINT = 'orders_student_submission_key'
    const errors: [string, unknown][] = [
      ['其他唯一限制衝突', Object.assign(new Error('dup'), { code: '23505', constraint: 'other_key' })],
      ['同一限制但不是唯一衝突', Object.assign(new Error('other'), { code: '23514', constraint: KEY_CONSTRAINT })],
      ['一般錯誤', new Error('boom')],
      ['拋出 null', null],
    ]
    it.each(errors)('%s', async (_name, err) => {
      const { rows } = await db.query("SELECT id FROM accounts WHERE role = 'STUDENT'")
      vi.spyOn(repo, 'insert').mockRejectedValueOnce(err)
      const submit = app
        .get(OrderService)
        .submitOrder({ role: 'STUDENT', accountId: Number(rows[0].id) }, randomUUID(), { merchantId, lines: [line(chicken)] })
      await expect(submit).rejects.toBe(err)
      expect(await stock(chicken)).toBe(10)
      expect(await orderCount()).toBe(0)
    })
  })

  describe('FR-015 冪等', () => {
    it('重送同識別回 200 與相同主體，可用量只扣一次', async () => {
      const key = randomUUID()
      const first = await post(order([line(chicken, { quantity: 2 })]), key)
      const second = await post(order([line(chicken, { quantity: 2 })]), key)
      expect([first.status, second.status]).toEqual([201, 200])
      expect(second.body).toEqual(first.body)
      expect(await stock(chicken)).toBe(8)
      expect(await orderCount()).toBe(1)
      expect(logs.map((l) => [l.status, l.orderId])).toEqual([[201, first.body.id], [200, first.body.id]])
    })

    it('不同學生可用相同識別，各有自己的訂單', async () => {
      const other = await createSessionCookie(db, sessions, { email: 's2@example.com', role: 'STUDENT' })
      const key = randomUUID()
      const a = await post(order([line(chicken)]), key)
      const b = await post(order([line(chicken)]), key, other)
      expect([a.status, b.status]).toEqual([201, 201])
      expect(a.body.id).not.toBe(b.body.id)
      expect(await stock(chicken)).toBe(8)
    })

    // 讓兩個請求都通過第一次查詢後才繼續
    const bothPassLookup = () => {
      const original = repo.findByKey.bind(repo)
      let arrived = 0
      let release!: () => void
      const gate = new Promise<void>((r) => (release = r))
      vi.spyOn(repo, 'findByKey').mockImplementation(async (s, k) => {
        const result = await original(s, k)
        if (arrived < 2) {
          arrived++
          if (arrived === 2) release()
          await gate
        }
        return result
      })
    }

    for (const [available, title] of [[1, '剩 1 份：第二個檢查失敗後查到原單'], [2, '剩 2 份：第二個違反唯一限制']] as const) {
      it(`同識別並行 POST，${title}`, async () => {
        await setAvailable(chicken, available)
        bothPassLookup()
        const key = randomUUID()
        const body = order([line(chicken)])
        const [a, b] = await Promise.all([post(body, key), post(body, key)])
        expect([a.status, b.status].sort()).toEqual([200, 201])
        expect(a.body).toEqual(b.body)
        expect(await stock(chicken)).toBe(available - 1)
        expect(await orderCount()).toBe(1)
        expect(logs.map((l) => l.status).sort()).toEqual([200, 201])
      })
    }
  })

  describe('by-submission', () => {
    it('送單前 404、送單後 200', async () => {
      const key = randomUUID()
      const before = await get(`/orders/by-submission/${key}`)
      expect(before.status).toBe(404)
      expect(before.body.code).toBe('NOT_FOUND')
      const created = await post(order([line(chicken)]), key)
      const after = await get(`/orders/by-submission/${key.toUpperCase()}`)
      expect(after.status).toBe(200)
      expect(after.body).toEqual(created.body)
    })

    it('交易未提交時 404，提交後 200', async () => {
      const key = randomUUID()
      const original = repo.insert.bind(repo)
      let inserted!: () => void
      let proceed!: () => void
      const insertedP = new Promise<void>((r) => (inserted = r))
      const proceedP = new Promise<void>((r) => (proceed = r))
      vi.spyOn(repo, 'insert').mockImplementation(async (tx, o, items) => {
        const r = await original(tx, o, items)
        inserted()
        await proceedP
        return r
      })
      const pending = post(order([line(chicken)]), key).then((r) => r)
      await insertedP
      expect((await get(`/orders/by-submission/${key}`)).status).toBe(404)
      proceed()
      expect((await pending).status).toBe(201)
      expect((await get(`/orders/by-submission/${key}`)).status).toBe(200)
    })

    it('200、404、400、401、403 都帶 Cache-Control: no-store', async () => {
      const key = randomUUID()
      await post(order([line(chicken)]), key)
      const res = [
        await get(`/orders/by-submission/${key}`),
        await get(`/orders/by-submission/${randomUUID()}`),
        await get('/orders/by-submission/not-a-uuid'),
        await get(`/orders/by-submission/${key}`, ''),
        await get(`/orders/by-submission/${key}`, merchantCookie),
      ]
      expect(res.map((r) => r.status)).toEqual([200, 404, 400, 401, 403])
      for (const r of res) expect(r.headers['cache-control']).toBe('no-store')
    })

    it('別的學生查不到', async () => {
      const other = await createSessionCookie(db, sessions, { email: 's2@example.com', role: 'STUDENT' })
      const key = randomUUID()
      await post(order([line(chicken)]), key)
      expect((await get(`/orders/by-submission/${key}`, other)).status).toBe(404)
    })
  })

  describe('FR-021 學生查詢', () => {
    it('只列自己的訂單，新到舊，每頁 20 筆', async () => {
      await setAvailable(tea, 100)
      const other = await createSessionCookie(db, sessions, { email: 's2@example.com', role: 'STUDENT' })
      const ids: number[] = []
      for (let i = 0; i < 25; i++) ids.push((await post(order([line(tea)]))).body.id)
      const foreign = await post(order([line(tea)]), randomUUID(), other)
      const p1 = await get('/orders')
      const p2 = await get('/orders?page=2')
      expect(p1.body.map((o: any) => o.id)).toEqual([...ids].reverse().slice(0, 20))
      expect(p2.body.map((o: any) => o.id)).toEqual([...ids].reverse().slice(20))
      expect(p1.body[0].pickupCode).toBe('4827')
      expect((await get('/orders?page=3')).body).toEqual([])
      expect((await get('/orders', other)).body.map((o: any) => o.id)).toEqual([foreign.body.id])
    })

    it('page 不合法回 400', async () => {
      for (const p of ['0', '-1', 'x', '1.5']) expect((await get(`/orders?page=${p}`)).status).toBe(400)
    })

    it('他人的、不存在的、格式錯誤的編號都回 404', async () => {
      const other = await createSessionCookie(db, sessions, { email: 's2@example.com', role: 'STUDENT' })
      const mine = await post(order([line(chicken)]))
      expect((await get(`/orders/${mine.body.id}`)).status).toBe(200)
      expect((await get(`/orders/${mine.body.id}`, other)).status).toBe(404)
      expect((await get('/orders/99999')).status).toBe(404)
      expect((await get('/orders/abc')).status).toBe(404)
    })

    it('商家、管理員、未登入不能用學生端點', async () => {
      const admin = await createSessionCookie(db, sessions, { email: 'admin@example.com', role: 'ADMIN' })
      for (const cookie of [merchantCookie, admin]) {
        expect((await get('/orders', cookie)).status).toBe(403)
        expect((await get('/orders/1', cookie)).status).toBe(403)
        expect((await post(order([line(chicken)]), randomUUID(), cookie)).status).toBe(403)
      }
      expect((await get('/orders', '')).status).toBe(401)
      expect((await post(order([line(chicken)]), randomUUID(), '')).status).toBe(401)
    })
  })
})
