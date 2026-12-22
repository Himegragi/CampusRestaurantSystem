// NFR-001 安全、DR-001／DR-002 金額與時間
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { clearedSessionCookie, sessionCookie } from '../../../server/src/identity/cookies.ts'
import { assert, expectError } from '../lib/check.mjs'
import { appLogsSince } from '../lib/docker.mjs'
import { BASE_URL, ROOT, newEmail, sleep, uniq } from '../lib/env.mjs'
import { request, sidFrom } from '../lib/http.mjs'
import { waitCode } from '../lib/mail.mjs'
import { test } from '../lib/runner.mjs'
import { act, anon, driveTo, line, merchant, merchantOrders, mustAct, order, otherCode, requestCode, student, studentOrder } from '../lib/sys.mjs'

/** 去掉日誌中的時間戳與已知的數字欄位，避免和 4 位或 6 位數字的碼巧合相同 */
function scrub(logs) {
  return logs
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?/g, '<time>')
    .replace(/\d{1,2}\/\d{1,2}\/\d{4},\s+\d{1,2}:\d{2}:\d{2}\s*(AM|PM)?/gi, '<time>')
    .replace(/"(orderId|merchantId|studentId|status|accountId|id)":\d+/g, '"$1":<n>')
    .replace(/\+\d+ms/g, '')
}

/** 前後不是數字的 token 出現在哪些行 */
function linesWithToken(text, token) {
  const re = new RegExp(`(?<!\\d)${token}(?!\\d)`)
  return text.split(/\r?\n/).filter((l) => re.test(l))
}

test('錯誤回應與系統運作日誌都不含驗證碼、Session 編號與取餐碼；送單日誌不含信箱', ['TC-N01-02', 'TC-019-01'], async () => {
  const since = new Date()
  const errors = []
  const email = newEmail('logs')
  const api = anon()
  const code = await requestCode(api, email)
  const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0')
  errors.push(['輸錯驗證碼 422', await api.post('/auth/login', { email, code: wrong })])
  errors.push(['60 秒內重寄 429', await api.post('/auth/code', { email })])
  errors.push(['信箱格式錯誤 400', await api.post('/auth/code', { email: 123 })])
  // 本機部分連續兩點：系統接受這個信箱，但郵件伺服器（Mailpit）拒收，寄信因此失敗
  const failed = await anon().post('/auth/code', { email: newEmail('mail..fail') })
  expectError(failed, 503, 'EMAIL_SEND_FAILED', '寄信失敗')
  assert.doesNotMatch(failed.text, /\d{6}/, '寄信失敗的回應不應含任何 6 位數字')
  errors.push(['寄信失敗 503', failed])
  const unauth = await anon().get('/orders')
  expectError(unauth, 401, 'UNAUTHENTICATED', '未登入')
  errors.push(['未登入 401', unauth])
  const ok = await api.post('/auth/login', { email, code })
  assert.equal(ok.status, 200)
  const sid = sidFrom(ok.setCookie)
  assert.ok(!ok.text.includes(sid))
  errors.push(['已使用的驗證碼 422', await anon().post('/auth/login', { email, code })])
  errors.push(['學生呼叫管理端 403', await api.get('/admin/accounts')])
  errors.push(['不存在的訂單 404', await api.get('/orders/999999999999')])

  const m = await merchant({ products: [{ name: '日誌便當', unitPrice: 90, available: 10 }] })
  const o = await order(api, m.id, [line(m.p('日誌便當'))])
  await driveTo('READY_FOR_PICKUP', o, api, m.api)
  const wrongPick = otherCode(o.pickupCode)
  errors.push(['取餐碼錯誤 422', await act(m.api, o.id, 'complete', 'READY_FOR_PICKUP', { pickupCode: wrongPick })])
  errors.push(['狀態已改變 409', await act(m.api, o.id, 'accept', 'PENDING_ACCEPTANCE')])
  await mustAct(m.api, o.id, 'complete', 'READY_FOR_PICKUP', { pickupCode: o.pickupCode })

  for (const [label, r] of errors) {
    assert.ok(r.status >= 400, label)
    assert.ok(!r.text.includes(code), `${label} 回應含驗證碼`)
    assert.ok(!r.text.includes(sid), `${label} 回應含 Session 編號`)
    assert.deepEqual(linesWithToken(r.text, o.pickupCode), [], `${label} 回應含取餐碼`)
    assert.deepEqual(linesWithToken(r.text, wrongPick), [], `${label} 回應回顯輸入的取餐碼`)
  }

  await sleep(1500)
  const raw = appLogsSince(since)
  assert.ok(raw.includes(`"orderId":${o.id}`), '日誌中找不到這次送單的紀錄，無法判斷')
  const logs = scrub(raw)
  assert.deepEqual(linesWithToken(logs, code), [], '日誌含驗證碼')
  assert.equal(raw.includes(sid), false, '日誌含 Session 編號')
  assert.deepEqual(linesWithToken(logs, o.pickupCode), [], '日誌含取餐碼')
  assert.equal(/pickup_?code/i.test(raw), false, '日誌出現取餐碼欄位')
  const submissionLines = raw.split(/\r?\n/).filter((l) => l.includes('"submissionKey"'))
  assert.ok(submissionLines.length > 0)
  assert.deepEqual(submissionLines.filter((l) => l.includes(email)), [], '送單日誌含電子郵件')
})

test('未預期的例外回 500 INTERNAL_ERROR，不洩漏內部訊息（暫時在這個商家的資料列加上會丟錯的 trigger）', ['TC-N01-02'], async (t) => {
  const m = await merchant({ accepting: false })
  const name = `nf_boom_${uniq()}`
  const secret = `nf-internal-${uniq()}`
  const since = new Date()
  await t.db.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION '${secret}'; END $$`)
  try {
    await t.db.query(`CREATE TRIGGER ${name} BEFORE UPDATE ON merchants FOR EACH ROW WHEN (OLD.id = ${Number(m.id)}) EXECUTE FUNCTION ${name}()`)
    const r = await m.api.patch('/merchant/accepting', { accepting: true })
    assert.equal(r.status, 500, r.text)
    assert.deepEqual(r.body, { code: 'INTERNAL_ERROR', message: '系統發生錯誤，請稍後再試' })
    assert.ok(!r.text.includes(secret), '回應含資料庫的錯誤訊息')
    assert.ok(!/trigger|plpgsql|merchants|stack|at /i.test(r.text), `回應含內部資訊：${r.text}`)
  } finally {
    await t.db.query(`DROP TRIGGER IF EXISTS ${name} ON merchants`)
    await t.db.query(`DROP FUNCTION IF EXISTS ${name}()`)
  }
  await sleep(1000)
  assert.ok(appLogsSince(since).includes(secret), '內部訊息應只寫在系統運作日誌')
  assert.equal((await m.api.patch('/merchant/accepting', { accepting: true })).status, 200, '移除 trigger 後恢復正常')
}, { serial: true })

test('Session cookie 屬性：HttpOnly、Secure、SameSite=Lax、Path=/、Max-Age=86400，與伺服器的 sessionCookie() 一字不差；主體不含 Session 編號', ['TC-N01-03'], async () => {
  const email = newEmail('cookie')
  const api = anon()
  assert.equal((await api.post('/auth/code', { email })).status, 202)
  const code = await waitCode(email)
  const r = await api.post('/auth/login', { email, code })
  assert.equal(r.status, 200)
  const sidCookies = r.setCookie.filter((c) => c.startsWith('sid='))
  assert.equal(sidCookies.length, 1)
  const [pair, ...attrs] = sidCookies[0].split(';').map((s) => s.trim())
  const value = pair.slice('sid='.length)
  assert.match(value, /^[0-9a-f]{64}$/, 'Session 編號應是 256 位元的十六進位字串')
  assert.deepEqual(attrs.map((a) => a.toLowerCase()).sort(), ['httponly', 'max-age=86400', 'path=/', 'samesite=lax', 'secure'])
  assert.equal(sidCookies[0], sessionCookie(value), '經過 Caddy 後仍與伺服器產生的字串相同')
  assert.deepEqual(r.body, { role: 'STUDENT' })
  assert.ok(!r.text.includes(value))
  const out = await api.post('/auth/logout')
  assert.deepEqual(out.setCookie, [clearedSessionCookie()])
})

test('服務經 HTTPS 提供；以 HTTP 連線會轉向 HTTPS', ['TC-N01-04'], async (t) => {
  assert.ok(BASE_URL.startsWith('https://'))
  const h = await request(`${BASE_URL}/health`)
  assert.equal(h.status, 200)
  assert.match(h.tls ?? '', /^TLSv1\.[23]$/, `TLS 版本：${h.tls}`)
  const httpUrl = BASE_URL.replace(/^https:/, 'http:')
  for (const path of ['/', '/merchants']) {
    let res
    try {
      res = await request(`${httpUrl}${path}`)
    } catch (e) {
      throw new Error(`${httpUrl}${path} 連不上（port 80 沒有回應）：${e.message}`)
    }
    assert.ok([301, 302, 307, 308].includes(res.status), `${path} 應轉向 HTTPS，得到 ${res.status}`)
    assert.match(res.headers.location ?? '', /^https:\/\//)
  }
  t.note('TC-N01-04', `TLS 版本 ${h.tls}；整套測試的請求都經 ${BASE_URL}`)
})

test('金額欄位都是整數元；時間是含時區的 ISO 字串且與資料庫相同；系統的資料庫連線時區是 Asia/Taipei', ['TC-DR-01'], async (t) => {
  const m = await merchant({ products: [{ name: '整數便當', unitPrice: 95, available: 10 }] })
  const stu = await student()
  const t0 = Date.now()
  const o = await order(stu, m.id, [line(m.p('整數便當'), 3)])
  const t1 = Date.now()
  const money = [o.total, ...o.items.flatMap((i) => [i.unitPrice, i.subtotal]), ...(await anon().get(`/merchants/${m.id}/menu`)).body.products.map((p) => p.unitPrice)]
  for (const v of money) assert.ok(Number.isInteger(v), String(v))
  assert.match(o.createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/)
  const created = Date.parse(o.createdAt)
  assert.ok(created > t0 - 60_000 && created < t1 + 60_000, '伺服器時間與本機時間差距應在 1 分鐘內')
  assert.equal(Date.parse(await t.db.value('SELECT created_at FROM orders WHERE id = $1', [o.id])), created, 'API 的時間應與資料庫相同')
  assert.equal(await t.db.appDbTimezone(), 'Asia/Taipei', '系統 Db 類別開出的連線時區')
  assert.equal(
    await t.db.value("SELECT data_type FROM information_schema.columns WHERE table_name = 'orders' AND column_name = 'created_at'"),
    'timestamp with time zone',
  )
})

/** web/src 下的程式檔（不含測試檔與測試工具） */
function webSources(dir = join(ROOT, 'web', 'src')) {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...webSources(full))
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !/^test-/.test(name)) out.push(full)
  }
  return out
}

test('商品名稱、備註與原因含 HTML 標籤時，伺服器照原字保存與回傳；前端原始碼不使用 dangerouslySetInnerHTML 與 innerHTML', ['TC-N01-01'], async () => {
  const NAME = '<b>粗</b><script>alert(1)</script>'
  const NOTE = '<img src=x onerror=alert(2)>備註'
  const REASON = '<script>alert(3)</script>原因'
  const m = await merchant({ products: [{ name: NAME, unitPrice: 50, available: 10 }] })
  const stu = await student()
  const p = m.p(NAME)
  assert.equal(p.name, NAME)
  assert.equal((await anon().get(`/merchants/${m.id}/menu`)).body.products[0].name, NAME)
  const o = await order(stu, m.id, [line(p, 1, NOTE)])
  assert.equal(o.items[0].name, NAME)
  assert.equal(o.items[0].note, NOTE)
  const r = await mustAct(m.api, o.id, 'reject', 'PENDING_ACCEPTANCE', { reason: REASON })
  assert.equal(r.cancelReason, REASON)
  assert.equal((await studentOrder(stu, o.id)).cancelReason, REASON)
  assert.equal((await merchantOrders(m.api, ['CANCELLED']))[0].items[0].note, NOTE)

  const files = webSources()
  assert.ok(files.length > 10, `web/src 只找到 ${files.length} 個檔案`)
  const hits = files.filter((f) => /dangerouslySetInnerHTML|\.innerHTML\b|outerHTML|insertAdjacentHTML/.test(readFileSync(f, 'utf8')))
  assert.deepEqual(hits, [], '前端程式不應把字串當 HTML 插入')
})

