import { SessionStore } from '../src/identity/session.store'
import { FixedClock } from '../src/shared/clock'
import { Db } from '../src/shared/db'

export const T0 = new Date('2026-12-01T00:00:00Z')

export function makeDb(start: Date = T0): { db: Db; clock: FixedClock } {
  return { db: new Db(), clock: new FixedClock(start) }
}

export async function resetIdentityTables(db: Db): Promise<void> {
  await db.query('TRUNCATE sessions, login_codes, accounts, products, merchants RESTART IDENTITY CASCADE')
}

export async function insertMerchant(db: Db, name = '測試商家'): Promise<number> {
  const { rows } = await db.query('INSERT INTO merchants (name) VALUES ($1) RETURNING id', [name])
  return Number(rows[0].id)
}

// 建立商家帳號並直接寫入 Session，回傳可放進 Cookie 標頭的字串
export async function createSessionCookie(
  db: Db,
  sessions: SessionStore,
  opts: { email: string; role: 'STUDENT' | 'MERCHANT' | 'ADMIN'; merchantId?: number },
): Promise<string> {
  const { rows } = await db.query(
    'INSERT INTO accounts (email, role, merchant_id) VALUES ($1, $2, $3) RETURNING id',
    [opts.email, opts.role, opts.merchantId ?? null],
  )
  const { id } = await db.transaction(async (tx) => ({
    commit: true,
    value: await sessions.create(tx, Number(rows[0].id), new Date()),
  }))
  return `sid=${id}`
}
