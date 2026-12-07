import { SessionStore } from '../src/identity/session.store'
import { FixedClock } from '../src/shared/clock'
import { Db } from '../src/shared/db'

export const T0 = new Date('2026-12-01T00:00:00Z')

export function makeDb(start: Date = T0): { db: Db; clock: FixedClock } {
  return { db: new Db(), clock: new FixedClock(start) }
}

export async function resetIdentityTables(db: Db): Promise<void> {
  await db.query('TRUNCATE order_items, orders, sessions, login_codes, accounts, products, merchants RESTART IDENTITY CASCADE')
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

export interface SeededProduct {
  id: number
  name: string
  unitPrice: number
}

// 接單中的商家、商品，以及商家與學生的 Session
export async function seedOrderWorld(
  db: Db,
  sessions: SessionStore,
  opts: { products?: { name: string; unitPrice: number; available: number }[] } = {},
): Promise<{ merchantId: number; products: SeededProduct[]; merchantCookie: string; studentCookie: string }> {
  const merchantId = await insertMerchant(db, '測試商家')
  await db.query('UPDATE merchants SET accepting = true WHERE id = $1', [merchantId])
  const defs = opts.products ?? [
    { name: '雞腿飯', unitPrice: 80, available: 10 },
    { name: '紅茶', unitPrice: 25, available: 10 },
  ]
  const products: SeededProduct[] = []
  for (const d of defs) {
    const { rows } = await db.query(
      'INSERT INTO products (merchant_id, name, unit_price, available) VALUES ($1,$2,$3,$4) RETURNING id',
      [merchantId, d.name, d.unitPrice, d.available],
    )
    products.push({ id: Number(rows[0].id), name: d.name, unitPrice: d.unitPrice })
  }
  const merchantCookie = await createSessionCookie(db, sessions, { email: 'm@example.com', role: 'MERCHANT', merchantId })
  const studentCookie = await createSessionCookie(db, sessions, { email: 's@example.com', role: 'STUDENT' })
  return { merchantId, products, merchantCookie, studentCookie }
}
