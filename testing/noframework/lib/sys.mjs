// 對系統的操作：建立連線、登入、準備商家與商品、送單與訂單操作。
// 每個步驟都經過真實的 HTTPS API 與 Mailpit，跟使用者走的路相同。
import { randomUUID } from 'node:crypto'
import { assert } from './check.mjs'
import { envValue, newEmail, sleep, uniq } from './env.mjs'
import { Api, Session } from './http.mjs'
import { mailCount, waitCode } from './mail.mjs'
import { STATUSES } from './model.mjs'

let adminSid = null

export const firstAdminEmail = () => (envValue('FIRST_ADMIN_EMAIL') ?? 'admin@campus.local').trim().toLowerCase()

export const anon = () => new Api()
/** 帶指定 cookie 的新連線（例如登出前的舊 Session 編號） */
export const withSid = (sid) => new Api(sid)

async function toSession(api) {
  const me = await api.get('/auth/me')
  assert.equal(me.status, 200, `GET /auth/me：${me.text}`)
  return new Session(api.cookie, me.body)
}

/** 寄碼並從 Mailpit 取回驗證碼（要求 202） */
export async function requestCode(api, email) {
  const before = await mailCount(email)
  const r = await api.post('/auth/code', { email })
  assert.equal(r.status, 202, `POST /auth/code ${email}：${r.text}`)
  return waitCode(email, before)
}

/** 以驗證碼登入：寄碼 → Mailpit 取碼 → 兌換 */
export async function login(email) {
  const api = anon()
  const code = await requestCode(api, email)
  const r = await api.post('/auth/login', { email, code })
  assert.equal(r.status, 200, `POST /auth/login ${email}：${r.text}`)
  return toSession(api)
}

export const student = (tag = 'stu') => login(newEmail(tag))

/** 測試開始前登入第一位管理員一次，之後所有測試共用這個 Session */
export async function loginFirstAdmin() {
  const email = firstAdminEmail()
  for (let attempt = 1; attempt <= 3; attempt++) {
    const api = anon()
    const before = await mailCount(email)
    const r = await api.post('/auth/code', { email })
    if (r.status === 429) {
      // 上一次執行在 60 秒內寄過驗證碼
      const wait = Number(r.headers['retry-after'] ?? 60)
      console.log(`第一位管理員 60 秒內寄過驗證碼，等待 ${wait} 秒…`)
      await sleep(wait * 1000 + 500)
      continue
    }
    assert.equal(r.status, 202, `第一位管理員寄碼：${r.text}`)
    const code = await waitCode(email, before)
    const l = await api.post('/auth/login', { email, code })
    assert.equal(l.status, 200, `第一位管理員登入：${l.text}`)
    adminSid = api.cookie
    return toSession(api)
  }
  throw new Error('第一位管理員無法登入')
}

export async function admin() {
  if (!adminSid) throw new Error('第一位管理員還沒登入')
  return toSession(new Api(adminSid))
}

/**
 * 管理員建立商家與商家帳號；商家登入、新增商品，預設開啟接單。
 * 回傳 { id, name, email, api, products, p(name) }
 */
export async function merchant(opts = {}) {
  const adm = await admin()
  const name = (opts.name ?? `無框架商家${uniq()}`).slice(0, 30)
  const body = { name }
  if (opts.location !== undefined) body.location = opts.location
  if (opts.pickupInstructions !== undefined) body.pickupInstructions = opts.pickupInstructions
  const m = await adm.post('/admin/merchants', body)
  assert.equal(m.status, 201, `POST /admin/merchants：${m.text}`)
  const id = m.body.merchantId
  const email = newEmail('m')
  const a = await adm.post('/admin/accounts', { email, role: 'MERCHANT', merchantId: id })
  assert.equal(a.status, 201, `POST /admin/accounts：${a.text}`)
  const api = await login(email)
  const products = []
  for (const spec of opts.products ?? []) {
    const r = await api.post('/merchant/products', spec)
    assert.equal(r.status, 201, `POST /merchant/products：${r.text}`)
    products.push(r.body)
  }
  if (opts.accepting ?? true) {
    const r = await api.patch('/merchant/accepting', { accepting: true })
    assert.equal(r.status, 200, `PATCH /merchant/accepting：${r.text}`)
  }
  const p = (n) => {
    const found = products.find((x) => x.name === n)
    if (!found) throw new Error(`沒有名為 ${n} 的商品`)
    return found
  }
  return { id, name, email, api, products, p }
}

// ---------------- 送單與訂單操作 ----------------

export const line = (p, quantity = 1, note = '') => ({
  productId: p.id,
  quantity,
  note,
  expectedName: p.name,
  expectedUnitPrice: p.unitPrice,
})

/** 送單；key 是送單識別（Idempotency-Key） */
export function submit(stu, merchantId, lines, key = randomUUID(), extra = {}) {
  return stu.post('/orders', { merchantId, lines, ...extra }, { 'Idempotency-Key': key })
}

/** 送單並要求 201，回傳學生看到的訂單 */
export async function order(stu, merchantId, lines) {
  const r = await submit(stu, merchantId, lines)
  assert.equal(r.status, 201, `POST /orders：${r.text}`)
  return r.body
}

export function act(m, id, action, expectedStatus, extra = {}) {
  return m.post(`/merchant/orders/${id}/${action}`, { expectedStatus, ...extra })
}

export function studentCancel(stu, id, expectedStatus) {
  return stu.post(`/orders/${id}/cancel`, { expectedStatus })
}

export async function mustAct(m, id, action, expectedStatus, extra = {}) {
  const r = await act(m, id, action, expectedStatus, extra)
  assert.equal(r.status, 200, `${action} #${id}：${r.text}`)
  return r.body
}

/** 商家全部商品的可用量：productId → available */
export async function stockOf(m) {
  const r = await m.get('/merchant/products')
  assert.equal(r.status, 200, r.text)
  return Object.fromEntries(r.body.map((p) => [p.id, p.available]))
}

export async function merchantOrders(m, statuses = STATUSES) {
  const r = await m.get(`/merchant/orders?${statuses.map((s) => `status=${s}`).join('&')}`)
  assert.equal(r.status, 200, r.text)
  return r.body
}

export async function studentOrder(stu, id) {
  const r = await stu.get(`/orders/${id}`)
  assert.equal(r.status, 200, r.text)
  return r.body
}

/** 把一張待商家確認的訂單推進到指定狀態 */
export async function driveTo(target, o, stu, m) {
  if (target === 'PENDING_ACCEPTANCE') return
  if (target === 'CANCELLED') {
    const r = await studentCancel(stu, o.id, 'PENDING_ACCEPTANCE')
    assert.equal(r.status, 200, r.text)
    return
  }
  await mustAct(m, o.id, 'accept', 'PENDING_ACCEPTANCE')
  if (target === 'PREPARING') return
  await mustAct(m, o.id, 'ready', 'PREPARING')
  if (target === 'READY_FOR_PICKUP') return
  if (target === 'COMPLETED') await mustAct(m, o.id, 'complete', 'READY_FOR_PICKUP', { pickupCode: o.pickupCode })
  else await mustAct(m, o.id, 'uncollected', 'READY_FOR_PICKUP')
}

/** 一個與 code 不同的 4 位數字 */
export const otherCode = (code) => String((Number(code) + 1) % 10000).padStart(4, '0')
