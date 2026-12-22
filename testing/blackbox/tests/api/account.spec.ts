import { randomUUID } from 'node:crypto'
import { seedAdmin } from '../../lib/docker'
import { SLOW, newEmail, runInfo, sleep, uniq } from '../../lib/env'
import { expect, tc, test } from '../../lib/fixtures'
import type { Api, Res } from '../../lib/http'
import { mailCount, waitCode, waitMail } from '../../lib/mail'
import { act, line, order, studentCancel, submit } from '../../lib/orders'
import { MERCHANT_ACTIONS } from '../../lib/model'
import { sidFrom } from '../../lib/sys'

/** 與 code 不同的 6 位數字 */
const wrongCode = (code: string, i = 1) => String((Number(code) + i) % 1_000_000).padStart(6, '0')
const login = (api: Api, email: string, code: string) => api.post('/auth/login', { email, code })

function expectInvalid(r: Res, label: string): void {
  expect(r.status, `${label}：${r.text}`).toBe(422)
  expect(r.body?.code, label).toBe('CODE_INVALID')
  expect(sidFrom(r.setCookie), `${label} 不應設定 Session`).toBeNull()
}

// ---------------- FR-001 登入 ----------------

test('首次寄碼 202 空本文，信件有 6 位數驗證碼與 10 分鐘；兌換後建立學生帳號與 Session', tc('TC-001-01'), async ({ sys }) => {
  const email = newEmail('first')
  const api = await sys.anon()
  const r = await api.post('/auth/code', { email })
  expect(r.status, r.text).toBe(202)
  expect(r.text).toBe('')
  const mail = await waitMail(email)
  expect(mail.code).toMatch(/^\d{6}$/)
  expect(mail.text).toContain('10 分鐘')

  const l = await login(api, email, mail.code as string)
  expect(l.status, l.text).toBe(200)
  expect(l.body).toEqual({ role: 'STUDENT' })
  expect(sidFrom(l.setCookie)).toBeTruthy()
  const me = await api.get('/auth/me')
  expect(me.status).toBe(200)
  expect(me.body).toMatchObject({ email, role: 'STUDENT', merchantId: null })
})

test('管理員以大寫信箱建立商家帳號，商家用小寫信箱登入得到 MERCHANT 與 merchantId', tc('TC-001-01', 'TC-002-05'), async ({ sys }) => {
  const admin = await sys.admin()
  const m = await admin.post('/admin/merchants', { name: `大寫信箱${uniq()}` })
  expect(m.status, m.text).toBe(201)
  const merchantId = m.body.merchantId as number
  const email = newEmail('upper')
  const a = await admin.post('/admin/accounts', { email: email.toUpperCase(), role: 'MERCHANT', merchantId })
  expect(a.status, a.text).toBe(201)
  const s = await sys.login(email)
  expect(s.role).toBe('MERCHANT')
  expect(s.merchantId).toBe(merchantId)
  expect(s.email).toBe(email)
})

test('不存在與已使用的驗證碼回 422，且不寫入資料', tc('TC-001-02'), async ({ sys }) => {
  // 從未寄碼的信箱
  const fresh = newEmail('nocode')
  const api = await sys.anon()
  expectInvalid(await login(api, fresh, '123456'), '不存在的驗證碼')
  expect((await api.get('/auth/me')).status).toBe(401)
  // 沒有寫入資料：這個信箱仍可立刻寄碼（沒有留下驗證碼與 60 秒冷卻），也沒有建立帳號
  expect((await api.post('/auth/code', { email: fresh })).status).toBe(202)
  const accounts = await (await sys.admin()).get('/admin/accounts')
  expect((accounts.body as Array<{ email: string }>).some((x) => x.email === fresh)).toBe(false)

  // 已使用
  const email = newEmail('used')
  const first = await sys.anon()
  const code = await sys.requestCode(first, email)
  expect((await login(first, email, code)).status).toBe(200)
  expectInvalid(await login(await sys.anon(), email, code), '已使用的驗證碼')
  expect((await first.get('/auth/me')).status, '第一次登入的 Session 不受影響').toBe(200)
})

test('兩個請求同時兌換同一組正確碼：一個 200、一個 422，只有一個 Session 有效', tc('TC-001-02'), async ({ sys }) => {
  const email = newEmail('race')
  const a = await sys.anon()
  const b = await sys.anon()
  const code = await sys.requestCode(a, email)
  const [ra, rb] = await Promise.all([login(a, email, code), login(b, email, code)])
  expect([ra.status, rb.status].sort()).toEqual([200, 422])
  const me = await Promise.all([a.get('/auth/me'), b.get('/auth/me')])
  expect(me.map((r) => r.status).sort()).toEqual([200, 401])
})

test('恰滿 60 秒可重寄：舊碼作廢並計為新碼的一次輸錯，新碼只能登入一次', tc('TC-001-02', 'TC-001-03'), async ({ sys }) => {
  test.setTimeout(150_000)
  const A = newEmail('resendA')
  const B = newEmail('resendB')
  const apiA = await sys.anon()
  const apiB = await sys.anon()
  const [oldA, oldB] = await Promise.all([sys.requestCode(apiA, A), sys.requestCode(apiB, B)])
  // 兩封信都已寄出（伺服器的 sent_at 在此之前），再等 60.5 秒
  await sleep(60_500)
  const [newA, newB] = await Promise.all([sys.requestCode(apiA, A), sys.requestCode(apiB, B)])
  expect(newA).not.toBe(oldA)
  expect(newB).not.toBe(oldB)

  // B：舊碼不能用；新碼可以登入一次
  expectInvalid(await login(apiB, B, oldB), '重寄後的舊碼')
  expect((await login(apiB, B, newB)).status).toBe(200)
  expectInvalid(await login(await sys.anon(), B, newB), '新碼第二次使用')

  // A：舊碼算一次輸錯，再錯 4 次就滿 5 次，之後新碼也被拒
  expectInvalid(await login(apiA, A, oldA), '重寄後的舊碼')
  for (let i = 1; i <= 4; i++) {
    const w = wrongCode(newA, i) === oldA ? wrongCode(newA, i + 10) : wrongCode(newA, i)
    expectInvalid(await login(apiA, A, w), `第 ${i + 1} 次輸錯`)
  }
  expectInvalid(await login(apiA, A, newA), '舊碼加 4 次輸錯後的新碼')
})

test('寄碼後第 59.5 秒重寄回 429 與 Retry-After: 1，不寄信，舊碼仍可登入', tc('TC-001-03'), async ({ sys }) => {
  test.setTimeout(120_000)
  const email = newEmail('cool')
  const api = await sys.anon()
  const t0 = Date.now()
  const r = await api.post('/auth/code', { email })
  const t1 = Date.now()
  expect(r.status, r.text).toBe(202)
  const code = await waitCode(email)
  await sleep(Math.max(0, (t0 + t1) / 2 + 59_500 - Date.now()))
  const again = await api.post('/auth/code', { email })
  expect(again.status, again.text).toBe(429)
  expect(again.body?.code).toBe('RESEND_TOO_SOON')
  expect(again.headers['retry-after']).toBe('1')
  await sleep(1500)
  expect(await mailCount(email), '429 時不應寄信').toBe(1)
  expect((await login(api, email, code)).status, '429 後舊碼仍有效').toBe(200)
})

test('兩個首次寄碼同時送出：只寄一封，一個 202、另一個 429 且 Retry-After: 60', tc('TC-001-03'), async ({ sys }) => {
  const email = newEmail('dup')
  const [ra, rb] = await Promise.all([(await sys.anon()).post('/auth/code', { email }), (await sys.anon()).post('/auth/code', { email })])
  expect([ra.status, rb.status].sort()).toEqual([202, 429])
  const r429 = ra.status === 429 ? ra : rb
  expect(r429.headers['retry-after']).toBe('60')
  await waitMail(email)
  await sleep(2000)
  expect(await mailCount(email)).toBe(1)
})

test('輸錯 4 次後正確碼可以登入；輸錯恰好 5 次後正確碼回 422', tc('TC-001-04', 'TC-001-02'), async ({ sys }) => {
  const e4 = newEmail('wrong4')
  const e5 = newEmail('wrong5')
  const a4 = await sys.anon()
  const a5 = await sys.anon()
  const [c4, c5] = await Promise.all([sys.requestCode(a4, e4), sys.requestCode(a5, e5)])
  for (let i = 1; i <= 4; i++) expectInvalid(await login(a4, e4, wrongCode(c4, i)), `第 ${i} 次輸錯`)
  const ok = await login(a4, e4, c4)
  expect(ok.status, `輸錯 4 次後的正確碼：${ok.text}`).toBe(200)

  for (let i = 1; i <= 5; i++) expectInvalid(await login(a5, e5, wrongCode(c5, i)), `第 ${i} 次輸錯`)
  expectInvalid(await login(a5, e5, c5), '輸錯 5 次後的正確碼')
  expectInvalid(await login(a5, e5, wrongCode(c5, 6)), '第 6 次輸錯')
  expectInvalid(await login(a5, e5, c5), '第 6 次之後的正確碼')
})

test('寄碼滿 10 分鐘後兌換回 422（逾期）', tc('TC-001-02'), async ({ sys }) => {
  test.skip(!SLOW, '需要等待 10 分鐘；以 run.ps1 -Slow 或 BLACKBOX_SLOW=1 執行')
  test.setTimeout(13 * 60_000)
  const email = newEmail('expire')
  const api = await sys.anon()
  const code = await sys.requestCode(api, email)
  await sleep(10 * 60_000 + 1500)
  expectInvalid(await login(api, email, code), '逾期的驗證碼')
})

// ---------------- FR-002 角色與授權 ----------------

const ANY_ID = '1'
const PROTECTED: Array<[string, string]> = [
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
  ...MERCHANT_ACTIONS.map((a): [string, string] => ['POST', `/merchant/orders/${ANY_ID}/${a}`]),
  ['POST', '/orders'],
  ['GET', '/orders'],
  ['GET', `/orders/${ANY_ID}`],
  ['POST', `/orders/${ANY_ID}/cancel`],
  ['GET', `/orders/by-submission/${randomUUID()}`],
]

test('沒有 Session 或 Session 編號無效時，每個受保護端點都回 401', tc('TC-002-01'), async ({ sys }) => {
  const anon = await sys.anon()
  const forged = await sys.withSid('0'.repeat(64))
  const wrong: string[] = []
  for (const api of [anon, forged]) {
    for (const [method, path] of PROTECTED) {
      const r = await api.call(method, path)
      if (r.status !== 401 || r.body?.code !== 'UNAUTHENTICATED') wrong.push(`${method} ${path} → ${r.status} ${r.text}`)
    }
  }
  expect(wrong, '應回 401 UNAUTHENTICATED').toEqual([])
})

test('登出：204、清除 cookie，之後再用舊的 Session 編號回 401', tc('TC-002-01'), async ({ sys }) => {
  const s = await sys.student('logout')
  const r = await s.post('/auth/logout')
  expect(r.status, r.text).toBe(204)
  expect(r.setCookie.some((c) => /^sid=;/.test(c) && /max-age=0/i.test(c)), r.setCookie.join(' / ')).toBe(true)
  const old = await sys.withSid(s.sid)
  expect((await old.get('/auth/me')).status).toBe(401)
  expect((await old.get('/orders')).status).toBe(401)
})

test('受保護端點 × 學生、商家、管理員的完整授權矩陣', tc('TC-002-02'), async ({ sys }) => {
  const m = await sys.merchant({ products: [{ name: '矩陣便當', unitPrice: 80, available: 50 }] })
  const stu = await sys.student('matrix')
  const admin = await sys.admin()
  const anon = await sys.anon()
  const o = await order(stu, m.id, [line(m.p('矩陣便當'))])
  type Who = 'STUDENT' | 'MERCHANT' | 'ADMIN' | 'ANON'
  const ALL: Who[] = ['STUDENT', 'MERCHANT', 'ADMIN']
  const rows: Array<{ name: string; allowed: Who[]; call: (api: Api) => Promise<Res> }> = [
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
      allowed: ['MERCHANT'] as Who[],
      // expectedStatus 故意與目前不同：允許的角色得到 409，不會真的改變訂單
      call: (a: Api) => act(a, o.id, action, 'COMPLETED', { reason: '矩陣', pickupCode: '0000' }),
    })),
    { name: 'POST /orders', allowed: ['STUDENT'], call: (a) => submit(a, m.id, [line(m.p('矩陣便當'))]) },
    { name: 'GET /orders', allowed: ['STUDENT'], call: (a) => a.get('/orders') },
    { name: 'GET /orders/:id', allowed: ['STUDENT'], call: (a) => a.get(`/orders/${o.id}`) },
    { name: 'POST /orders/:id/cancel', allowed: ['STUDENT'], call: (a) => studentCancel(a, o.id, 'COMPLETED') },
    { name: 'GET /orders/by-submission/:key', allowed: ['STUDENT'], call: (a) => a.get(`/orders/by-submission/${randomUUID()}`) },
    { name: 'GET /merchants（公開）', allowed: [...ALL, 'ANON'], call: (a) => a.get('/merchants') },
    { name: 'GET /merchants/:id/menu（公開）', allowed: [...ALL, 'ANON'], call: (a) => a.get(`/merchants/${m.id}/menu`) },
  ]
  const who: Array<[Who, Api]> = [
    ['STUDENT', stu],
    ['MERCHANT', m.api],
    ['ADMIN', admin],
  ]
  const wrong: string[] = []
  for (const row of rows) {
    for (const [role, api] of who) {
      const r = await row.call(api)
      const ok = row.allowed.includes(role)
      if (ok && (r.status === 401 || r.status === 403 || r.status >= 500)) wrong.push(`${role} ${row.name} 應允許，得到 ${r.status} ${r.text}`)
      if (!ok && (r.status !== 403 || r.body?.code !== 'FORBIDDEN')) wrong.push(`${role} ${row.name} 應 403，得到 ${r.status} ${r.text}`)
    }
    if (row.allowed.includes('ANON')) {
      const r = await row.call(anon)
      if (r.status !== 200) wrong.push(`未登入 ${row.name} 應 200，得到 ${r.status}`)
    }
  }
  expect(wrong).toEqual([])
  // 用錯誤 expectedStatus 呼叫的操作都沒有改變訂單
  expect((await stu.get(`/orders/${o.id}`)).body.status).toBe('PENDING_ACCEPTANCE')
})

test('學生以有效資料呼叫 POST /admin/accounts、POST /admin/merchants 回 403，且沒有新增', tc('TC-002-02'), async ({ sys }) => {
  const admin = await sys.admin()
  const stu = await sys.student('escalate')
  const created = await admin.post('/admin/merchants', { name: `無帳號商家${uniq()}` })
  const merchantId = created.body.merchantId as number
  const email = newEmail('forged')
  const r1 = await stu.post('/admin/accounts', { email, role: 'MERCHANT', merchantId })
  expect(r1.status, r1.text).toBe(403)
  const r2 = await stu.post('/admin/accounts', { email: newEmail('forgedadmin'), role: 'ADMIN' })
  expect(r2.status).toBe(403)
  const name = `學生建立${uniq()}`
  expect((await stu.post('/admin/merchants', { name })).status).toBe(403)

  const list = (await admin.get('/admin/accounts')).body as Array<{ email: string; merchantId: number | null }>
  expect(list.some((a) => a.email === email)).toBe(false)
  expect(list.some((a) => a.merchantId === merchantId)).toBe(false)
  expect(((await admin.get('/merchants')).body as Array<{ name: string }>).some((x) => x.name === name)).toBe(false)
  // 學生仍是學生
  expect((await stu.get('/auth/me')).body.role).toBe('STUDENT')
  // 這個商家仍沒有帳號：管理員可以為它建立第一個
  expect((await admin.post('/admin/accounts', { email, role: 'MERCHANT', merchantId })).status).toBe(201)
})

test('請求本文夾帶的 role、merchantId、studentId 一律忽略，以 Session 的身分為準', tc('TC-002-03'), async ({ sys }) => {
  // 登入時夾帶角色
  const email = newEmail('forgedrole')
  const api = await sys.anon()
  const code = await sys.requestCode(api, email)
  const l = await api.post('/auth/login', { email, code, role: 'ADMIN', merchantId: 1 })
  expect(l.status).toBe(200)
  expect(l.body).toEqual({ role: 'STUDENT' })
  expect((await api.get('/auth/me')).body).toMatchObject({ role: 'STUDENT', merchantId: null })
  expect((await api.get('/admin/accounts')).status).toBe(403)

  // 商家 A 夾帶商家 B 的編號
  const A = await sys.merchant()
  const B = await sys.merchant({ products: [{ name: 'B 的商品', unitPrice: 30, available: 5 }] })
  const p = await A.api.post('/merchant/products', { name: '夾帶 B 編號', unitPrice: 10, available: 1, merchantId: B.id })
  expect(p.status, p.text).toBe(201)
  const aNames = ((await A.api.get('/merchant/products')).body as Array<{ name: string }>).map((x) => x.name)
  const bNames = ((await B.api.get('/merchant/products')).body as Array<{ name: string }>).map((x) => x.name)
  expect(aNames).toContain('夾帶 B 編號')
  expect(bNames).not.toContain('夾帶 B 編號')
  const off = await A.api.patch('/merchant/accepting', { accepting: false, merchantId: B.id })
  expect(off.status).toBe(200)
  expect((await A.api.get('/merchant/me')).body.accepting).toBe(false)
  expect((await B.api.get('/merchant/me')).body.accepting).toBe(true)

  // 學生送單夾帶別的學生編號
  const s1 = await sys.student('owner')
  const s2 = await sys.student('victim')
  const r = await submit(s1, B.id, [line(B.p('B 的商品'))], randomUUID(), { studentId: s2.accountId })
  expect(r.status, r.text).toBe(201)
  expect(((await s1.get('/orders')).body as Array<{ id: number }>).map((x) => x.id)).toContain(r.body.id)
  expect(((await s2.get('/orders')).body as Array<{ id: number }>).map((x) => x.id)).not.toContain(r.body.id)
})

test('商家 A 改商家 B 的商品得 404，B 的商品與 A 的其他商品都不變', tc('TC-002-04'), async ({ sys }) => {
  const A = await sys.merchant({
    products: [
      { name: 'A1', unitPrice: 50, available: 5 },
      { name: 'A2', unitPrice: 60, available: 6 },
    ],
  })
  const B = await sys.merchant({ products: [{ name: 'B1', unitPrice: 70, available: 7 }] })
  const b1 = B.p('B1')
  const r = await A.api.patch(`/merchant/products/${b1.id}`, { unitPrice: 1, name: '被改了', listed: false })
  expect(r.status, r.text).toBe(404)
  expect((await B.api.get('/merchant/products')).body).toEqual([b1])
  expect(((await A.api.get('/merchant/products')).body as Array<{ id: number }>).map((x) => x.id)).not.toContain(b1.id)

  const up = await A.api.patch(`/merchant/products/${A.p('A1').id}`, { unitPrice: 77 })
  expect(up.status).toBe(200)
  const after = (await A.api.get('/merchant/products')).body as Array<{ id: number }>
  expect(after).toContainEqual({ ...A.p('A1'), unitPrice: 77 })
  expect(after).toContainEqual(A.p('A2'))
  for (const bad of ['999999999999', 'abc', '0', '-1']) {
    expect((await A.api.patch(`/merchant/products/${bad}`, { unitPrice: 5 })).status, bad).toBe(404)
  }
})

test('帳號建立規則：同商家第二個帳號、重複信箱 409；角色與商家編號不合法 400；商家不存在 404', tc('TC-002-05'), async ({ sys }) => {
  const admin = await sys.admin()
  const m = await sys.merchant()
  const second = await admin.post('/admin/accounts', { email: newEmail('second'), role: 'MERCHANT', merchantId: m.id })
  expect(second.status, second.text).toBe(409)
  expect(second.body.code).toBe('MERCHANT_HAS_ACCOUNT')
  const dupMerchant = await admin.post('/admin/merchants', { name: `重複信箱${uniq()}` })
  const dup = await admin.post('/admin/accounts', { email: m.email.toUpperCase(), role: 'MERCHANT', merchantId: dupMerchant.body.merchantId })
  expect(dup.status, dup.text).toBe(409)
  expect(dup.body.code).toBe('EMAIL_TAKEN')
  const checks: Array<[unknown, number]> = [
    [{ email: newEmail('adm'), role: 'ADMIN', merchantId: m.id }, 400],
    [{ email: newEmail('nomid'), role: 'MERCHANT' }, 400],
    [{ email: newEmail('stu'), role: 'STUDENT' }, 400],
    [{ email: newEmail('ghost'), role: 'MERCHANT', merchantId: 999_999_999_999 }, 404],
  ]
  for (const [body, status] of checks) {
    const r = await admin.post('/admin/accounts', body)
    expect(r.status, `${JSON.stringify(body)}：${r.text}`).toBe(status)
  }
  const newAdmin = newEmail('newadmin')
  expect((await admin.post('/admin/accounts', { email: newAdmin, role: 'ADMIN' })).status).toBe(201)
  const list = (await admin.get('/admin/accounts')).body as Array<{ email: string; role: string; merchantId: number | null }>
  expect(list).toContainEqual(expect.objectContaining({ email: newAdmin, role: 'ADMIN', merchantId: null }))
  expect(list.filter((a) => a.merchantId === m.id)).toHaveLength(1)
  expect(list.some((a) => a.role === 'STUDENT'), '帳號列表不含學生').toBe(false)
})

test('部署時建立第一位管理員：重複執行 seed-admin 不會產生第二筆', tc('TC-002-05'), async ({ sys }) => {
  seedAdmin()
  seedAdmin()
  const { firstAdminEmail } = runInfo()
  const list = (await (await sys.admin()).get('/admin/accounts')).body as Array<{ email: string; role: string }>
  const mine = list.filter((a) => a.email === firstAdminEmail)
  expect(mine).toHaveLength(1)
  expect(mine[0].role).toBe('ADMIN')
})

// ---------------- FR-004 商家資料 ----------------

test('建立商家後讀回完整資料，空白的選填欄位存成 null，新商家暫停接單', tc('TC-004-01'), async ({ sys }) => {
  const admin = await sys.admin()
  const anon = await sys.anon()
  const cases = [
    { body: { name: `完整商家${uniq()}`, location: '工程館 1F', pickupInstructions: '到櫃台報取餐碼' }, expectLoc: '工程館 1F', expectPick: '到櫃台報取餐碼' },
    { body: { name: `空白選填${uniq()}`, location: '   ', pickupInstructions: '' }, expectLoc: null, expectPick: null },
    { body: { name: `只有名稱${uniq()}` }, expectLoc: null, expectPick: null },
  ]
  for (const c of cases) {
    const r = await admin.post('/admin/merchants', c.body)
    expect(r.status, r.text).toBe(201)
    const id = r.body.merchantId as number
    const menu = await anon.get(`/merchants/${id}/menu`)
    expect(menu.body).toEqual({ id, name: c.body.name, location: c.expectLoc, pickupInstructions: c.expectPick, accepting: false, products: [] })
    const list = (await anon.get('/merchants')).body as Array<{ id: number }>
    expect(list).toContainEqual({ id, name: c.body.name, location: c.expectLoc, accepting: false })
  }
})

test('商家名稱、位置、取餐說明的長度限制（以字元計）', tc('TC-004-02'), async ({ sys }) => {
  const admin = await sys.admin()
  const name = (n: number) => `${uniq()}${'名'.repeat(n)}`.slice(0, n)
  const checks: Array<[string, Record<string, unknown>, number]> = [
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
    const r = await admin.post('/admin/merchants', body)
    expect(r.status, `${label}：${r.text}`).toBe(status)
    if (status === 400) expect(r.body.code).toBe('VALIDATION_ERROR')
  }
})

test('編輯商家：只更新提供的欄位；不合法 400；不存在 404', tc('TC-004-03'), async ({ sys }) => {
  const admin = await sys.admin()
  const anon = await sys.anon()
  const name = `編輯商家${uniq()}`
  const id = (await admin.post('/admin/merchants', { name, location: 'L1', pickupInstructions: 'P1' })).body.merchantId as number
  const r1 = await admin.patch(`/admin/merchants/${id}`, { location: 'L2' })
  expect(r1.status, r1.text).toBe(200)
  expect(r1.body).toMatchObject({ id, name, location: 'L2', pickupInstructions: 'P1', accepting: false })
  const r2 = await admin.patch(`/admin/merchants/${id}`, { pickupInstructions: '' })
  expect(r2.body).toMatchObject({ name, location: 'L2', pickupInstructions: null })
  const newName = `改名${uniq()}`
  expect((await admin.patch(`/admin/merchants/${id}`, { name: newName })).body).toMatchObject({ name: newName, location: 'L2' })
  for (const [label, body] of [
    ['空的 PATCH', {}],
    ['未知欄位', { foo: 1 }],
    ['不能在這裡改的欄位', { accepting: true }],
    ['名稱空白', { name: '  ' }],
    ['名稱 31 字', { name: '名'.repeat(31) }],
    ['位置 101 字', { location: '位'.repeat(101) }],
  ] as Array<[string, Record<string, unknown>]>) {
    const r = await admin.patch(`/admin/merchants/${id}`, body)
    expect(r.status, `${label}：${r.text}`).toBe(400)
  }
  expect((await admin.patch('/admin/merchants/999999999999', { location: 'x' })).status).toBe(404)
  expect((await admin.patch('/admin/merchants/abc', { location: 'x' })).status).toBe(404)
  expect((await anon.get(`/merchants/${id}/menu`)).body).toMatchObject({ name: newName, location: 'L2', pickupInstructions: null })
})
