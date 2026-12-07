import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { AccountService } from '../src/identity/account.service'
import { SessionStore } from '../src/identity/session.store'
import { Db } from '../src/shared/db'
import { AppError } from '../src/shared/errors'
import { insertMerchant, makeDb, resetIdentityTables, T0 } from './helpers'

describe('SessionStore / AccountService', () => {
  let db: Db
  let sessions: SessionStore
  let accounts: AccountService
  const at = (ms: number) => new Date(T0.getTime() + ms)

  beforeEach(async () => {
    if (!db) {
      db = makeDb().db
      sessions = new SessionStore(db)
      accounts = new AccountService(db)
    }
    await resetIdentityTables(db)
  })
  afterAll(() => db.onModuleDestroy())

  const createSession = (accountId: number, now = T0) =>
    db.transaction(async (tx) => ({ commit: true, value: await sessions.create(tx, accountId, now) }))
  const rejection = async (p: Promise<unknown>) => {
    try {
      await p
    } catch (e) {
      return e as AppError
    }
    throw new Error('預期失敗但成功了')
  }

  describe('AccountService', () => {
    it('建立商家與管理員帳號，大寫信箱存成小寫', async () => {
      const mid = await insertMerchant(db)
      const mAccount = await accounts.createAccount({ email: ' Shop@Example.COM ', role: 'MERCHANT', merchantId: mid })
      const aAccount = await accounts.createAccount({ email: 'admin@example.com', role: 'ADMIN' })
      expect(await accounts.getProfile(mAccount)).toEqual({
        accountId: mAccount,
        email: 'shop@example.com',
        role: 'MERCHANT',
        merchantId: mid,
      })
      expect(await accounts.getProfile(aAccount)).toMatchObject({ role: 'ADMIN', merchantId: null })
      expect(await accounts.getProfile(999)).toBeNull()
    })

    it('重複信箱 409 EMAIL_TAKEN（含大小寫差異）', async () => {
      await accounts.createAccount({ email: 'admin@example.com', role: 'ADMIN' })
      const err = await rejection(accounts.createAccount({ email: 'ADMIN@example.com', role: 'ADMIN' }))
      expect(err).toMatchObject({ status: 409, code: 'EMAIL_TAKEN' })
    })

    it('同一商家第二個帳號 409 MERCHANT_HAS_ACCOUNT', async () => {
      const mid = await insertMerchant(db)
      await accounts.createAccount({ email: 'a@example.com', role: 'MERCHANT', merchantId: mid })
      const err = await rejection(accounts.createAccount({ email: 'b@example.com', role: 'MERCHANT', merchantId: mid }))
      expect(err).toMatchObject({ status: 409, code: 'MERCHANT_HAS_ACCOUNT' })
    })

    it('商家不存在 404 NOT_FOUND', async () => {
      const err = await rejection(accounts.createAccount({ email: 'a@example.com', role: 'MERCHANT', merchantId: 12345 }))
      expect(err).toMatchObject({ status: 404, code: 'NOT_FOUND' })
    })

    it('輸入組合不合法回 400，資料庫 CHECK 也擋得住', async () => {
      const mid = await insertMerchant(db)
      for (const bad of [
        { email: 'a@example.com', role: 'ADMIN' as const, merchantId: mid },
        { email: 'a@example.com', role: 'MERCHANT' as const },
        { email: 'not-an-email', role: 'ADMIN' as const },
        { email: 'a@example.com', role: 'STUDENT' as any },
      ]) {
        expect(await rejection(accounts.createAccount(bad))).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' })
      }
      await expect(
        db.query(`INSERT INTO accounts (email, role, merchant_id) VALUES ('x@example.com', 'ADMIN', $1)`, [mid]),
      ).rejects.toMatchObject({ code: '23514' })
    })

    it('listAccounts 只列商家與管理員，依 id 排序', async () => {
      const mid = await insertMerchant(db)
      await db.transaction(async (tx) => ({ commit: true, value: await accounts.findOrCreateStudent(tx, 's@example.com') }))
      const a = await accounts.createAccount({ email: 'admin@example.com', role: 'ADMIN' })
      const m = await accounts.createAccount({ email: 'shop@example.com', role: 'MERCHANT', merchantId: mid })
      expect(await accounts.listAccounts()).toEqual([
        { accountId: a, email: 'admin@example.com', role: 'ADMIN', merchantId: null },
        { accountId: m, email: 'shop@example.com', role: 'MERCHANT', merchantId: mid },
      ])
    })

    it('findOrCreateStudent 冪等，且回傳既有的商家帳號', async () => {
      const mid = await insertMerchant(db)
      const find = (email: string) =>
        db.transaction(async (tx) => ({ commit: true, value: await accounts.findOrCreateStudent(tx, email) }))
      const s1 = await find('s@example.com')
      const s2 = await find('s@example.com')
      expect(s1).toEqual(s2)
      expect(s1).toMatchObject({ role: 'STUDENT', merchantId: null })
      const m = await accounts.createAccount({ email: 'Shop@Example.com', role: 'MERCHANT', merchantId: mid })
      expect(await find('shop@example.com')).toEqual({ id: m, email: 'shop@example.com', role: 'MERCHANT', merchantId: mid })
    })
  })

  describe('SessionStore', () => {
    it('三種角色各自解析出 Actor，商家帶 merchantId', async () => {
      const mid = await insertMerchant(db)
      const student = await db.transaction(async (tx) => ({ commit: true, value: await accounts.findOrCreateStudent(tx, 's@example.com') }))
      const admin = await accounts.createAccount({ email: 'admin@example.com', role: 'ADMIN' })
      const merchant = await accounts.createAccount({ email: 'shop@example.com', role: 'MERCHANT', merchantId: mid })

      const s = await createSession(student.id)
      expect(s.id).toMatch(/^[0-9a-f]{64}$/)
      expect(s.expiresAt).toEqual(at(24 * 3_600_000))
      expect(await sessions.resolve(s.id, at(1000))).toEqual({ accountId: student.id, role: 'STUDENT' })
      expect(await sessions.resolve((await createSession(admin)).id, T0)).toEqual({ accountId: admin, role: 'ADMIN' })
      expect(await sessions.resolve((await createSession(merchant)).id, T0)).toEqual({
        accountId: merchant,
        role: 'MERCHANT',
        merchantId: mid,
      })
    })

    it('到期後解析為 null，恰好到期時刻也是 null', async () => {
      const admin = await accounts.createAccount({ email: 'admin@example.com', role: 'ADMIN' })
      const s = await createSession(admin)
      const ttl = 24 * 3_600_000
      expect(await sessions.resolve(s.id, at(ttl - 1))).not.toBeNull()
      expect(await sessions.resolve(s.id, at(ttl))).toBeNull()
      expect(await sessions.resolve(s.id, at(ttl + 1))).toBeNull()
    })

    it('revoke 後無法解析；對不存在的 id 不報錯', async () => {
      const admin = await accounts.createAccount({ email: 'admin@example.com', role: 'ADMIN' })
      const s = await createSession(admin)
      await sessions.revoke(s.id)
      expect(await sessions.resolve(s.id, T0)).toBeNull()
      await expect(sessions.revoke('nope')).resolves.toBeUndefined()
    })

    it('亂碼、錯誤長度、非字串的 id 回傳 null 而不拋錯', async () => {
      for (const bad of ['', 'zz', 'g'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), "'; DROP TABLE sessions;--", '\0', undefined as any, null as any]) {
        expect(await sessions.resolve(bad, T0)).toBeNull()
      }
      expect(await sessions.resolve('a'.repeat(64), T0)).toBeNull()
    })

    it('刪除帳號時 Session 一併刪除', async () => {
      const admin = await accounts.createAccount({ email: 'admin@example.com', role: 'ADMIN' })
      const s = await createSession(admin)
      await db.query('DELETE FROM accounts WHERE id = $1', [admin])
      expect(await sessions.resolve(s.id, T0)).toBeNull()
    })
  })
})
