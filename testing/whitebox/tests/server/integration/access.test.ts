import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedAdmin } from '@server/identity/seed-admin'
import { Harness } from '../../../support/server/harness'
import { account, email, insertMerchant, insertProduct, line, requestCode, sidOf, uid, world, type Who } from '../../../support/server/seed'

// I：權限（FR-002、需求 §3）。端點清單取自各 controller 的 @Controller／@Roles 標註。

let h: Harness
beforeAll(async () => {
  h = await Harness.start()
})
afterAll(async () => {
  await h?.close()
})

type Role = 'STUDENT' | 'MERCHANT' | 'ADMIN'
const KEY = '11111111-1111-4111-8111-111111111111'

// [方法, 路徑, 允許的角色（空陣列＝任何已登入者）]
const PROTECTED: Array<[string, string, Role[]]> = [
  ['GET', '/auth/me', []],
  ['GET', '/admin/accounts', ['ADMIN']],
  ['POST', '/admin/accounts', ['ADMIN']],
  ['POST', '/admin/merchants', ['ADMIN']],
  ['PATCH', '/admin/merchants/999999', ['ADMIN']],
  ['GET', '/merchant/me', ['MERCHANT']],
  ['PATCH', '/merchant/accepting', ['MERCHANT']],
  ['GET', '/merchant/products', ['MERCHANT']],
  ['POST', '/merchant/products', ['MERCHANT']],
  ['PATCH', '/merchant/products/999999', ['MERCHANT']],
  ['GET', '/merchant/orders', ['MERCHANT']],
  ['POST', '/merchant/orders/999999/accept', ['MERCHANT']],
  ['POST', '/merchant/orders/999999/reject', ['MERCHANT']],
  ['POST', '/merchant/orders/999999/cancel', ['MERCHANT']],
  ['POST', '/merchant/orders/999999/ready', ['MERCHANT']],
  ['POST', '/merchant/orders/999999/complete', ['MERCHANT']],
  ['POST', '/merchant/orders/999999/uncollected', ['MERCHANT']],
  ['POST', '/orders', ['STUDENT']],
  ['GET', '/orders', ['STUDENT']],
  ['GET', '/orders/999999', ['STUDENT']],
  ['POST', '/orders/999999/cancel', ['STUDENT']],
  ['GET', `/orders/by-submission/${KEY}`, ['STUDENT']],
]
const PUBLIC: Array<[string, string]> = [
  ['GET', '/merchants'],
  ['GET', '/merchants/999999/menu'],
  ['GET', '/health'],
]

let who: Record<Role, Who>
beforeAll(async () => {
  const m = await insertMerchant(h)
  who = { STUDENT: await account(h, 'STUDENT'), MERCHANT: await account(h, 'MERCHANT', m.id), ADMIN: await account(h, 'ADMIN') }
})

describe('TC-002-01 未登入不能使用受保護功能', () => {
  it.each(PROTECTED)('%s %s：沒有 Session 回 401', async (method, path) => {
    const r = await h.call(method, path, { body: {} })
    expect(r.status).toBe(401)
    expect(r.body).toEqual({ code: 'UNAUTHENTICATED', message: '請先登入' })
  })

  it('登出也需要 Session', async () => {
    expect((await h.post('/auth/logout', {})).status).toBe(401)
  })

  it.each(PUBLIC)('%s %s：公開端點不需登入', async (method, path) => {
    expect((await h.call(method, path)).status).not.toBe(401)
  })
})

describe('TC-002-02 各角色只能做 §3 允許的事', () => {
  const rows = PROTECTED.flatMap(([method, path, allowed]) =>
    (['STUDENT', 'MERCHANT', 'ADMIN'] as Role[]).map((role) => [method, path, role, allowed.length === 0 || allowed.includes(role)] as const),
  )

  it.each(rows)('%s %s 由 %s 呼叫：允許＝%s', async (method, path, role, ok) => {
    const r = await h.call(method, path, { cookie: who[role].cookie, body: {} })
    if (ok) expect([401, 403]).not.toContain(r.status)
    else {
      expect(r.status).toBe(403)
      expect(r.body.code).toBe('FORBIDDEN')
    }
  })

  it('學生以完整、有效的商家帳號資料呼叫 POST /admin/accounts：403，且沒有新增帳號', async () => {
    const m = await insertMerchant(h)
    const target = email('escalate')
    const r = await h.post('/admin/accounts', { email: target, role: 'ADMIN' }, who.STUDENT.cookie)
    expect(r.status).toBe(403)
    const r2 = await h.post('/admin/accounts', { email: target, role: 'MERCHANT', merchantId: m.id }, who.STUDENT.cookie)
    expect(r2.status).toBe(403)
    expect(await h.sql('SELECT 1 FROM accounts WHERE email = $1', [target])).toHaveLength(0)
    expect(await h.sql('SELECT 1 FROM accounts WHERE merchant_id = $1', [m.id])).toHaveLength(0)
  })

  it('商家不能建立商家，也不能改自己的商家資料（由管理員維護）', async () => {
    const r = await h.post('/admin/merchants', { name: '偷建的商家' }, who.MERCHANT.cookie)
    expect(r.status).toBe(403)
    expect(await h.sql("SELECT 1 FROM merchants WHERE name = '偷建的商家'")).toHaveLength(0)
  })
})

describe('TC-002-03 不採信請求自己帶來的身分與商家編號', () => {
  it('商家 A 新增商品時夾帶 B 的 merchantId：商品歸 A', async () => {
    const a = await world(h)
    const b = await world(h)
    const r = await h.post('/merchant/products', { name: '夾帶', unitPrice: 10, available: 1, merchantId: b.merchantId }, a.merchant.cookie)
    expect(r.status).toBe(201)
    const [row] = await h.sql('SELECT merchant_id FROM products WHERE id = $1', [r.body.id])
    expect(Number(row.merchant_id)).toBe(a.merchantId)
  })

  it('商家 A 切換接單時夾帶 B 的 merchantId：只改 A', async () => {
    const a = await world(h)
    const b = await world(h)
    const r = await h.patch('/merchant/accepting', { accepting: false, merchantId: b.merchantId, id: b.merchantId }, a.merchant.cookie)
    expect(r.status).toBe(200)
    expect(r.body.id).toBe(a.merchantId)
    const rows = await h.sql('SELECT id, accepting FROM merchants WHERE id = ANY($1)', [[a.merchantId, b.merchantId]])
    expect(Object.fromEntries(rows.map((x) => [Number(x.id), x.accepting]))).toEqual({ [a.merchantId]: false, [b.merchantId]: true })
  })

  it('學生送單夾帶 studentId、role：訂單歸 Session 的學生', async () => {
    const w = await world(h)
    const other = await account(h, 'STUDENT')
    const r = await h.post(
      '/orders',
      { merchantId: w.merchantId, lines: [line(w.products[0], 1)], studentId: other.accountId, role: 'MERCHANT' },
      w.student.cookie,
      { 'Idempotency-Key': randomUUID() },
    )
    expect(r.status).toBe(201)
    const [row] = await h.sql('SELECT student_id FROM orders WHERE id = $1', [r.body.id])
    expect(Number(row.student_id)).toBe(w.student.accountId)
  })

  it('學生在請求本文自稱 ADMIN、帶 merchantId：仍是 403；/auth/me 以 Session 為準', async () => {
    const r = await h.post('/admin/merchants', { name: '假管理員', role: 'ADMIN', accountId: who.ADMIN.accountId }, who.STUDENT.cookie)
    expect(r.status).toBe(403)
    const me = await h.call('GET', '/auth/me', { cookie: who.STUDENT.cookie, headers: { 'x-role': 'ADMIN' } })
    expect(me.body).toMatchObject({ accountId: who.STUDENT.accountId, role: 'STUDENT', merchantId: null })
  })
})

describe('TC-002-04 改商品編號拿不到、改不到別的商家的商品', () => {
  it('A 改 B 的商品得 404：B 的商品與 A 的其他商品都不變；A 的商品清單沒有 B 的商品', async () => {
    const a = await world(h)
    const b = await world(h)
    const snapshot = () => h.sql('SELECT * FROM products WHERE merchant_id = ANY($1) ORDER BY id', [[a.merchantId, b.merchantId]])
    const before = await snapshot()
    for (const body of [{ name: '改名' }, { unitPrice: 1 }, { available: 0 }, { listed: false }]) {
      const r = await h.patch(`/merchant/products/${b.products[0].id}`, body, a.merchant.cookie)
      expect(r.status).toBe(404)
    }
    expect(await snapshot()).toEqual(before)
    const list = await h.get('/merchant/products', a.merchant.cookie)
    expect(list.body.map((p: { id: number }) => p.id).sort()).toEqual(a.products.map((p) => p.id).sort())
  })

  it('更新 A 的一個商品不影響 A 的其他商品', async () => {
    const a = await world(h)
    const [first, second] = a.products
    const before = (await h.sql('SELECT * FROM products WHERE id = $1', [second.id]))[0]
    expect((await h.patch(`/merchant/products/${first.id}`, { unitPrice: 99 }, a.merchant.cookie)).status).toBe(200)
    expect((await h.sql('SELECT * FROM products WHERE id = $1', [second.id]))[0]).toEqual(before)
  })
})

describe('TC-002-05 帳號建立規則：一個商家一個帳號', () => {
  it('201 建立商家帳號；同一商家第二個帳號 409；重複信箱（大小寫不同）409；錯誤都不寫入', async () => {
    const m = await insertMerchant(h)
    const m2 = await insertMerchant(h)
    const first = email('acc')
    const created = await h.post('/admin/accounts', { email: first, role: 'MERCHANT', merchantId: m.id }, who.ADMIN.cookie)
    expect(created.status).toBe(201)
    expect(Object.keys(created.body)).toEqual(['accountId'])

    const before = await h.sql('SELECT count(*)::int AS c FROM accounts')
    const second = await h.post('/admin/accounts', { email: email('acc2'), role: 'MERCHANT', merchantId: m.id }, who.ADMIN.cookie)
    expect(second.status).toBe(409)
    expect(second.body).toEqual({ code: 'MERCHANT_HAS_ACCOUNT', message: '此商家已有帳號' })
    const dup = await h.post('/admin/accounts', { email: first.toUpperCase(), role: 'MERCHANT', merchantId: m2.id }, who.ADMIN.cookie)
    expect(dup.status).toBe(409)
    expect(dup.body.code).toBe('EMAIL_TAKEN')
    expect(await h.sql('SELECT count(*)::int AS c FROM accounts')).toEqual(before)
  })

  it('201 建立管理員帳號：信箱存成小寫、沒有所屬商家；用該信箱登入得到 ADMIN，可以使用管理端', async () => {
    const address = email('newadmin')
    const created = await h.post('/admin/accounts', { email: address.toUpperCase(), role: 'ADMIN' }, who.ADMIN.cookie)
    expect(created.status).toBe(201)
    expect(await h.sql('SELECT role, merchant_id FROM accounts WHERE email = $1', [address])).toEqual([{ role: 'ADMIN', merchant_id: null }])
    const login = await h.post('/auth/login', { email: address, code: await requestCode(h, address) })
    expect(login.status).toBe(200)
    expect(login.body).toEqual({ role: 'ADMIN' })
    expect((await h.get('/admin/accounts', `sid=${sidOf(login.setCookie)}`)).status).toBe(200)
  })

  it.each([
    [{ role: 'ADMIN', merchantId: 1 }, 400],
    [{ role: 'MERCHANT' }, 400],
    [{ role: 'MERCHANT', merchantId: '1' }, 400],
    [{ role: 'MERCHANT', merchantId: 0 }, 400],
    [{ role: 'MERCHANT', merchantId: 1.5 }, 400],
    [{ role: 'STUDENT' }, 400],
    [{ role: 'MERCHANT', merchantId: 987654321 }, 404],
  ])('不合法的組合 %j → %i，不新增帳號', async (body, status) => {
    const address = email('bad')
    const r = await h.post('/admin/accounts', { email: address, ...body }, who.ADMIN.cookie)
    expect(r.status).toBe(status)
    expect(await h.sql('SELECT 1 FROM accounts WHERE email = $1', [address])).toHaveLength(0)
  })

  it('同時為同一商家建立兩個帳號：資料庫唯一限制讓只有一個成功', async () => {
    const m = await insertMerchant(h)
    const results = await Promise.all(
      [email('p1'), email('p2')].map((address) => h.post('/admin/accounts', { email: address, role: 'MERCHANT', merchantId: m.id }, who.ADMIN.cookie)),
    )
    expect(results.map((r) => r.status).sort()).toEqual([201, 409])
    expect(await h.sql('SELECT 1 FROM accounts WHERE merchant_id = $1', [m.id])).toHaveLength(1)
  })

  it('資料庫 CHECK：只有 MERCHANT 有 merchant_id', async () => {
    const m = await insertMerchant(h)
    await expect(h.sql("INSERT INTO accounts (email, role) VALUES ($1, 'MERCHANT')", [email('c1')])).rejects.toMatchObject({ code: '23514' })
    await expect(h.sql("INSERT INTO accounts (email, role, merchant_id) VALUES ($1, 'STUDENT', $2)", [email('c2'), m.id])).rejects.toMatchObject({
      code: '23514',
    })
  })

  it('部署時建立第一位管理員：正規化信箱、重複執行不產生第二筆；信箱已是學生時失敗且不改角色', async () => {
    const url = process.env.DATABASE_URL!
    const address = email('seed')
    expect(await seedAdmin(url, `  ${address.toUpperCase()} `)).toBe('CREATED')
    expect(await seedAdmin(url, address)).toBe('EXISTS')
    expect(await h.sql('SELECT role FROM accounts WHERE email = $1', [address])).toEqual([{ role: 'ADMIN' }])

    const student = await account(h, 'STUDENT')
    await expect(seedAdmin(url, student.email)).rejects.toThrow()
    expect(await h.sql('SELECT role FROM accounts WHERE email = $1', [student.email])).toEqual([{ role: 'STUDENT' }])
  })

  it('管理員的帳號清單只列商家與管理員，不列學生', async () => {
    const r = await h.get('/admin/accounts', who.ADMIN.cookie)
    expect(r.status).toBe(200)
    expect(r.body.every((a: { role: string }) => a.role !== 'STUDENT')).toBe(true)
    expect(r.body.some((a: { email: string }) => a.email === who.ADMIN.email)).toBe(true)
  })
})

describe('TC-002-04 商家跨商家操作商品（直接寫入檢查）', () => {
  it('商品更新的 SQL 同時比對商家編號：直接以 B 的編號更新 A 的商品不會有任何列被改到', async () => {
    const a = await world(h)
    const b = await world(h)
    const product = await insertProduct(h, a.merchantId, { name: `p${uid()}`, unitPrice: 10, available: 1 })
    const r = await h.patch(`/merchant/products/${product.id}`, { name: '被改' }, b.merchant.cookie)
    expect(r.status).toBe(404)
    expect((await h.sql('SELECT name FROM products WHERE id = $1', [product.id]))[0].name).toBe(product.name)
  })
})
