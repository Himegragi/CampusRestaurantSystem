// 前端模組在 Node 直接執行（不碰 React 的部分）：購物車、送單恢復、API client、格式、檢查函式。
// 需要伺服器的測試把模擬瀏覽器的請求轉送到執行中的系統。
// 全域的 fetch 與 localStorage 只有一份，所以這些測試標 serial，最後一個一個跑。
import { randomUUID } from 'node:crypto'
import { assert } from '../lib/check.mjs'
import { browser, loadWeb } from '../lib/browser.mjs'
import { newEmail } from '../lib/env.mjs'
import { Api } from '../lib/http.mjs'
import { test } from '../lib/runner.mjs'
import { act, admin, line, merchant, merchantOrders, order, stockOf, student } from '../lib/sys.mjs'

const web = await loadWeb()
const { addToCart, setLineNote, setLineQuantity } = web.cart
const { readCart, readPending, writeCart, writePending, cartTotal, validateNote, validateQuantity } = web.storage
const { submitCart, queryPending, retryPending, applyNewPrices, canRetry, giveUpPending, RETRY_WINDOW_MS } = web.submit
const { api, ApiError, NetworkError, NETWORK_ERROR_MESSAGE, DEFAULT_TIMEOUT_MS } = web.client

const serial = { serial: true }
const keyOf = (req) => req.headers['Idempotency-Key']
const asMerchant = (m) => ({ id: m.id, name: m.name })

// ---------------- 不需要伺服器 ----------------

test('前端：時間一律以台北時間顯示，金額為整數元', ['TC-DR-01'], async () => {
  const { formatTime, formatClock, formatMoney } = web.format
  assert.equal(formatTime('2026-12-07T06:05:00Z'), '2026/12/07 14:05')
  assert.equal(formatTime('2026-12-31T16:30:00.000Z'), '2027/01/01 00:30', 'UTC 跨日後的台北日期')
  assert.equal(formatTime('2026-12-07T14:05:00+08:00'), '2026/12/07 14:05')
  assert.equal(formatClock('2026-12-07T23:59:59Z'), '07:59')
  assert.equal(formatTime(null), '—')
  assert.equal(formatTime('not a date'), '—')
  assert.equal(formatMoney(95), 'NT$ 95')
  assert.equal(formatMoney(12345), 'NT$ 12,345')
}, serial)

test('前端：購物車已有 A 商家的商品時加入 B 商家的商品，不確認則保留原購物車，確認則清空後加入', ['TC-011-01'], async () => {
  browser.reset(null)
  const A = { id: 1, name: 'A 商家' }
  const B = { id: 2, name: 'B 商家' }
  assert.deepEqual(addToCart(7, A, { id: 11, name: '雞腿飯', unitPrice: 95 }, 2), { ok: true })
  const before = readCart(7)
  const r = addToCart(7, B, { id: 21, name: '紅茶', unitPrice: 20 }, 1)
  assert.equal(r.ok, false)
  assert.equal(r.reason, 'OTHER_MERCHANT')
  assert.deepEqual(readCart(7), before, '不確認：購物車不變')
  assert.deepEqual(addToCart(7, B, { id: 21, name: '紅茶', unitPrice: 20 }, 1, true), { ok: true })
  assert.deepEqual(readCart(7), { merchantId: 2, merchantName: 'B 商家', lines: [{ productId: 21, name: '紅茶', unitPrice: 20, quantity: 1, note: '' }] })
}, serial)

test('前端：數量 0、21、1.5 與備註 101 字被拒且不改購物車；數量 20、備註 100 字（含代理對）可以', ['TC-011-02'], async () => {
  browser.reset(null)
  const M = { id: 1, name: '商家' }
  const P = { id: 5, name: '水餃', unitPrice: 5 }
  for (const bad of [0, 21, 1.5, -1, '0', '21', '1.5', '', 'abc', ' 2x']) {
    assert.equal(validateQuantity(bad).ok, false, `數量 ${JSON.stringify(bad)}`)
    assert.equal(addToCart(1, M, P, bad).ok, false, `加入數量 ${JSON.stringify(bad)}`)
  }
  assert.equal(readCart(1), null, '被拒時購物車不應出現')
  assert.deepEqual(addToCart(1, M, P, '20'), { ok: true })
  assert.equal(addToCart(1, M, P, 1).ok, false, '購物車內已有 20 份，再加 1 份超過上限')
  for (const bad of [0, 21, 1.5]) assert.equal(setLineQuantity(1, P.id, bad).ok, false)
  assert.equal(readCart(1).lines[0].quantity, 20)
  const note100 = '🍱'.repeat(50) + '好'.repeat(50)
  assert.equal(validateNote(note100).ok, true)
  assert.equal(setLineNote(1, P.id, `${note100}多`).ok, false, '備註 101 字')
  assert.equal(readCart(1).lines[0].note, '')
  assert.deepEqual(setLineNote(1, P.id, note100), { ok: true })
  assert.equal(readCart(1).lines[0].note, note100)
}, serial)

test('前端：管理端與商家端的輸入檢查（名稱 30／31 字、單價 0／10000／1.5、原因、取餐碼）', ['TC-004-02', 'TC-007-01', 'TC-017-02', 'TC-019-01'], async () => {
  const { checkRequired, checkOptional } = web.adminValidation
  const { checkText, parseIntIn, checkReason, checkPickupCode } = web.merchantValidation
  assert.equal(checkRequired('名'.repeat(30), '名稱', 30), null)
  assert.equal(checkRequired('🍱'.repeat(30), '名稱', 30), null, '以字元計')
  assert.notEqual(checkRequired('名'.repeat(31), '名稱', 30), null)
  assert.notEqual(checkRequired('   ', '名稱', 30), null)
  assert.equal(checkOptional('位'.repeat(100), '位置', 100), null)
  assert.notEqual(checkOptional('位'.repeat(101), '位置', 100), null)
  assert.notEqual(checkText('名'.repeat(51), '名稱', 50), null)
  for (const ok of ['1', '9999', ' 50 ']) assert.equal(parseIntIn(ok, '單價', 1, 9999).ok, true, ok)
  for (const bad of ['0', '10000', '1.5', '-1', 'abc', '']) assert.equal(parseIntIn(bad, '單價', 1, 9999).ok, false, bad)
  assert.equal(checkReason('因'.repeat(100)), null)
  for (const bad of ['', '   ', '因'.repeat(101)]) assert.notEqual(checkReason(bad), null)
  assert.equal(checkPickupCode('0042'), null)
  for (const bad of ['42', '00042', 'abcd', '']) assert.notEqual(checkPickupCode(bad), null)
}, serial)

// ---------------- 前端模組 × 執行中的系統 ----------------

async function shop(products, accepting = true) {
  const m = await merchant({ products, accepting })
  const stu = await student('web')
  browser.reset(stu)
  return { m, stu }
}

test('前端送單：合計等於伺服器算出的合計', ['TC-012-01'], async () => {
  const { m, stu } = await shop([
    { name: '雞腿飯', unitPrice: 95, available: 10 },
    { name: '紅茶', unitPrice: 20, available: 10 },
  ])
  addToCart(stu.accountId, asMerchant(m), m.p('雞腿飯'), 2)
  addToCart(stu.accountId, asMerchant(m), m.p('紅茶'), 3)
  const total = cartTotal(readCart(stu.accountId).lines)
  const out = await submitCart(stu.accountId)
  assert.equal(out.kind, 'created')
  assert.equal(total, 250)
  assert.equal(out.order.total, total)
}, serial)

test('前端送單：商家暫停接單時拿到「商家目前不接單」，識別清除、購物車保留可修改；開啟後再送出使用新識別', ['TC-005-01'], async () => {
  const { m, stu } = await shop([{ name: '雞腿飯', unitPrice: 95, available: 10 }], false)
  addToCart(stu.accountId, asMerchant(m), m.p('雞腿飯'), 1)
  const out = await submitCart(stu.accountId)
  assert.equal(out.kind, 'rejected')
  assert.equal(out.error.code, 'MERCHANT_NOT_ACCEPTING')
  assert.equal(out.error.message, '商家目前不接單')
  assert.equal(readPending(stu.accountId), null, '識別應清除')
  assert.deepEqual(setLineQuantity(stu.accountId, m.p('雞腿飯').id, 2), { ok: true }, '購物車可修改')
  const firstKey = keyOf(browser.posts('/orders')[0])
  assert.equal((await m.api.patch('/merchant/accepting', { accepting: true })).status, 200)
  const again = await submitCart(stu.accountId)
  assert.equal(again.kind, 'created')
  const secondKey = keyOf(browser.posts('/orders')[1])
  assert.notEqual(secondKey, firstKey, '再送出應使用新識別')
  assert.equal(again.order.items[0].quantity, 2)
}, serial)

test('前端送單：收到 PRICE_CHANGED 時回傳新價格；確認後以新價格與新識別送出並成立', ['TC-013-02'], async () => {
  const { m, stu } = await shop([{ name: '牛肉麵', unitPrice: 120, available: 10 }])
  const p = m.p('牛肉麵')
  addToCart(stu.accountId, asMerchant(m), p, 1)
  assert.equal((await m.api.patch(`/merchant/products/${p.id}`, { unitPrice: 130 })).status, 200)
  const out = await submitCart(stu.accountId)
  assert.equal(out.kind, 'price-changed')
  assert.deepEqual(out.products, [{ productId: p.id, name: '牛肉麵', unitPrice: 130 }])
  assert.equal(readPending(stu.accountId), null)
  assert.equal(readCart(stu.accountId).lines[0].unitPrice, 120, '學生確認前購物車不變')
  applyNewPrices(stu.accountId, out.products)
  assert.equal(readCart(stu.accountId).lines[0].unitPrice, 130)
  const ok = await submitCart(stu.accountId)
  assert.equal(ok.kind, 'created')
  assert.equal(ok.order.items[0].unitPrice, 130)
  const [k1, k2] = browser.posts('/orders').map(keyOf)
  assert.notEqual(k2, k1)
  assert.equal(browser.posts('/orders')[1].body.lines[0].expectedUnitPrice, 130)
  assert.equal((await stockOf(m.api))[p.id], 9)
}, serial)

test('前端送單：回應遺失後只查詢原識別、找到原單，不重送；另一個分頁按送出也沿用同一個識別', ['TC-015-03', 'TC-015-04'], async () => {
  const { m, stu } = await shop([{ name: '咖哩飯', unitPrice: 85, available: 10 }])
  const p = m.p('咖哩飯')
  addToCart(stu.accountId, asMerchant(m), p, 2)
  browser.fault('POST', '/orders', 'drop-response')
  await assert.rejects(submitCart(stu.accountId), (e) => e instanceof NetworkError && e.message === NETWORK_ERROR_MESSAGE)
  const pending = readPending(stu.accountId)
  assert.equal(pending?.uncertain, true, '結果待確認')
  assert.ok(readCart(stu.accountId), '購物車保留')
  const created = await merchantOrders(m.api)
  assert.equal(created.length, 1, '伺服器其實已成立訂單')

  // 重新整理頁面：只查詢
  browser.requests = []
  const out = await queryPending(stu.accountId)
  assert.equal(out.kind, 'created')
  assert.equal(out.order.id, created[0].id)
  assert.deepEqual(browser.requests.map((r) => `${r.method} ${r.path}`), [`GET /orders/by-submission/${pending.key}`])
  assert.equal(readPending(stu.accountId), null)
  assert.equal(readCart(stu.accountId), null)

  // 兩個分頁：分頁 1 的結果待確認時，分頁 2 按送出
  addToCart(stu.accountId, asMerchant(m), p, 1)
  browser.fault('POST', '/orders', 'drop-response')
  await assert.rejects(submitCart(stu.accountId), NetworkError)
  const key2 = readPending(stu.accountId).key
  browser.requests = []
  const tab2 = await submitCart(stu.accountId)
  assert.equal(tab2.kind, 'created')
  assert.deepEqual(browser.requests.map((r) => `${r.method} ${r.path}`), ['GET /auth/me', `GET /orders/by-submission/${key2}`], '沿用同一個識別，只查詢')
  assert.equal((await merchantOrders(m.api)).length, 2)
  assert.equal((await stockOf(m.api))[p.id], 7, '兩張訂單各只扣一次')
}, serial)

test('前端送單：查詢得 404 時保留識別不重送；未滿 10 分鐘以原識別與原內容重試；恰滿 10 分鐘只能查詢', ['TC-015-03'], async () => {
  const { m, stu } = await shop([{ name: '飯糰', unitPrice: 35, available: 10 }])
  const p = m.p('飯糰')
  const lines = [{ productId: p.id, quantity: 2, note: '加蛋', expectedName: p.name, expectedUnitPrice: p.unitPrice }]
  const key = randomUUID()
  writeCart(stu.accountId, { merchantId: m.id, merchantName: m.name, lines: [{ productId: p.id, name: p.name, unitPrice: p.unitPrice, quantity: 2, note: '加蛋' }] })
  writePending(stu.accountId, { key, merchantId: m.id, lines, firstSentAt: Date.now() - 60_000, uncertain: true })

  const nf = await queryPending(stu.accountId)
  assert.equal(nf.kind, 'not-found')
  assert.equal(readPending(stu.accountId).key, key, '404：識別保留')
  assert.equal(browser.posts('/orders').length, 0, '查詢不會送單')

  assert.equal(canRetry(readPending(stu.accountId)), true)
  const retried = await retryPending(stu.accountId)
  assert.equal(retried.kind, 'created')
  const post = browser.posts('/orders')[0]
  assert.equal(keyOf(post), key, '以原識別重試')
  assert.deepEqual(post.body, { merchantId: m.id, lines }, '以原內容重試')

  const now = Date.now()
  const expired = { key: randomUUID(), merchantId: m.id, lines, firstSentAt: now - RETRY_WINDOW_MS, uncertain: true }
  assert.equal(canRetry({ ...expired, firstSentAt: now - RETRY_WINDOW_MS + 1 }, now), true, '未滿 10 分鐘')
  assert.equal(canRetry(expired, now), false, '恰滿 10 分鐘')
  writePending(stu.accountId, expired)
  browser.requests = []
  assert.equal((await retryPending(stu.accountId)).kind, 'expired')
  assert.equal(browser.posts('/orders').length, 0, '滿 10 分鐘不重送')
  assert.equal(RETRY_WINDOW_MS, 10 * 60 * 1000)
}, serial)

test('前端送單：結果待確認時重試收到 409（PRICE_CHANGED、暫停接單），保留原識別與內容；放棄後才以新價格與新識別送出，舊識別不再使用', ['TC-015-03'], async () => {
  const { m, stu } = await shop([{ name: '燴飯', unitPrice: 80, available: 10 }])
  const p = m.p('燴飯')
  addToCart(stu.accountId, asMerchant(m), p, 2)
  // 第一次送出沒有到達伺服器，前端無法知道結果
  browser.fault('POST', '/orders', 'offline')
  await assert.rejects(submitCart(stu.accountId), NetworkError)
  const pending = readPending(stu.accountId)
  const cart = readCart(stu.accountId)
  assert.equal(pending.uncertain, true)

  const retryRejected = async (code) => {
    const out = await retryPending(stu.accountId)
    assert.equal(out.kind, 'rejected-uncertain', code)
    assert.equal(out.error.status, 409)
    assert.equal(out.error.code, code)
    assert.deepEqual(readPending(stu.accountId), pending, `${code}：識別與內容不變`)
    assert.deepEqual(readCart(stu.accountId), cart, `${code}：購物車不變`)
  }
  assert.equal((await m.api.patch(`/merchant/products/${p.id}`, { unitPrice: 95 })).status, 200)
  await retryRejected('PRICE_CHANGED')
  assert.equal((await m.api.patch('/merchant/accepting', { accepting: false })).status, 200)
  await retryRejected('MERCHANT_NOT_ACCEPTING')
  assert.equal((await m.api.patch('/merchant/accepting', { accepting: true })).status, 200)
  // 再按送出：只查詢原識別，不產生新的
  assert.equal((await submitCart(stu.accountId)).kind, 'not-found')
  const before = browser.posts('/orders')
  assert.deepEqual(before.map(keyOf), [pending.key, pending.key, pending.key])
  for (const r of before) assert.deepEqual(r.body, { merchantId: m.id, lines: pending.lines }, '每次都送原內容')
  assert.deepEqual(await merchantOrders(m.api), [])

  giveUpPending(stu.accountId)
  assert.equal(readPending(stu.accountId), null)
  assert.deepEqual(readCart(stu.accountId), cart, '放棄後購物車保留')
  assert.deepEqual(setLineQuantity(stu.accountId, p.id, 3), { ok: true }, '放棄後購物車可修改')
  browser.requests = []
  const changed = await submitCart(stu.accountId)
  assert.equal(changed.kind, 'price-changed')
  applyNewPrices(stu.accountId, changed.products)
  const ok = await submitCart(stu.accountId)
  assert.equal(ok.kind, 'created')
  assert.equal(ok.order.total, 285)
  const keys = browser.posts('/orders').map(keyOf)
  assert.equal(new Set([pending.key, ...keys]).size, 3, '放棄後每次送出都用新識別')
  assert.ok(!browser.requests.some((r) => r.path.includes(pending.key) || keyOf(r) === pending.key), '放棄後舊識別不再重送或查詢')
  assert.equal((await merchantOrders(m.api)).length, 1)
  assert.equal((await stockOf(m.api))[p.id], 7)
}, serial)

test('前端送單：連點兩次送出只送出一個 POST /orders，只成立一張訂單、只扣一次', ['TC-015-04'], async () => {
  const { m, stu } = await shop([{ name: '排骨飯', unitPrice: 90, available: 10 }])
  addToCart(stu.accountId, asMerchant(m), m.p('排骨飯'), 1)
  const outs = await Promise.all([submitCart(stu.accountId), submitCart(stu.accountId)])
  assert.equal(browser.posts('/orders').length, 1, '只送出一次')
  assert.ok(outs.some((o) => o.kind === 'created'), JSON.stringify(outs.map((o) => o.kind)))
  assert.equal((await merchantOrders(m.api)).length, 1)
  assert.equal((await stockOf(m.api))[m.p('排骨飯').id], 9)
  assert.equal(readPending(stu.accountId), null)
}, serial)

test('前端 API client：斷線與逾時拋出「連線中斷，結果未確認」；伺服器的錯誤訊息、錯誤碼與 Retry-After 原樣交給畫面', ['TC-N06-01', 'TC-001-03', 'TC-002-05', 'TC-016-03'], async () => {
  browser.reset(new Api())
  assert.equal(NETWORK_ERROR_MESSAGE, '連線中斷，結果未確認')
  assert.equal(DEFAULT_TIMEOUT_MS, 10_000)
  browser.fault('GET', '/merchants', 'offline')
  await assert.rejects(api.get('/merchants'), (e) => e instanceof NetworkError && e.message === NETWORK_ERROR_MESSAGE)
  browser.fault('GET', '/merchants', 'hang')
  const t0 = Date.now()
  await assert.rejects(api.get('/merchants', { timeoutMs: 200 }), (e) => e instanceof NetworkError)
  assert.ok(Date.now() - t0 < 5000, '逾時後應立即放棄')
  assert.ok(Array.isArray(await api.get('/merchants')), '沒有故障時正常回傳')

  // 429：Retry-After
  const email = newEmail('webcode')
  assert.equal(await api.post('/auth/code', { email }), undefined)
  await assert.rejects(api.post('/auth/code', { email }), (e) => {
    assert.ok(e instanceof ApiError)
    assert.equal(e.status, 429)
    assert.equal(e.code, 'RESEND_TOO_SOON')
    assert.ok(e.retryAfterSeconds >= 58 && e.retryAfterSeconds <= 60, `Retry-After ${e.retryAfterSeconds}`)
    return true
  })

  // 409 MERCHANT_HAS_ACCOUNT：訊息就是伺服器的訊息
  const m = await merchant()
  const adm = await admin()
  const body = { email: newEmail('second'), role: 'MERCHANT', merchantId: m.id }
  const raw = await adm.post('/admin/accounts', body)
  browser.reset(adm)
  await assert.rejects(api.post('/admin/accounts', { ...body, email: newEmail('third') }), (e) => {
    assert.equal(e.code, 'MERCHANT_HAS_ACCOUNT')
    assert.equal(e.message, raw.body.message)
    return true
  })

  // 409 ORDER_STATE_CHANGED
  const shopM = await merchant({ products: [{ name: '便當', unitPrice: 90, available: 5 }] })
  const stu = await student('webstate')
  const o = await order(stu, shopM.id, [line(shopM.p('便當'))])
  assert.equal((await act(shopM.api, o.id, 'accept', 'PENDING_ACCEPTANCE')).status, 200)
  browser.reset(shopM.api)
  await assert.rejects(api.post(`/merchant/orders/${o.id}/accept`, { expectedStatus: 'PENDING_ACCEPTANCE' }), (e) => {
    assert.equal(e.status, 409)
    assert.equal(e.message, '訂單狀態已改變')
    assert.deepEqual(e.details, { status: 'PREPARING' })
    return true
  })
}, serial)
