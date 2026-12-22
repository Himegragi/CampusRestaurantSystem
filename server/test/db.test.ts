import { Client } from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Db } from '../src/shared/db'

describe('Db', () => {
  let db: Db
  beforeAll(async () => {
    db = new Db()
    await db.query('DROP TABLE IF EXISTS db_test_items')
    await db.query('CREATE TABLE db_test_items (id int PRIMARY KEY, qty int NOT NULL DEFAULT 0)')
  })
  afterAll(async () => {
    await db.query('DROP TABLE IF EXISTS db_test_items')
    await db.onModuleDestroy()
  })

  const count = async (id: number) =>
    (await db.query('SELECT count(*)::int AS n FROM db_test_items WHERE id = $1', [id])).rows[0].n

  it('閒置連線被終止後，連線池仍可查詢', async () => {
    const db = new Db()
    const killer = new Client({ connectionString: process.env.DATABASE_URL })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const { rows: [{ pid }] } = await db.query('SELECT pg_backend_pid() AS pid')
      await killer.connect()
      const { rows: [{ terminated }] } = await killer.query('SELECT pg_terminate_backend($1) AS terminated', [pid])
      expect(terminated).toBe(true)
      await vi.waitFor(() => expect(log.mock.calls).toEqual([[expect.any(String)]]))
      expect((await db.query('SELECT 1 AS value')).rows[0].value).toBe(1)
    } finally {
      log.mockRestore()
      await killer.end()
      await db.onModuleDestroy()
    }
  })

  it('缺少 DATABASE_URL 時建構失敗', () => {
    const saved = process.env.DATABASE_URL
    delete process.env.DATABASE_URL
    try {
      expect(() => new Db()).toThrow('DATABASE_URL')
    } finally {
      process.env.DATABASE_URL = saved
    }
  })

  it('commit: true 會寫入並回傳 value', async () => {
    const v = await db.transaction(async (tx) => {
      await tx.query('INSERT INTO db_test_items (id) VALUES (1)')
      return { commit: true, value: 'ok' }
    })
    expect(v).toBe('ok')
    expect(await count(1)).toBe(1)
  })

  it('commit: false 會回滾並仍回傳 value', async () => {
    const v = await db.transaction(async (tx) => {
      await tx.query('INSERT INTO db_test_items (id) VALUES (2)')
      return { commit: false, value: { reason: 'biz' } }
    })
    expect(v).toEqual({ reason: 'biz' })
    expect(await count(2)).toBe(0)
  })

  it('fn 拋出例外時回滾、原錯誤往外拋，且連線不外洩', async () => {
    const boom = new Error('boom')
    for (let i = 0; i < 25; i++) {
      await expect(
        db.transaction(async (tx) => {
          await tx.query('INSERT INTO db_test_items (id) VALUES (3)')
          throw boom
        }),
      ).rejects.toBe(boom)
    }
    expect(await count(3)).toBe(0)
    expect((await db.query('SELECT 1 AS x')).rows[0].x).toBe(1)
    const pool = (db as any).pool
    expect(pool.idleCount).toBe(pool.totalCount)
  })

  it('交易結束後使用 Tx 會拋錯', async () => {
    let leaked!: Parameters<Parameters<Db['transaction']>[0]>[0]
    await db.transaction(async (tx) => {
      leaked = tx
      return { commit: true, value: null }
    })
    await expect(leaked.query('SELECT 1')).rejects.toThrow('Tx')
  })

  it('SQL 錯誤（唯一限制）會回滾並往外拋', async () => {
    await db.query('INSERT INTO db_test_items (id) VALUES (4)')
    await expect(
      db.transaction(async (tx) => {
        await tx.query('UPDATE db_test_items SET qty = 9 WHERE id = 4')
        await tx.query('INSERT INTO db_test_items (id) VALUES (4)')
        return { commit: true, value: null }
      }),
    ).rejects.toMatchObject({ code: '23505' })
    expect((await db.query('SELECT qty FROM db_test_items WHERE id = 4')).rows[0].qty).toBe(0)
  })

  it('FOR UPDATE 列鎖讓並行扣減只有一個成功', async () => {
    await db.query('INSERT INTO db_test_items (id, qty) VALUES (5, 1)')
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        db.transaction(async (tx) => {
          const { rows } = await tx.query('SELECT qty FROM db_test_items WHERE id = 5 FOR UPDATE')
          if (rows[0].qty <= 0) return { commit: false, value: false }
          await tx.query('UPDATE db_test_items SET qty = qty - 1 WHERE id = 5')
          return { commit: true, value: true }
        }),
      ),
    )
    expect(results.filter(Boolean)).toHaveLength(1)
    expect((await db.query('SELECT qty FROM db_test_items WHERE id = 5')).rows[0].qty).toBe(0)
  })

  it('連線時區為 Asia/Taipei', async () => {
    expect((await db.query('SHOW TimeZone')).rows[0].TimeZone).toBe('Asia/Taipei')
    const v = await db.transaction(async (tx) => ({
      commit: false,
      value: (await tx.query('SHOW TimeZone')).rows[0].TimeZone,
    }))
    expect(v).toBe('Asia/Taipei')
  })
})
