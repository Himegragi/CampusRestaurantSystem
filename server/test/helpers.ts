import { FixedClock } from '../src/shared/clock'
import { Db } from '../src/shared/db'

export const T0 = new Date('2026-12-01T00:00:00Z')

export function makeDb(start: Date = T0): { db: Db; clock: FixedClock } {
  return { db: new Db(), clock: new FixedClock(start) }
}

export async function resetIdentityTables(db: Db): Promise<void> {
  await db.query('TRUNCATE sessions, login_codes, accounts, merchants RESTART IDENTITY CASCADE')
}

export async function insertMerchant(db: Db, name = '測試商家'): Promise<number> {
  const { rows } = await db.query('INSERT INTO merchants (name) VALUES ($1) RETURNING id', [name])
  return Number(rows[0].id)
}
