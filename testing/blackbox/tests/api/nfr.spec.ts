import { appLogsSince } from '../../lib/docker'
import { BASE_URL, newEmail, sleep } from '../../lib/env'
import { expect, tc, test } from '../../lib/fixtures'
import type { Res } from '../../lib/http'
import { waitCode } from '../../lib/mail'
import { act, driveTo, line, merchantOrders, mustAct, order, otherCode, studentOrder } from '../../lib/orders'
import type { Product } from '../../lib/model'
import { sidFrom } from '../../lib/sys'

/** 去掉日誌中的時間戳與已知的數字欄位，避免和 4 位或 6 位數字的碼巧合相同 */
function scrub(logs: string): string {
  return logs
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?/g, '<time>')
    .replace(/\d{1,2}\/\d{1,2}\/\d{4},\s+\d{1,2}:\d{2}:\d{2}\s*(AM|PM)?/gi, '<time>')
    .replace(/"(orderId|merchantId|studentId|status|accountId|id)":\d+/g, '"$1":<n>')
    .replace(/\+\d+ms/g, '')
}

/** 以前後不是數字的方式找出 code（傳回含有它的行） */
function linesWithToken(text: string, token: string): string[] {
  const re = new RegExp(`(?<!\\d)${token}(?!\\d)`)
  return text.split(/\r?\n/).filter((l) => re.test(l))
}

test('錯誤回應與系統運作日誌都不含驗證碼、Session 編號與取餐碼', tc('TC-N01-02', 'TC-019-01'), async ({ sys }) => {
  const since = new Date()
  const errors: Array<[string, Res]> = []
  const email = newEmail('logs')
  const api = await sys.anon()
  const code = await sys.requestCode(api, email)
  const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0')
  errors.push(['輸錯驗證碼 422', await api.post('/auth/login', { email, code: wrong })])
  errors.push(['60 秒內重寄 429', await api.post('/auth/code', { email })])
  errors.push(['信箱格式錯誤 400', await api.post('/auth/code', { email: 123 })])
  // 本機部分連續兩點：系統接受這個信箱，但郵件伺服器（Mailpit）拒收，寄信因此失敗
  const failed = await (await sys.anon()).post('/auth/code', { email: newEmail('mail..fail') })
  expect(failed.status, `寄信失敗：${failed.text}`).toBe(503)
  expect(failed.body.code).toBe('EMAIL_SEND_FAILED')
  expect(failed.text, '寄信失敗的回應不應含任何 6 位數字').not.toMatch(/\d{6}/)
  errors.push(['寄信失敗 503', failed])
  const unauth = await (await sys.anon()).get('/orders')
  expect(unauth.status).toBe(401)
  errors.push(['未登入 401', unauth])
  const ok = await api.post('/auth/login', { email, code })
  expect(ok.status).toBe(200)
  const sid = sidFrom(ok.setCookie) as string
  expect(ok.text).not.toContain(sid)
  errors.push(['已使用的驗證碼 422', await (await sys.anon()).post('/auth/login', { email, code })])
  errors.push(['學生呼叫管理端 403', await api.get('/admin/accounts')])
  errors.push(['不存在的訂單 404', await api.get('/orders/999999999999')])

  const m = await sys.merchant({ products: [{ name: '日誌便當', unitPrice: 90, available: 10 }] })
  const o = await order(api, m.id, [line(m.p('日誌便當'))])
  await driveTo('READY_FOR_PICKUP', o, api, m.api)
  const wrongPick = otherCode(o.pickupCode)
  errors.push(['取餐碼錯誤 422', await act(m.api, o.id, 'complete', 'READY_FOR_PICKUP', { pickupCode: wrongPick })])
  errors.push(['狀態已改變 409', await act(m.api, o.id, 'accept', 'PENDING_ACCEPTANCE')])
  await mustAct(m.api, o.id, 'complete', 'READY_FOR_PICKUP', { pickupCode: o.pickupCode })

  for (const [label, r] of errors) {
    expect(r.status, label).toBeGreaterThanOrEqual(400)
    expect(r.text, `${label} 回應含驗證碼`).not.toContain(code)
    expect(r.text, `${label} 回應含 Session 編號`).not.toContain(sid)
    expect(linesWithToken(r.text, o.pickupCode), `${label} 回應含取餐碼`).toEqual([])
    expect(linesWithToken(r.text, wrongPick), `${label} 回應回顯輸入的取餐碼`).toEqual([])
  }

  await sleep(1500)
  const raw = appLogsSince(since)
  // 確認讀到的是這次的日誌：送單日誌（SDS 3.3.2）應有這張訂單
  expect(raw, '日誌中找不到這次送單的紀錄，無法判斷').toContain(`"orderId":${o.id}`)
  const logs = scrub(raw)
  expect(linesWithToken(logs, code), '日誌含驗證碼').toEqual([])
  expect(raw.includes(sid), '日誌含 Session 編號').toBe(false)
  expect(linesWithToken(logs, o.pickupCode), '日誌含取餐碼').toEqual([])
  expect(raw.toLowerCase().includes('pickupcode') || raw.toLowerCase().includes('pickup_code'), '日誌出現取餐碼欄位').toBe(false)
  // SDS 3.3.2：送單日誌不記電子郵件
  const submissionLines = raw.split(/\r?\n/).filter((l) => l.includes('"submissionKey"'))
  expect(submissionLines.length).toBeGreaterThan(0)
  expect(submissionLines.filter((l) => l.includes(email)), '送單日誌含電子郵件').toEqual([])
})

test('Session cookie 屬性：HttpOnly、Secure、SameSite=Lax、Path=/、Max-Age=86400；主體不含 Session 編號', tc('TC-N01-03'), async ({ sys }) => {
  const email = newEmail('cookie')
  const api = await sys.anon()
  expect((await api.post('/auth/code', { email })).status).toBe(202)
  const code = await waitCode(email)
  const r = await api.post('/auth/login', { email, code })
  expect(r.status).toBe(200)
  const sidCookies = r.setCookie.filter((c) => c.startsWith('sid='))
  expect(sidCookies).toHaveLength(1)
  const [pair, ...attrs] = sidCookies[0].split(';').map((s) => s.trim())
  const value = pair.slice('sid='.length)
  expect(value.length, 'Session 編號至少 256 位元').toBeGreaterThanOrEqual(43)
  expect(attrs.map((a) => a.toLowerCase()).sort()).toEqual(['httponly', 'max-age=86400', 'path=/', 'samesite=lax', 'secure'])
  expect(r.body).toEqual({ role: 'STUDENT' })
  expect(r.text).not.toContain(value)
})

test('服務經 HTTPS 提供；以 HTTP 連線會轉向 HTTPS', tc('TC-N01-04'), async ({ sys }) => {
  const api = await sys.anon()
  expect(BASE_URL.startsWith('https://')).toBe(true)
  const h = await api.get('/health')
  expect(h.status).toBe(200)
  const httpUrl = BASE_URL.replace(/^https:/, 'http:')
  for (const path of ['/', '/merchants']) {
    let res: Response
    try {
      res = await fetch(`${httpUrl}${path}`, { redirect: 'manual' })
    } catch (e) {
      throw new Error(`${httpUrl}${path} 連不上（port 80 沒有回應）：${(e as Error).message}`)
    }
    expect([301, 302, 307, 308], `${path} 應轉向 HTTPS，得到 ${res.status}`).toContain(res.status)
    expect(res.headers.get('location') ?? '').toMatch(/^https:\/\//)
  }
})

test('金額欄位都是整數元；時間是含時區的 ISO 字串，以伺服器時間記錄', tc('TC-DR-01'), async ({ sys }) => {
  const m = await sys.merchant({ products: [{ name: '整數便當', unitPrice: 95, available: 10 }] })
  const stu = await sys.student()
  const anon = await sys.anon()
  const t0 = Date.now()
  const o = await order(stu, m.id, [line(m.p('整數便當'), 3)])
  const t1 = Date.now()
  const money = [o.total, ...o.items.flatMap((i) => [i.unitPrice, i.subtotal])]
  const menu = (await anon.get(`/merchants/${m.id}/menu`)).body.products as Product[]
  money.push(...menu.map((p) => p.unitPrice))
  for (const v of money) expect(Number.isInteger(v), String(v)).toBe(true)
  expect(o.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/)
  // 伺服器時間與本機時間差距應在 1 分鐘內（同一台機器上的容器）
  const created = Date.parse(o.createdAt)
  expect(created).toBeGreaterThan(t0 - 60_000)
  expect(created).toBeLessThan(t1 + 60_000)
})

test('商品名稱、備註與原因含 HTML 標籤時，伺服器照原字保存與回傳，不跳脫也不刪除', tc('TC-N01-01'), async ({ sys }) => {
  const NAME = '<b>粗</b><script>alert(1)</script>'
  const NOTE = '<img src=x onerror=alert(2)>備註'
  const REASON = '<script>alert(3)</script>原因'
  const m = await sys.merchant({ products: [{ name: NAME, unitPrice: 50, available: 10 }] })
  const stu = await sys.student()
  const anon = await sys.anon()
  const p = m.p(NAME)
  expect(p.name).toBe(NAME)
  expect(((await anon.get(`/merchants/${m.id}/menu`)).body.products as Product[])[0].name).toBe(NAME)
  const o = await order(stu, m.id, [line(p, 1, NOTE)])
  expect(o.items[0]).toMatchObject({ name: NAME, note: NOTE })
  const r = await mustAct(m.api, o.id, 'reject', 'PENDING_ACCEPTANCE', { reason: REASON })
  expect(r.cancelReason).toBe(REASON)
  expect((await studentOrder(stu, o.id)).cancelReason).toBe(REASON)
  expect((await merchantOrders(m.api, ['CANCELLED']))[0].items[0].note).toBe(NOTE)
})
