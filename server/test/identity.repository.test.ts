import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { LoginCodeRepository } from '../src/identity/login-code.repository'
import { Db } from '../src/shared/db'
import { makeDb, resetIdentityTables, T0 } from './helpers'

describe('LoginCodeRepository', () => {
  let db: Db
  let repo: LoginCodeRepository
  const hash = (n: number) => Buffer.alloc(32, n)
  const at = (ms: number) => new Date(T0.getTime() + ms)
  const email = 'a@example.com'

  beforeEach(async () => {
    if (!db) {
      db = makeDb().db
      repo = new LoginCodeRepository(db)
    }
    await resetIdentityTables(db)
  })
  afterAll(() => db.onModuleDestroy())

  it('缺列時 lockForIssue 與 lockByEmail 回傳 null', async () => {
    await db.transaction(async (tx) => {
      expect(await repo.lockForIssue(tx, email)).toBeNull()
      expect(await repo.lockByEmail(tx, email)).toBeNull()
      return { commit: false, value: null }
    })
  })

  it('issue 缺列時寫入，到期時間為 10 分鐘後', async () => {
    const sent = await db.transaction(async (tx) => ({ commit: true, value: await repo.issue(tx, email, hash(1), T0) }))
    expect(sent).toEqual(T0)
    const row = await db.transaction(async (tx) => ({ commit: false, value: await repo.lockByEmail(tx, email) }))
    expect(row).toMatchObject({ failedAttempts: 0, usedAt: null, sentAt: T0, expiresAt: at(600_000) })
    expect(Buffer.from(row!.codeHash).equals(hash(1))).toBe(true)
  })

  it('issue 覆寫既有列：重設錯誤次數與使用時間、換新雜湊與期限', async () => {
    await db.transaction(async (tx) => {
      await repo.issue(tx, email, hash(1), T0)
      await repo.recordFailure(tx, email)
      await repo.markUsed(tx, email, at(1000))
      return { commit: true, value: null }
    })
    await db.transaction(async (tx) => {
      expect(await repo.issue(tx, email, hash(2), at(90_000))).toEqual(at(90_000))
      return { commit: true, value: null }
    })
    const row = await db.transaction(async (tx) => ({ commit: false, value: await repo.lockByEmail(tx, email) }))
    expect(row).toMatchObject({ failedAttempts: 0, usedAt: null, expiresAt: at(690_000) })
    expect(Buffer.from(row!.codeHash).equals(hash(2))).toBe(true)
  })

  it('recordFailure 累加、markUsed 寫入時間、findSentAt 讀已提交值', async () => {
    expect(await repo.findSentAt(email)).toBeNull()
    await db.transaction(async (tx) => {
      await repo.issue(tx, email, hash(1), T0)
      return { commit: true, value: null }
    })
    await db.transaction(async (tx) => {
      await repo.recordFailure(tx, email)
      await repo.recordFailure(tx, email)
      await repo.markUsed(tx, email, at(5000))
      return { commit: true, value: null }
    })
    const row = await db.transaction(async (tx) => ({ commit: false, value: await repo.lockByEmail(tx, email) }))
    expect(row).toMatchObject({ failedAttempts: 2, usedAt: at(5000) })
    expect(await repo.findSentAt(email)).toEqual(T0)
  })

  it('findSentAt 看不到尚未提交的寫入', async () => {
    let seenInside: Date | null | undefined
    await db.transaction(async (tx) => {
      await repo.issue(tx, email, hash(1), T0)
      seenInside = await repo.findSentAt(email)
      return { commit: true, value: null }
    })
    expect(seenInside).toBeNull()
    expect(await repo.findSentAt(email)).toEqual(T0)
  })

  it('lockForIssue 在缺列時序列化兩個並行交易', async () => {
    let releaseFirst!: () => void
    const gate = new Promise<void>((r) => (releaseFirst = r))
    let firstHolding!: () => void
    const holding = new Promise<void>((r) => (firstHolding = r))

    const first = db.transaction(async (tx) => {
      expect(await repo.lockForIssue(tx, email)).toBeNull()
      firstHolding()
      await gate
      await repo.issue(tx, email, hash(1), T0)
      return { commit: true, value: null }
    })
    await holding
    let secondDone = false
    const second = db.transaction(async (tx) => {
      const row = await repo.lockForIssue(tx, email)
      secondDone = true
      return { commit: false, value: row }
    })
    await new Promise((r) => setTimeout(r, 300))
    expect(secondDone).toBe(false)
    releaseFirst()
    await first
    const seen = await second
    expect(seen).not.toBeNull()
    expect(seen!.sentAt).toEqual(T0)
  })
})
