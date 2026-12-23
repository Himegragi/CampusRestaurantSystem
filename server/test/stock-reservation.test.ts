import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { MerchantRepository } from '../src/menu/merchant.repository'
import { ProductRepository } from '../src/menu/product.repository'
import type { ReserveLine, ReserveRequest, ReserveResult } from '../src/menu/menu-for-orders'
import { mergeLines, StockReservation } from '../src/menu/stock-reservation'
import { Db } from '../src/shared/db'
import { insertMerchant, resetIdentityTables } from './helpers'

describe('mergeLines', () => {
  it('同商品加總、不同商品保留，並依編號排序', () => {
    expect(
      mergeLines([
        { productId: 5, quantity: 1 },
        { productId: 2, quantity: 3 },
        { productId: 5, quantity: 4 },
      ]),
    ).toEqual([
      { productId: 2, quantity: 3 },
      { productId: 5, quantity: 5 },
    ])
  })
})

describe('StockReservation（真實資料庫）', () => {
  let db: Db
  let reservation: StockReservation
  let m1: number
  let m2: number

  beforeAll(() => {
    db = new Db()
    reservation = new StockReservation(new MerchantRepository(db), new ProductRepository(db))
  })
  afterAll(async () => {
    await db.onModuleDestroy()
  })
  beforeEach(async () => {
    await resetIdentityTables(db)
    m1 = await insertMerchant(db, '商家一')
    m2 = await insertMerchant(db, '商家二')
    await db.query('UPDATE merchants SET accepting = true')
  })

  const addProduct = async (
    merchantId: number,
    o: { name?: string; price?: number; available?: number; listed?: boolean } = {},
  ) => {
    const { rows } = await db.query(
      'INSERT INTO products (merchant_id, name, unit_price, available, listed) VALUES ($1,$2,$3,$4,$5) RETURNING id',
      [merchantId, o.name ?? '雞腿飯', o.price ?? 60, o.available ?? 10, o.listed ?? true],
    )
    return Number(rows[0].id)
  }
  const stock = async (id: number) =>
    (await db.query('SELECT available FROM products WHERE id = $1', [id])).rows[0].available as number
  const line = (productId: number, quantity = 1, o: Partial<ReserveLine> = {}): ReserveLine => ({
    productId,
    quantity,
    expectedName: '雞腿飯',
    expectedUnitPrice: 60,
    ...o,
  })
  // 模擬 Orders：成功才提交
  const reserve = (req: ReserveRequest) =>
    db.transaction(async (tx) => {
      const r = await reservation.reserveForOrder(tx, req)
      return { commit: r.ok, value: r }
    })

  describe('輸入檢查', () => {
    it('空明細或非正整數數量拋出 Error', async () => {
      const p = await addProduct(m1)
      await expect(reserve({ merchantId: m1, lines: [] })).rejects.toThrow(Error)
      for (const q of [0, -1, 1.5, NaN]) {
        await expect(reserve({ merchantId: m1, lines: [line(p, q)] })).rejects.toThrow(Error)
      }
      expect(await stock(p)).toBe(10)
    })
  })

  describe('FR-005 接單開關', () => {
    it('暫停接單與不存在的商家都回 MERCHANT_NOT_ACCEPTING，庫存不變', async () => {
      const p = await addProduct(m1)
      await db.query('UPDATE merchants SET accepting = false WHERE id = $1', [m1])
      expect(await reserve({ merchantId: m1, lines: [line(p)] })).toEqual({
        ok: false,
        code: 'MERCHANT_NOT_ACCEPTING',
        products: [],
      })
      expect(await reserve({ merchantId: 99999, lines: [line(p)] })).toMatchObject({
        code: 'MERCHANT_NOT_ACCEPTING',
      })
      expect(await stock(p)).toBe(10)
    })

    // 輪詢 pg_stat_activity，直到有符合的查詢正在等鎖
    const waitForLockWait = async (pattern: string) => {
      for (let i = 0; i < 500; i++) {
        const { rows } = await db.query(
          `SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE $1 AND pid <> pg_backend_pid()`,
          [pattern],
        )
        if (rows.length > 0) return
        await new Promise((r) => setTimeout(r, 10))
      }
      throw new Error('等不到鎖等待')
    }
    const deferred = () => {
      let resolve!: () => void
      const promise = new Promise<void>((r) => (resolve = r))
      return { promise, resolve }
    }

    it('送單先鎖商家：暫停更新等到送單提交後才完成，之後的送單被拒', async () => {
      const p = await addProduct(m1)
      const reached = deferred()
      const gate = deferred()
      const first = db.transaction(async (tx) => {
        const r = await reservation.reserveForOrder(tx, { merchantId: m1, lines: [line(p)] })
        reached.resolve()
        await gate.promise // 暫停在交易中，仍持有商家共享鎖
        return { commit: r.ok, value: r }
      })
      await reached.promise
      let updated = false
      const pause = db
        .query('UPDATE merchants SET accepting = false WHERE id = $1', [m1])
        .then(() => (updated = true))
      await waitForLockWait('UPDATE merchants%')
      expect(updated).toBe(false)
      gate.resolve()
      expect((await first).ok).toBe(true)
      await pause
      expect(updated).toBe(true)
      expect(await reserve({ merchantId: m1, lines: [line(p)] })).toMatchObject({
        code: 'MERCHANT_NOT_ACCEPTING',
      })
      expect(await stock(p)).toBe(9)
    })

    it('暫停先更新且未提交：送單等待，暫停提交後被拒，庫存不變', async () => {
      const p = await addProduct(m1)
      const reached = deferred()
      const gate = deferred()
      const pause = db.transaction(async (tx) => {
        await tx.query('UPDATE merchants SET accepting = false WHERE id = $1', [m1])
        reached.resolve()
        await gate.promise
        return { commit: true, value: null }
      })
      await reached.promise
      const pending = reserve({ merchantId: m1, lines: [line(p)] })
      await waitForLockWait('SELECT%FROM merchants%FOR SHARE%')
      gate.resolve()
      await pause
      expect(await pending).toMatchObject({ ok: false, code: 'MERCHANT_NOT_ACCEPTING' })
      expect(await stock(p)).toBe(10)
    })
  })

  describe('FR-007 商品不可用', () => {
    it('下架、其他商家、不存在的商品都是 PRODUCT_UNAVAILABLE', async () => {
      const unlisted = await addProduct(m1, { listed: false })
      const other = await addProduct(m2)
      const ok = await addProduct(m1)
      const r = await reserve({
        merchantId: m1,
        lines: [line(ok), line(unlisted), line(other), line(987654)],
      })
      expect(r).toEqual({
        ok: false,
        code: 'PRODUCT_UNAVAILABLE',
        products: [unlisted, other, 987654].sort((a, b) => a - b).map((productId) => ({ productId })),
      })
      expect(await stock(ok)).toBe(10)
      expect(await stock(other)).toBe(10)
    })

    it('不可用與價格變動並存時只回 PRODUCT_UNAVAILABLE', async () => {
      const gone = await addProduct(m1, { listed: false })
      const changed = await addProduct(m1, { price: 70 })
      const r = await reserve({ merchantId: m1, lines: [line(changed), line(gone)] })
      expect(r).toEqual({ ok: false, code: 'PRODUCT_UNAVAILABLE', products: [{ productId: gone }] })
    })
  })

  describe('FR-013 價格再確認', () => {
    it('同商品兩筆預期單價 50、60，現價 60：整單 PRICE_CHANGED，庫存不變', async () => {
      const p = await addProduct(m1, { price: 60 })
      const r = await reserve({ merchantId: m1, lines: [line(p, 1, { expectedUnitPrice: 50 }), line(p, 1)] })
      expect(r).toEqual({
        ok: false,
        code: 'PRICE_CHANGED',
        products: [{ productId: p, name: '雞腿飯', unitPrice: 60 }],
      })
      expect(await stock(p)).toBe(10)
    })

    it('兩筆都預期 60：成功，按總數扣減，快照為 60', async () => {
      const p = await addProduct(m1, { price: 60 })
      const r = await reserve({ merchantId: m1, lines: [line(p, 2), line(p, 3)] })
      expect(r.ok).toBe(true)
      if (!r.ok) return
      expect(r.merchantName).toBe('商家一')
      expect(r.snapshotsByProductId.get(p)).toEqual({ name: '雞腿飯', unitPrice: 60 })
      expect(await stock(p)).toBe(5)
    })

    it('名稱變更回 PRICE_CHANGED 並附新名稱', async () => {
      const p = await addProduct(m1, { name: '新名稱' })
      const r = await reserve({ merchantId: m1, lines: [line(p)] })
      expect(r).toEqual({
        ok: false,
        code: 'PRICE_CHANGED',
        products: [{ productId: p, name: '新名稱', unitPrice: 60 }],
      })
    })

    it('兩項商品同時變動：兩項都回傳並依編號排序，庫存不變', async () => {
      const a = await addProduct(m1, { price: 70 })
      const b = await addProduct(m1, { name: '新名稱' })
      const r = await reserve({ merchantId: m1, lines: [line(b), line(a)] })
      expect(r).toEqual({
        ok: false,
        code: 'PRICE_CHANGED',
        products: [
          { productId: a, name: '雞腿飯', unitPrice: 70 },
          { productId: b, name: '新名稱', unitPrice: 60 },
        ],
      })
      expect(await stock(a)).toBe(10)
      expect(await stock(b)).toBe(10)
    })
  })

  describe('FR-009 可用量', () => {
    it('同商品兩筆各 2、可用 3：INSUFFICIENT_STOCK available 3，庫存不變', async () => {
      const p = await addProduct(m1, { available: 3 })
      const r = await reserve({ merchantId: m1, lines: [line(p, 2), line(p, 2)] })
      expect(r).toEqual({ ok: false, code: 'INSUFFICIENT_STOCK', products: [{ productId: p, available: 3 }] })
      expect(await stock(p)).toBe(3)
    })

    it('只扣該商品的總量，其他商品（含其他商家、可用量 0）不變', async () => {
      const p = await addProduct(m1, { available: 10 })
      const sibling = await addProduct(m1, { available: 7 })
      const zero = await addProduct(m2, { available: 0 })
      const foreign = await addProduct(m2, { available: 4 })
      const r = await reserve({ merchantId: m1, lines: [line(p, 1), line(p, 2), line(p, 3)] })
      expect(r.ok).toBe(true)
      expect(await stock(p)).toBe(4)
      expect(await stock(sibling)).toBe(7)
      expect(await stock(zero)).toBe(0)
      expect(await stock(foreign)).toBe(4)
    })

    it('10 筆並行搶最後 1 份：恰好 1 筆成功，最終 0', async () => {
      const p = await addProduct(m1, { available: 1 })
      const results = await Promise.all(
        Array.from({ length: 10 }, () => reserve({ merchantId: m1, lines: [line(p)] })),
      )
      expect(results.filter((r) => r.ok)).toHaveLength(1)
      expect(results.filter((r) => !r.ok).every((r) => (r as any).code === 'INSUFFICIENT_STOCK')).toBe(true)
      expect(await stock(p)).toBe(0)
    })

    it('相反明細順序 (A,B) 與 (B,A) 並行不會死結，總量一致', async () => {
      const a = await addProduct(m1, { available: 100 })
      const b = await addProduct(m1, { available: 100 })
      const jobs: Promise<ReserveResult>[] = []
      for (let i = 0; i < 20; i++) {
        jobs.push(reserve({ merchantId: m1, lines: [line(a), line(b)] }))
        jobs.push(reserve({ merchantId: m1, lines: [line(b), line(a)] }))
      }
      const results = await Promise.all(jobs)
      expect(results.every((r) => r.ok)).toBe(true)
      expect(await stock(a)).toBe(60)
      expect(await stock(b)).toBe(60)
    })
  })

  describe('releaseForOrder', () => {
    const release = (lines: { productId: number; quantity: number }[]) =>
      db.transaction(async (tx) => {
        await reservation.releaseForOrder(tx, lines)
        return { commit: true, value: null }
      })

    it('加回合併後的數量，下架商品也加回', async () => {
      const a = await addProduct(m1, { available: 1 })
      const b = await addProduct(m1, { available: 0, listed: false })
      await release([
        { productId: a, quantity: 2 },
        { productId: b, quantity: 1 },
        { productId: a, quantity: 3 },
      ])
      expect(await stock(a)).toBe(6)
      expect(await stock(b)).toBe(1)
    })

    it('加回後可超過 9999', async () => {
      const p = await addProduct(m1, { available: 9999 })
      await release([{ productId: p, quantity: 5 }])
      expect(await stock(p)).toBe(10004)
    })
  })

  describe('回滾', () => {
    it('保留成功後呼叫端回滾，庫存不變', async () => {
      const p = await addProduct(m1, { available: 5 })
      const r = await db.transaction(async (tx) => {
        const res = await reservation.reserveForOrder(tx, { merchantId: m1, lines: [line(p, 2)] })
        return { commit: false, value: res }
      })
      expect(r.ok).toBe(true)
      expect(await stock(p)).toBe(5)
    })
  })
})
