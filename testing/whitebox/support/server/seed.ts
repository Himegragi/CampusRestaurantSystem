import { randomUUID } from 'node:crypto'
import { SessionStore } from '@server/identity/session.store'
import type { Harness, Res } from './harness'

// 測試資料：直接寫入資料庫（白箱）。每個測試自己建立，名稱與信箱帶流水號，彼此不干擾。

let n = 0
export const uid = (): string => `${process.pid.toString(36)}${(n++).toString(36)}${Date.now().toString(36).slice(-4)}`
export const email = (tag: string): string => `wb-${tag}-${uid()}@campus.test`

export type Role = 'STUDENT' | 'MERCHANT' | 'ADMIN'

export interface Who {
  accountId: number
  email: string
  cookie: string
  sid: string
}

export interface ProductFx {
  id: number
  name: string
  unitPrice: number
}

export interface World {
  merchantId: number
  merchantName: string
  products: ProductFx[]
  merchant: Who
  student: Who
  /** 依名稱取商品 */
  p(name: string): ProductFx
}

export async function insertMerchant(
  h: Harness,
  opts: { name?: string; accepting?: boolean; location?: string | null; pickupInstructions?: string | null } = {},
): Promise<{ id: number; name: string }> {
  const name = opts.name ?? `商家${uid()}`.slice(0, 30)
  const [r] = await h.sql(
    'INSERT INTO merchants (name, location, pickup_instructions, accepting) VALUES ($1, $2, $3, $4) RETURNING id',
    [name, opts.location ?? null, opts.pickupInstructions ?? null, opts.accepting ?? true],
  )
  return { id: Number(r.id), name }
}

export async function insertProduct(
  h: Harness,
  merchantId: number,
  p: { name: string; unitPrice: number; available: number; listed?: boolean },
): Promise<ProductFx> {
  const [r] = await h.sql(
    'INSERT INTO products (merchant_id, name, unit_price, available, listed) VALUES ($1, $2, $3, $4, $5) RETURNING id',
    [merchantId, p.name, p.unitPrice, p.available, p.listed ?? true],
  )
  return { id: Number(r.id), name: p.name, unitPrice: p.unitPrice }
}

/** 建立帳號並直接寫入 Session（以 TestClock 的現在時間計算到期） */
export async function account(h: Harness, role: Role, merchantId?: number, address = email(role.toLowerCase())): Promise<Who> {
  const [r] = await h.sql('INSERT INTO accounts (email, role, merchant_id) VALUES ($1, $2, $3) RETURNING id', [
    address,
    role,
    role === 'MERCHANT' ? merchantId : null,
  ])
  const accountId = Number(r.id)
  const sessions = h.app.get(SessionStore)
  const { id } = await h.db.transaction(async (tx) => ({
    commit: true,
    value: await sessions.create(tx, accountId, h.clock.now()),
  }))
  return { accountId, email: address, cookie: `sid=${id}`, sid: id }
}

const DEFAULT_PRODUCTS = [
  { name: '雞腿飯', unitPrice: 80, available: 10 },
  { name: '紅茶', unitPrice: 25, available: 10 },
]

/** 接單中的商家、商品、商家帳號與學生帳號 */
export async function world(
  h: Harness,
  opts: { products?: Array<{ name: string; unitPrice: number; available: number; listed?: boolean }>; accepting?: boolean } = {},
): Promise<World> {
  const m = await insertMerchant(h, { accepting: opts.accepting ?? true })
  const products: ProductFx[] = []
  for (const p of opts.products ?? DEFAULT_PRODUCTS) products.push(await insertProduct(h, m.id, p))
  const merchant = await account(h, 'MERCHANT', m.id)
  const student = await account(h, 'STUDENT')
  return {
    merchantId: m.id,
    merchantName: m.name,
    products,
    merchant,
    student,
    p(name) {
      const found = products.find((x) => x.name === name)
      if (!found) throw new Error(`沒有商品 ${name}`)
      return found
    },
  }
}

export interface Line {
  productId: number
  quantity: number
  note?: string
  expectedName: string
  expectedUnitPrice: number
}

export const line = (p: ProductFx, quantity: number, note = ''): Line => ({
  productId: p.id,
  quantity,
  note,
  expectedName: p.name,
  expectedUnitPrice: p.unitPrice,
})

export function submit(h: Harness, cookie: string, merchantId: number, lines: Line[], key: string = randomUUID()): Promise<Res> {
  return h.post('/orders', { merchantId, lines }, cookie, { 'Idempotency-Key': key })
}

/** 送單並要求成立（201） */
export async function placeOrder(h: Harness, w: World, lines: Line[], student: Who = w.student): Promise<any> {
  const r = await submit(h, student.cookie, w.merchantId, lines)
  if (r.status !== 201) throw new Error(`送單失敗 ${r.status} ${r.text}`)
  return r.body
}

export function merchantAct(
  h: Harness,
  cookie: string,
  orderId: number,
  action: string,
  body: Record<string, unknown>,
): Promise<Res> {
  return h.post(`/merchant/orders/${orderId}/${action}`, body, cookie)
}

export function studentCancel(h: Harness, cookie: string, orderId: number, expectedStatus = 'PENDING_ACCEPTANCE'): Promise<Res> {
  return h.post(`/orders/${orderId}/cancel`, { expectedStatus }, cookie)
}

/** 依狀態表把訂單推進到指定狀態（商家操作） */
export async function driveTo(h: Harness, w: World, orderId: number, target: string): Promise<void> {
  const path: Record<string, Array<[string, string, Record<string, unknown>?]>> = {
    PENDING_ACCEPTANCE: [],
    PREPARING: [['accept', 'PENDING_ACCEPTANCE']],
    READY_FOR_PICKUP: [['accept', 'PENDING_ACCEPTANCE'], ['ready', 'PREPARING']],
    COMPLETED: [['accept', 'PENDING_ACCEPTANCE'], ['ready', 'PREPARING'], ['complete', 'READY_FOR_PICKUP', { pickupCode: '__CODE__' }]],
    CANCELLED: [['reject', 'PENDING_ACCEPTANCE', { reason: '測試拒單' }]],
    UNCOLLECTED: [['accept', 'PENDING_ACCEPTANCE'], ['ready', 'PREPARING'], ['uncollected', 'READY_FOR_PICKUP']],
  }
  for (const [action, expectedStatus, extra] of path[target]) {
    const body: Record<string, unknown> = { expectedStatus, ...extra }
    if (body.pickupCode === '__CODE__') body.pickupCode = (await orderRow(h, orderId)).pickup_code
    const r = await merchantAct(h, w.merchant.cookie, orderId, action, body)
    if (r.status !== 200) throw new Error(`${action} 失敗 ${r.status} ${r.text}`)
  }
}

export async function available(h: Harness, productId: number): Promise<number> {
  const [r] = await h.sql('SELECT available FROM products WHERE id = $1', [productId])
  return r.available
}

export async function stocks(h: Harness, products: ProductFx[]): Promise<number[]> {
  return Promise.all(products.map((p) => available(h, p.id)))
}

export async function orderRow(h: Harness, id: number): Promise<any> {
  const [r] = await h.sql('SELECT * FROM orders WHERE id = $1', [id])
  return r
}

export async function orderCount(h: Harness, where: { studentId?: number; merchantId?: number }): Promise<number> {
  const [r] = await h.sql(
    `SELECT count(*)::int AS c FROM orders WHERE ($1::bigint IS NULL OR student_id = $1) AND ($2::bigint IS NULL OR merchant_id = $2)`,
    [where.studentId ?? null, where.merchantId ?? null],
  )
  return r.c
}

/** 寄碼後從記錄的信件取出驗證碼 */
export async function requestCode(h: Harness, address: string): Promise<string> {
  const before = h.mail.sent.length
  const r = await h.post('/auth/code', { email: address })
  if (r.status !== 202) throw new Error(`寄碼失敗 ${r.status} ${r.text}`)
  const mail = h.mail.sent.slice(before).find((m) => m.to === address.trim().toLowerCase())
  const code = mail?.text.match(/\b(\d{6})\b/)?.[1]
  if (!code) throw new Error('信件中沒有驗證碼')
  return code
}

export const sidOf = (setCookie: string[]): string | undefined =>
  setCookie.map((c) => /^sid=([^;]*)/.exec(c)?.[1]).find((v) => v !== undefined)
