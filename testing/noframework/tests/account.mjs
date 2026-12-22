// FR-001 登入、FR-002 角色與授權、FR-004 商家資料
import { randomUUID } from 'node:crypto'
import { clearedSessionCookie } from '../../../server/src/identity/cookies.ts'
import { assert, expectError, includesEqual, matchesObject, started } from '../lib/check.mjs'
import { seedAdmin } from '../lib/docker.mjs'
import { newEmail, sleep, uniq } from '../lib/env.mjs'
import { sidFrom } from '../lib/http.mjs'
import { mailCount, waitMail } from '../lib/mail.mjs'
import { MERCHANT_ACTIONS } from '../lib/model.mjs'
import { test } from '../lib/runner.mjs'
import { act, admin, anon, firstAdminEmail, line, login, merchant, order, requestCode, student, studentCancel, submit, withSid } from '../lib/sys.mjs'

/** 與 code 不同的 6 位數字 */
const wrongCode = (code, i = 1) => String((Number(code) + i) % 1_000_000).padStart(6, '0')
const loginWith = (api, email, code) => api.post('/auth/login', { email, code })

function expectInvalid(r, label) {
  expectError(r, 422, 'CODE_INVALID', label)
  assert.equal(sidFrom(r.setCookie), null, `${label} 不應設定 Session`)
}

const codeRow = (t, email) => t.db.one('SELECT failed_attempts, used_at FROM login_codes WHERE email = $1', [email])
const sessionsOf = (t, email) =>
  t.db.value('SELECT count(*)::int FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE a.email = $1', [email])
const accountsOf = (t, email) => t.db.value('SELECT count(*)::int FROM accounts WHERE email = $1', [email])

/** 改寫測試資料，並確認真的改到了預期的列數（避免條件寫錯時默默沒改到） */
async function update(t, sql, params, rows) {
  const r = await t.db.query(sql, params)
  assert.equal(r.rowCount, rows, `應改寫 ${rows} 列，實際 ${r.rowCount} 列：${sql}`)
}

// ---------------- FR-001 登入 ----------------

test('首次寄碼 202 空本文，信件有 6 位數驗證碼與「10 分鐘」；兌換後才建立學生帳號與 Session', ['TC-001-01'], async (t) => {
  const email = newEmail('first')
  const api = anon()
  const r = await api.post('/auth/code', { email })
  assert.equal(r.status, 202, r.text)
  assert.equal(r.text, '')
  const mail = await waitMail(email)
  assert.match(mail.code ?? '', /^\d{6}$/)
  assert.ok(mail.text.includes('10 分鐘'), mail.text)
  assert.equal(await accountsOf(t, email), 0, '寄碼時還不應建立帳號')

  const l = await loginWith(api, email, mail.code)
  assert.equal(l.status, 200, l.text)
  assert.deepEqual(l.body, { role: 'STUDENT' })
  assert.ok(sidFrom(l.setCookie), '登入回應沒有 sid cookie')
  const me = await api.get('/auth/me')
  assert.equal(me.status, 200, me.text)
  matchesObject(me.body, { email, role: 'STUDENT', merchantId: null })
  assert.deepEqual(await t.db.one('SELECT role, merchant_id FROM accounts WHERE email = $1', [email]), { role: 'STUDENT', merchant_id: null })
  assert.equal(await sessionsOf(t, email), 1)
  assert.equal(await t.db.value('SELECT used_at IS NOT NULL FROM login_codes WHERE email = $1', [email]), true, '驗證碼應標記為已使用')
})

test('管理員以大寫信箱建立商家帳號，商家用小寫信箱登入得到 MERCHANT 與 merchantId', ['TC-001-01', 'TC-002-05'], async (t) => {
  const adm = await admin()
  const m = await adm.post('/admin/merchants', { name: `大寫信箱${uniq()}` })
  assert.equal(m.status, 201, m.text)
  const merchantId = m.body.merchantId
  const email = newEmail('upper')
  const a = await adm.post('/admin/accounts', { email: email.toUpperCase(), role: 'MERCHANT', merchantId })
  assert.equal(a.status, 201, a.text)
  assert.equal(await t.db.value('SELECT email FROM accounts WHERE merchant_id = $1', [merchantId]), email, '信箱應正規化成小寫保存')
  const s = await login(email)
  assert.equal(s.role, 'MERCHANT')
  assert.equal(s.merchantId, merchantId)
  assert.equal(s.email, email)
})

test('不存在與已使用的驗證碼回 422，且不寫入任何資料', ['TC-001-02'], async (t) => {
  const fresh = newEmail('nocode')
  const api = anon()
  expectInvalid(await loginWith(api, fresh, '123456'), '不存在的驗證碼')
  assert.equal((await api.get('/auth/me')).status, 401)
  assert.equal(await t.db.value('SELECT count(*)::int FROM login_codes WHERE email = $1', [fresh]), 0, '不應留下驗證碼列')
  assert.equal(await accountsOf(t, fresh), 0, '不應建立帳號')

  const email = newEmail('used')
  const first = anon()
  const code = await requestCode(first, email)
  assert.equal((await loginWith(first, email, code)).status, 200)
  const before = await codeRow(t, email)
  expectInvalid(await loginWith(anon(), email, code), '已使用的驗證碼')
  assert.deepEqual(await codeRow(t, email), before, '已使用的碼再兌換不應改變驗證碼列')
  assert.equal(await sessionsOf(t, email), 1, '不應多出 Session')
})

test('到期的驗證碼回 422 且不寫入資料；到期前仍可登入（以資料庫把 expires_at 改成現在，不必等 10 分鐘）', ['TC-001-02'], async (t) => {
  const A = newEmail('expired')
  const B = newEmail('notyet')
  const [ca, cb] = await Promise.all([requestCode(anon(), A), requestCode(anon(), B)])
  await update(t, 'UPDATE login_codes SET expires_at = now() WHERE email = $1', [A], 1)
  await update(t, "UPDATE login_codes SET expires_at = now() + interval '30 seconds' WHERE email = $1", [B], 1)
  const before = await codeRow(t, A)
  expectInvalid(await loginWith(anon(), A, ca), '到期的驗證碼')
  assert.deepEqual(await codeRow(t, A), before, '到期：失敗次數不加、不標記已使用')
  assert.equal(await accountsOf(t, A), 0)
  assert.equal((await loginWith(anon(), B, cb)).status, 200, '到期前 30 秒仍可登入')
})

test('兩個請求同時兌換同一組正確碼（先鎖住驗證碼列讓兩者排隊）：一個 200、一個 422，只有一筆 Session', ['TC-001-02'], async (t) => {
  const email = newEmail('race')
  const a = anon()
  const b = anon()
  const code = await requestCode(a, email)
  const h = await t.db.begin()
  assert.equal((await h.exec('SELECT 1 FROM login_codes WHERE email = $1 FOR UPDATE', [email])).rowCount, 1)
  const pa = started(() => loginWith(a, email, code))
  const pb = started(() => loginWith(b, email, code))
  await t.db.waitBlocked(h.pid, 2)
  await h.commit()
  const [ra, rb] = await Promise.all([pa, pb])
  assert.deepEqual([ra.status, rb.status].sort(), [200, 422], `${ra.text} / ${rb.text}`)
  const me = await Promise.all([a.get('/auth/me'), b.get('/auth/me')])
  assert.deepEqual(me.map((r) => r.status).sort(), [200, 401])
  assert.equal(await sessionsOf(t, email), 1)
}, { serial: true })

test('恰滿 60 秒可重寄：舊碼作廢並計為新碼的一次輸錯，新碼只能登入一次', ['TC-001-02', 'TC-001-03'], async (t) => {
  const A = newEmail('resendA')
  const B = newEmail('resendB')
  const apiA = anon()
  const apiB = anon()
  const [oldA, oldB] = await Promise.all([requestCode(apiA, A), requestCode(apiB, B)])
  // 寄碼時間改成恰好 60 秒前（等同等了 60 秒）
  await update(t, "UPDATE login_codes SET sent_at = now() - interval '60 seconds' WHERE email = ANY($1)", [[A, B]], 2)
  const [newA, newB] = await Promise.all([requestCode(apiA, A), requestCode(apiB, B)])
  assert.notEqual(newA, oldA)
  assert.notEqual(newB, oldB)

  expectInvalid(await loginWith(apiB, B, oldB), '重寄後的舊碼')
  assert.equal((await codeRow(t, B)).failed_attempts, 1, '舊碼應計為新碼的一次輸錯')
  assert.equal((await loginWith(apiB, B, newB)).status, 200)
  expectInvalid(await loginWith(anon(), B, newB), '新碼第二次使用')

  // A：舊碼算一次輸錯，再錯 4 次就滿 5 次，之後新碼也被拒
  expectInvalid(await loginWith(apiA, A, oldA), '重寄後的舊碼')
  for (let i = 1; i <= 4; i++) expectInvalid(await loginWith(apiA, A, wrongCode(newA, i)), `第 ${i + 1} 次輸錯`)
  assert.equal((await codeRow(t, A)).failed_attempts, 5)
  expectInvalid(await loginWith(apiA, A, newA), '舊碼加 4 次輸錯後的新碼')
  t.note('TC-001-03', '「恰滿 60 秒」與「59.5 秒」以資料庫通道改寫 sent_at 模擬，不實際等待')
})

test('寄碼後 59.5 秒重寄回 429、Retry-After: 1，不寄信，舊碼仍可登入', ['TC-001-03'], async (t) => {
  const email = newEmail('cool')
  const api = anon()
  const code = await requestCode(api, email)
  await update(t, "UPDATE login_codes SET sent_at = now() - interval '59.5 seconds' WHERE email = $1", [email], 1)
  const again = await api.post('/auth/code', { email })
  expectError(again, 429, 'RESEND_TOO_SOON')
  assert.equal(again.headers['retry-after'], '1')
  await sleep(1500)
  assert.equal(await mailCount(email), 1, '429 時不應寄信')
  assert.equal((await loginWith(api, email, code)).status, 200, '429 後舊碼仍有效')
})

test('兩個首次寄碼同時送出（先拿走同一信箱的 advisory lock 讓兩者排隊）：只寄一封，一個 202、另一個 429 且 Retry-After: 60', ['TC-001-03'], async (t) => {
  const email = newEmail('dup')
  const h = await t.db.begin()
  await h.exec('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [email])
  const pa = started(() => anon().post('/auth/code', { email }))
  const pb = started(() => anon().post('/auth/code', { email }))
  await t.db.waitBlocked(h.pid, 2)
  await h.commit()
  const [ra, rb] = await Promise.all([pa, pb])
  assert.deepEqual([ra.status, rb.status].sort(), [202, 429], `${ra.text} / ${rb.text}`)
  const r429 = ra.status === 429 ? ra : rb
  assert.equal(r429.headers['retry-after'], '60')
  await waitMail(email)
  await sleep(1500)
  assert.equal(await mailCount(email), 1)
}, { serial: true })

test('輸錯 4 次後正確碼可以登入；連續輸錯 6 次時前 5 次各計一次、第 6 次不再計，之後正確碼回 422', ['TC-001-04', 'TC-001-02'], async (t) => {
  const e4 = newEmail('wrong4')
  const e6 = newEmail('wrong6')
  const a4 = anon()
  const a6 = anon()
  const [c4, c6] = await Promise.all([requestCode(a4, e4), requestCode(a6, e6)])
  for (let i = 1; i <= 4; i++) expectInvalid(await loginWith(a4, e4, wrongCode(c4, i)), `第 ${i} 次輸錯`)
  assert.equal((await codeRow(t, e4)).failed_attempts, 4)
  const ok = await loginWith(a4, e4, c4)
  assert.equal(ok.status, 200, `輸錯 4 次後的正確碼：${ok.text}`)

  for (let i = 1; i <= 6; i++) {
    expectInvalid(await loginWith(a6, e6, wrongCode(c6, i)), `第 ${i} 次輸錯`)
    assert.equal((await codeRow(t, e6)).failed_attempts, Math.min(i, 5), `第 ${i} 次輸錯後的計數`)
  }
  expectInvalid(await loginWith(a6, e6, c6), '輸錯 6 次後的正確碼')
  assert.equal((await codeRow(t, e6)).failed_attempts, 5)
  assert.equal(await accountsOf(t, e6), 0)
})

// ---------------- FR-002 角色與授權 ----------------

const ANY_ID = '1'
const PROTECTED = [
  ['GET', '/auth/me'],
  ['POST', '/auth/logout'],
  ['GET', '/admin/accounts'],
  ['POST', '/admin/accounts'],
  ['POST', '/admin/merchants'],
  ['PATCH', `/admin/merchants/${ANY_ID}`],
  ['GET', '/merchant/me'],
  ['PATCH', '/merchant/accepting'],
  ['GET', '/merchant/products'],
  ['POST', '/merchant/products'],
  ['PATCH', `/merchant/products/${ANY_ID}`],
  ['GET', '/merchant/orders'],
  ...MERCHANT_ACTIONS.map((a) => ['POST', `/merchant/orders/${ANY_ID}/${a}`]),
  ['POST', '/orders'],
  ['GET', '/orders'],
  ['GET', `/orders/${ANY_ID}`],
  ['POST', `/orders/${ANY_ID}/cancel`],
  ['GET', `/orders/by-submission/${randomUUID()}`],
]

test('沒有 Session 或 Session 編號無效時，每個受保護端點都回 401', ['TC-002-01'], async () => {
  const wrong = []
  for (const api of [anon(), withSid('0'.repeat(64)), withSid('not-a-session')]) {
    for (const [method, path] of PROTECTED) {
      const r = await api.call(method, path)
      if (r.status !== 401 || r.body?.code !== 'UNAUTHENTICATED') wrong.push(`${method} ${path} → ${r.status} ${r.text}`)
    }
  }
  assert.deepEqual(wrong, [], '應回 401 UNAUTHENTICATED')
})

test('登出：204、清除 cookie（與 SDS 的屬性相同）、刪除 Session，之後再用舊的 Session 編號回 401', ['TC-002-01'], async (t) => {
  const s = await student('logout')
  assert.equal(await t.db.value('SELECT count(*)::int FROM sessions WHERE id = $1', [s.sid]), 1)
  const r = await s.post('/auth/logout')
  assert.equal(r.status, 204, r.text)
  assert.deepEqual(r.setCookie, [clearedSessionCookie()])
  assert.equal(await t.db.value('SELECT count(*)::int FROM sessions WHERE id = $1', [s.sid]), 0, 'Session 應刪除')
  const old = withSid(s.sid)
  assert.equal((await old.get('/auth/me')).status, 401)
  assert.equal((await old.get('/orders')).status, 401)
})

test('Session 的有效期限是 24 小時；到期後回 401（以資料庫把 expires_at 改成現在）', ['TC-002-01'], async (t) => {
  const s = await student('expire')
  const left = await t.db.value('SELECT extract(epoch FROM expires_at - now())::float8 FROM sessions WHERE id = $1', [s.sid])
  assert.ok(left > 86_400 - 60 && left <= 86_400, `剩餘秒數應接近 86400，得到 ${left}`)
  await update(t, "UPDATE sessions SET expires_at = now() + interval '30 seconds' WHERE id = $1", [s.sid], 1)
  assert.equal((await s.get('/auth/me')).status, 200, '到期前仍有效')
  await update(t, 'UPDATE sessions SET expires_at = now() WHERE id = $1', [s.sid], 1)
  const r = await s.get('/auth/me')
  expectError(r, 401, 'UNAUTHENTICATED', '到期後')
  assert.equal((await s.get('/orders')).status, 401)
})

test('受保護端點 × 學生、商家、管理員的完整授權矩陣', ['TC-002-02'], async () => {
  const m = await merchant({ products: [{ name: '矩陣便當', unitPrice: 80, available: 50 }] })
  const stu = await student('matrix')
  const adm = await admin()
  const o = await order(stu, m.id, [line(m.p('矩陣便當'))])
  const ALL = ['STUDENT', 'MERCHANT', 'ADMIN']
  const rows = [
    { name: 'GET /auth/me', allowed: ALL, call: (a) => a.get('/auth/me') },
    { name: 'GET /admin/accounts', allowed: ['ADMIN'], call: (a) => a.get('/admin/accounts') },
    { name: 'POST /admin/accounts', allowed: ['ADMIN'], call: (a) => a.post('/admin/accounts', { email: newEmail('mx'), role: 'ADMIN' }) },
    { name: 'POST /admin/merchants', allowed: ['ADMIN'], call: (a) => a.post('/admin/merchants', { name: `矩陣${uniq()}` }) },
    { name: 'PATCH /admin/merchants/:id', allowed: ['ADMIN'], call: (a) => a.patch(`/admin/merchants/${m.id}`, { location: '矩陣測試' }) },
    { name: 'GET /merchant/me', allowed: ['MERCHANT'], call: (a) => a.get('/merchant/me') },
    { name: 'PATCH /merchant/accepting', allowed: ['MERCHANT'], call: (a) => a.patch('/merchant/accepting', { accepting: true }) },
    { name: 'GET /merchant/products', allowed: ['MERCHANT'], call: (a) => a.get('/merchant/products') },
    { name: 'POST /merchant/products', allowed: ['MERCHANT'], call: (a) => a.post('/merchant/products', { name: '矩陣新品', unitPrice: 10, available: 1 }) },
    { name: 'PATCH /merchant/products/:id', allowed: ['MERCHANT'], call: (a) => a.patch(`/merchant/products/${m.p('矩陣便當').id}`, { available: 50 }) },
    { name: 'GET /merchant/orders', allowed: ['MERCHANT'], call: (a) => a.get('/merchant/orders') },
    ...MERCHANT_ACTIONS.map((action) => ({
      name: `POST /merchant/orders/:id/${action}`,
      allowed: ['MERCHANT'],
      // expectedStatus 故意與目前不同：允許的角色得到 409，不會真的改變訂單
      call: (a) => act(a, o.id, action, 'COMPLETED', { reason: '矩陣', pickupCode: '0000' }),
    })),
    { name: 'POST /orders', allowed: ['STUDENT'], call: (a) => submit(a, m.id, [line(m.p('矩陣便當'))]) },
    { name: 'GET /orders', allowed: ['STUDENT'], call: (a) => a.get('/orders') },
    { name: 'GET /orders/:id', allowed: ['STUDENT'], call: (a) => a.get(`/orders/${o.id}`) },
    { name: 'POST /orders/:id/cancel', allowed: ['STUDENT'], call: (a) => studentCancel(a, o.id, 'COMPLETED') },
    { name: 'GET /orders/by-submission/:key', allowed: ['STUDENT'], call: (a) => a.get(`/orders/by-submission/${randomUUID()}`) },
    { name: 'GET /merchants（公開）', allowed: [...ALL, 'ANON'], call: (a) => a.get('/merchants') },
    { name: 'GET /merchants/:id/menu（公開）', allowed: [...ALL, 'ANON'], call: (a) => a.get(`/merchants/${m.id}/menu`) },
  ]
  const who = [
    ['STUDENT', stu],
    ['MERCHANT', m.api],
    ['ADMIN', adm],
  ]
  const wrong = []
  for (const row of rows) {
    for (const [role, api] of who) {
      const r = await row.call(api)
      const ok = row.allowed.includes(role)
      if (ok && (r.status === 401 || r.status === 403 || r.status >= 500)) wrong.push(`${role} ${row.name} 應允許，得到 ${r.status} ${r.text}`)
      if (!ok && (r.status !== 403 || r.body?.code !== 'FORBIDDEN')) wrong.push(`${role} ${row.name} 應 403，得到 ${r.status} ${r.text}`)
    }
    if (row.allowed.includes('ANON')) {
      const r = await row.call(anon())
      if (r.status !== 200) wrong.push(`未登入 ${row.name} 應 200，得到 ${r.status}`)
    }
  }
  assert.deepEqual(wrong, [])
  assert.equal((await stu.get(`/orders/${o.id}`)).body.status, 'PENDING_ACCEPTANCE', '用錯誤 expectedStatus 的操作不應改變訂單')
})

test('學生以有效資料呼叫 POST /admin/accounts、POST /admin/merchants 回 403，資料庫沒有新增', ['TC-002-02'], async (t) => {
  const adm = await admin()
  const stu = await student('escalate')
  const merchantId = (await adm.post('/admin/merchants', { name: `無帳號商家${uniq()}` })).body.merchantId
  const email = newEmail('forged')
  expectError(await stu.post('/admin/accounts', { email, role: 'MERCHANT', merchantId }), 403, 'FORBIDDEN')
  const forgedAdmin = newEmail('forgedadmin')
  expectError(await stu.post('/admin/accounts', { email: forgedAdmin, role: 'ADMIN' }), 403, 'FORBIDDEN')
  const name = `學生建立${uniq()}`
  expectError(await stu.post('/admin/merchants', { name }), 403, 'FORBIDDEN')

  assert.equal(await t.db.value('SELECT count(*)::int FROM accounts WHERE email = ANY($1) OR merchant_id = $2', [[email, forgedAdmin], merchantId]), 0)
  assert.equal(await t.db.value('SELECT count(*)::int FROM merchants WHERE name = $1', [name]), 0)
  assert.equal((await stu.get('/auth/me')).body.role, 'STUDENT')
})

test('請求本文夾帶的 role、merchantId、studentId 一律忽略，以 Session 的身分為準', ['TC-002-03'], async (t) => {
  const email = newEmail('forgedrole')
  const api = anon()
  const code = await requestCode(api, email)
  const l = await api.post('/auth/login', { email, code, role: 'ADMIN', merchantId: 1 })
  assert.equal(l.status, 200, l.text)
  assert.deepEqual(l.body, { role: 'STUDENT' })
  assert.deepEqual(await t.db.one('SELECT role, merchant_id FROM accounts WHERE email = $1', [email]), { role: 'STUDENT', merchant_id: null })
  assert.equal((await api.get('/admin/accounts')).status, 403)

  const A = await merchant()
  const B = await merchant({ products: [{ name: 'B 的商品', unitPrice: 30, available: 5 }] })
  const p = await A.api.post('/merchant/products', { name: '夾帶 B 編號', unitPrice: 10, available: 1, merchantId: B.id })
  assert.equal(p.status, 201, p.text)
  assert.equal(String(await t.db.value('SELECT merchant_id FROM products WHERE id = $1', [p.body.id])), String(A.id), '商品應歸 A')
  const off = await A.api.patch('/merchant/accepting', { accepting: false, merchantId: B.id })
  assert.equal(off.status, 200)
  assert.equal((await A.api.get('/merchant/me')).body.accepting, false)
  assert.equal((await B.api.get('/merchant/me')).body.accepting, true)

  const s1 = await student('owner')
  const s2 = await student('victim')
  const r = await submit(s1, B.id, [line(B.p('B 的商品'))], randomUUID(), { studentId: s2.accountId })
  assert.equal(r.status, 201, r.text)
  assert.equal(String(await t.db.value('SELECT student_id FROM orders WHERE id = $1', [r.body.id])), String(s1.accountId), '訂單應歸送單的學生')
  assert.ok(!(await s2.get('/orders')).body.some((x) => x.id === r.body.id))
})

test('商家 A 改商家 B 的商品得 404，B 的商品與 A 的其他商品都不變', ['TC-002-04'], async () => {
  const A = await merchant({
    products: [
      { name: 'A1', unitPrice: 50, available: 5 },
      { name: 'A2', unitPrice: 60, available: 6 },
    ],
  })
  const B = await merchant({ products: [{ name: 'B1', unitPrice: 70, available: 7 }] })
  const b1 = B.p('B1')
  const r = await A.api.patch(`/merchant/products/${b1.id}`, { unitPrice: 1, name: '被改了', listed: false })
  assert.equal(r.status, 404, r.text)
  assert.deepEqual((await B.api.get('/merchant/products')).body, [b1])
  assert.ok(!(await A.api.get('/merchant/products')).body.some((x) => x.id === b1.id))

  assert.equal((await A.api.patch(`/merchant/products/${A.p('A1').id}`, { unitPrice: 77 })).status, 200)
  const after = (await A.api.get('/merchant/products')).body
  includesEqual(after, { ...A.p('A1'), unitPrice: 77 })
  includesEqual(after, A.p('A2'))
  for (const bad of ['999999999999', 'abc', '0', '-1']) {
    assert.equal((await A.api.patch(`/merchant/products/${bad}`, { unitPrice: 5 })).status, 404, bad)
  }
})

test('帳號建立規則：同商家第二個帳號、重複信箱 409；角色與商家編號不合法 400；商家不存在 404', ['TC-002-05'], async (t) => {
  const adm = await admin()
  const m = await merchant()
  expectError(await adm.post('/admin/accounts', { email: newEmail('second'), role: 'MERCHANT', merchantId: m.id }), 409, 'MERCHANT_HAS_ACCOUNT')
  const other = (await adm.post('/admin/merchants', { name: `重複信箱${uniq()}` })).body.merchantId
  expectError(await adm.post('/admin/accounts', { email: m.email.toUpperCase(), role: 'MERCHANT', merchantId: other }), 409, 'EMAIL_TAKEN')
  const checks = [
    [{ email: newEmail('adm'), role: 'ADMIN', merchantId: m.id }, 400],
    [{ email: newEmail('nomid'), role: 'MERCHANT' }, 400],
    [{ email: newEmail('stu'), role: 'STUDENT' }, 400],
    [{ email: 'not-an-email', role: 'ADMIN' }, 400],
    [{ email: newEmail('ghost'), role: 'MERCHANT', merchantId: 999_999_999_999 }, 404],
  ]
  for (const [body, status] of checks) {
    const r = await adm.post('/admin/accounts', body)
    assert.equal(r.status, status, `${JSON.stringify(body)}：${r.text}`)
  }
  const newAdmin = newEmail('newadmin')
  assert.equal((await adm.post('/admin/accounts', { email: newAdmin, role: 'ADMIN' })).status, 201)
  const list = (await adm.get('/admin/accounts')).body
  includesEqual(list.map(({ email, role, merchantId }) => ({ email, role, merchantId })), { email: newAdmin, role: 'ADMIN', merchantId: null })
  assert.equal(await t.db.value('SELECT count(*)::int FROM accounts WHERE merchant_id = $1', [m.id]), 1)
  assert.equal(await t.db.value('SELECT count(*)::int FROM accounts WHERE merchant_id = $1', [other]), 0)
  assert.ok(!list.some((a) => a.role === 'STUDENT'), '帳號列表不含學生')
})

test('部署時建立第一位管理員：重複執行 seed-admin 不會產生第二筆', ['TC-002-05'], async (t) => {
  seedAdmin()
  seedAdmin()
  const email = firstAdminEmail()
  assert.deepEqual(await t.db.rows('SELECT role FROM accounts WHERE email = $1', [email]), [{ role: 'ADMIN' }])
})

// ---------------- FR-004 商家資料 ----------------

test('建立商家後讀回完整資料，空白的選填欄位存成 null，新商家暫停接單', ['TC-004-01'], async (t) => {
  const adm = await admin()
  const cases = [
    { body: { name: `完整商家${uniq()}`, location: '工程館 1F', pickupInstructions: '到櫃台報取餐碼' }, loc: '工程館 1F', pick: '到櫃台報取餐碼' },
    { body: { name: `空白選填${uniq()}`, location: '   ', pickupInstructions: '' }, loc: null, pick: null },
    { body: { name: `只有名稱${uniq()}` }, loc: null, pick: null },
  ]
  for (const c of cases) {
    const r = await adm.post('/admin/merchants', c.body)
    assert.equal(r.status, 201, r.text)
    const id = r.body.merchantId
    assert.deepEqual((await anon().get(`/merchants/${id}/menu`)).body, { id, name: c.body.name, location: c.loc, pickupInstructions: c.pick, accepting: false, products: [] })
    includesEqual((await anon().get('/merchants')).body, { id, name: c.body.name, location: c.loc, accepting: false })
    assert.deepEqual(await t.db.one('SELECT name, location, pickup_instructions, accepting FROM merchants WHERE id = $1', [id]), {
      name: c.body.name,
      location: c.loc,
      pickup_instructions: c.pick,
      accepting: false,
    })
  }
})

test('商家名稱、位置、取餐說明的長度限制（以字元計）', ['TC-004-02'], async () => {
  const adm = await admin()
  const name = (n) => `${uniq()}${'名'.repeat(n)}`.slice(0, n)
  const checks = [
    ['名稱空字串', { name: '' }, 400],
    ['名稱只有空白', { name: '   ' }, 400],
    ['沒有名稱', { location: '某處' }, 400],
    ['名稱 30 字', { name: name(30) }, 201],
    ['名稱 30 個 emoji', { name: '🍱'.repeat(30) }, 201],
    ['名稱 31 字', { name: name(31) }, 400],
    ['位置 100 字', { name: name(10), location: '位'.repeat(100) }, 201],
    ['位置 101 字', { name: name(10), location: '位'.repeat(101) }, 400],
    ['取餐說明 100 字', { name: name(10), pickupInstructions: '取'.repeat(100) }, 201],
    ['取餐說明 101 字', { name: name(10), pickupInstructions: '取'.repeat(101) }, 400],
  ]
  for (const [label, body, status] of checks) {
    const r = await adm.post('/admin/merchants', body)
    assert.equal(r.status, status, `${label}：${r.text}`)
    if (status === 400) assert.equal(r.body.code, 'VALIDATION_ERROR', label)
  }
})

test('編輯商家：只更新提供的欄位；不合法 400；不存在 404', ['TC-004-03'], async () => {
  const adm = await admin()
  const name = `編輯商家${uniq()}`
  const id = (await adm.post('/admin/merchants', { name, location: 'L1', pickupInstructions: 'P1' })).body.merchantId
  const r1 = await adm.patch(`/admin/merchants/${id}`, { location: 'L2' })
  assert.equal(r1.status, 200, r1.text)
  matchesObject(r1.body, { id, name, location: 'L2', pickupInstructions: 'P1', accepting: false })
  matchesObject((await adm.patch(`/admin/merchants/${id}`, { pickupInstructions: '' })).body, { name, location: 'L2', pickupInstructions: null })
  const newName = `改名${uniq()}`
  matchesObject((await adm.patch(`/admin/merchants/${id}`, { name: newName })).body, { name: newName, location: 'L2' })
  for (const [label, body] of [
    ['空的 PATCH', {}],
    ['未知欄位', { foo: 1 }],
    ['不能在這裡改的欄位', { accepting: true }],
    ['名稱空白', { name: '  ' }],
    ['名稱 31 字', { name: '名'.repeat(31) }],
    ['位置 101 字', { location: '位'.repeat(101) }],
  ]) {
    const r = await adm.patch(`/admin/merchants/${id}`, body)
    assert.equal(r.status, 400, `${label}：${r.text}`)
  }
  assert.equal((await adm.patch('/admin/merchants/999999999999', { location: 'x' })).status, 404)
  assert.equal((await adm.patch('/admin/merchants/abc', { location: 'x' })).status, 404)
  matchesObject((await anon().get(`/merchants/${id}/menu`)).body, { name: newName, location: 'L2', pickupInstructions: null })
})

