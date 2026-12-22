import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { CodeHasher } from '@server/identity/code-hasher'
import { Harness } from '../../../support/server/harness'
import { account, email, insertMerchant, requestCode, sidOf } from '../../../support/server/seed'

// I：登入與 Session（FR-001、FR-002、NFR-001）。直接讀 login_codes、sessions 核對寫入結果；
// 時間相關的情境用 TestClock 凍結與快轉伺服器時鐘。

let h: Harness
beforeAll(async () => {
  h = await Harness.start()
})
afterAll(async () => {
  await h?.close()
})
afterEach(() => {
  h.clock.release()
  h.mail.failAlways = false
})

const T0 = new Date('2026-12-20T01:00:00.000Z')
const codeRow = async (address: string) => (await h.sql('SELECT * FROM login_codes WHERE email = $1', [address]))[0]
const accountsOf = (address: string) => h.sql('SELECT * FROM accounts WHERE email = $1', [address])
const sessionsOf = (accountId: number) => h.sql('SELECT * FROM sessions WHERE account_id = $1', [accountId])
const login = (address: string, code: string) => h.post('/auth/login', { email: address, code })
const otherCode = (code: string) => code.slice(0, 5) + ((Number(code[5]) + 1) % 10)
const mailsTo = (address: string) => h.mail.sent.filter((m) => m.to === address)

describe('TC-001-01 正確驗證碼登入', () => {
  it('首次寄碼：202 空本文，信件含 6 位碼與「10 分鐘」；資料庫只存 HMAC 雜湊，期限 10 分鐘', async () => {
    h.clock.freeze(T0)
    const address = email('first')
    const r = await h.post('/auth/code', { email: address })
    expect(r.status).toBe(202)
    expect(r.text).toBe('')
    const [mail] = mailsTo(address)
    const code = /\b(\d{6})\b/.exec(mail.text)![1]
    expect(mail.text).toContain('10 分鐘')
    const row = await codeRow(address)
    expect(Buffer.from(row.code_hash).equals(h.app.get(CodeHasher).hash(code))).toBe(true)
    expect(JSON.stringify(row)).not.toContain(code)
    expect(row.expires_at.getTime() - row.sent_at.getTime()).toBe(10 * 60_000)
    expect(row.sent_at.toISOString()).toBe(T0.toISOString())
    expect(row.failed_attempts).toBe(0)
    expect(row.used_at).toBeNull()
  })

  it('沒有帳號的信箱兌換成功：建立學生帳號與 Session；同一組碼再用一次是 422，且不再寫入', async () => {
    h.clock.freeze(T0)
    const address = email('newstudent')
    const code = await requestCode(h, address)
    expect(await accountsOf(address)).toHaveLength(0)

    const r = await login(address, code)
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ role: 'STUDENT' })
    const [acc] = await accountsOf(address)
    expect(acc).toMatchObject({ role: 'STUDENT', merchant_id: null })
    const sessions = await sessionsOf(Number(acc.id))
    expect(sessions).toHaveLength(1)
    expect(sessions[0].id).toBe(sidOf(r.setCookie))
    expect(sessions[0].expires_at.getTime()).toBe(T0.getTime() + 24 * 3_600_000)
    expect((await codeRow(address)).used_at.getTime()).toBe(T0.getTime())

    const again = await login(address, code)
    expect(again.status).toBe(422)
    expect(again.body.code).toBe('CODE_INVALID')
    expect(await accountsOf(address)).toHaveLength(1)
    expect(await sessionsOf(Number(acc.id))).toHaveLength(1)
    expect((await codeRow(address)).failed_attempts).toBe(0)
  })

  it('管理員以大寫信箱建立商家帳號，商家用小寫信箱登入：角色 MERCHANT 並帶 merchantId', async () => {
    const admin = await account(h, 'ADMIN')
    const m = await insertMerchant(h)
    const lower = email('owner')
    const created = await h.post('/admin/accounts', { email: `  ${lower.toUpperCase()} `, role: 'MERCHANT', merchantId: m.id }, admin.cookie)
    expect(created.status).toBe(201)
    const [acc] = await accountsOf(lower)
    expect(acc).toMatchObject({ role: 'MERCHANT', merchant_id: String(m.id) })

    const r = await login(lower, await requestCode(h, lower))
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ role: 'MERCHANT' })
    const me = await h.get('/auth/me', `sid=${sidOf(r.setCookie)}`)
    expect(me.body).toEqual({ accountId: Number(acc.id), email: lower, role: 'MERCHANT', merchantId: m.id })
    // 登入不會把商家帳號改成學生，也不會多建帳號
    expect(await accountsOf(lower)).toHaveLength(1)
  })
})

describe('TC-001-02 錯誤、逾期、已使用、已作廢的驗證碼不能登入', () => {
  it('從未寄碼的信箱：422，不建立帳號與驗證碼列', async () => {
    const address = email('nocode')
    const r = await login(address, '123456')
    expect(r.status).toBe(422)
    expect(await accountsOf(address)).toHaveLength(0)
    expect(await codeRow(address)).toBeUndefined()
  })

  it('恰好滿 10 分鐘就逾期：422，不建立帳號、不標記已使用、不計輸錯', async () => {
    h.clock.freeze(T0)
    const address = email('expired')
    const code = await requestCode(h, address)
    h.clock.advance(10 * 60_000 - 1)
    h.clock.advance(1)
    const r = await login(address, code)
    expect(r.status).toBe(422)
    expect(await accountsOf(address)).toHaveLength(0)
    const row = await codeRow(address)
    expect(row.used_at).toBeNull()
    expect(row.failed_attempts).toBe(0)
  })

  it('期限前 1 毫秒仍可登入', async () => {
    h.clock.freeze(T0)
    const address = email('justintime')
    const code = await requestCode(h, address)
    h.clock.advance(10 * 60_000 - 1)
    expect((await login(address, code)).status).toBe(200)
  })

  it('TC-001-03 恰滿 60 秒重寄：寄出新碼；舊碼作廢且計為新碼的一次輸錯；新碼只能登入一次', async () => {
    h.clock.freeze(T0)
    const address = email('resend')
    const oldCode = await requestCode(h, address)
    h.clock.advance(60_000)
    const newCode = await requestCode(h, address)
    expect(newCode).not.toBe(oldCode)
    expect(mailsTo(address)).toHaveLength(2)
    expect((await codeRow(address)).sent_at.getTime()).toBe(T0.getTime() + 60_000)

    expect((await login(address, oldCode)).status).toBe(422)
    expect((await codeRow(address)).failed_attempts).toBe(1)
    expect((await login(address, newCode)).status).toBe(200)
    expect((await login(address, newCode)).status).toBe(422)
  })

  it('兩個請求同時兌換同一組正確碼：一個 200、一個 422，只有一筆 Session', async () => {
    const address = email('race')
    const code = await requestCode(h, address)
    // 先鎖住驗證碼列，讓兩個請求都排在鎖後面，放開後依序處理
    const c = await h.client()
    await c.query('BEGIN')
    await c.query('SELECT 1 FROM login_codes WHERE email = $1 FOR UPDATE', [address])
    const both = Promise.all([login(address, code), login(address, code)])
    await h.waitLockWaiters(2)
    await c.query('COMMIT')
    c.release()
    const results = await both
    expect(results.map((r) => r.status).sort()).toEqual([200, 422])
    const [acc] = await accountsOf(address)
    expect(await sessionsOf(Number(acc.id))).toHaveLength(1)
  })
})

describe('TC-001-03 60 秒內重寄被拒，滿 60 秒可重寄', () => {
  it('第 59.5 秒重寄：429、Retry-After: 1，不寄信、不換碼，舊碼仍可登入', async () => {
    h.clock.freeze(T0)
    const address = email('toosoon')
    const code = await requestCode(h, address)
    const before = await codeRow(address)
    h.clock.advance(59_500)
    const r = await h.post('/auth/code', { email: address })
    expect(r.status).toBe(429)
    expect(r.headers.get('retry-after')).toBe('1')
    expect(r.body.code).toBe('RESEND_TOO_SOON')
    expect(mailsTo(address)).toHaveLength(1)
    const after = await codeRow(address)
    expect(Buffer.from(after.code_hash).equals(Buffer.from(before.code_hash))).toBe(true)
    expect(after.sent_at.getTime()).toBe(T0.getTime())
    expect((await login(address, code)).status).toBe(200)
  })

  it('兩個首次寄碼同時進行：只寄一封，一個 202、另一個 429 且 Retry-After: 60', async () => {
    h.clock.freeze(T0)
    const address = email('concurrent')
    // 先拿到同一個信箱的 advisory lock，讓兩個請求都在鎖前排隊（缺列時也能序列化）
    const c = await h.client()
    await c.query('BEGIN')
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [address])
    const both = Promise.all([h.post('/auth/code', { email: address }), h.post('/auth/code', { email: address })])
    await h.waitLockWaiters(2)
    await c.query('COMMIT')
    c.release()
    const results = await both
    expect(results.map((r) => r.status).sort()).toEqual([202, 429])
    expect(results.find((r) => r.status === 429)!.headers.get('retry-after')).toBe('60')
    expect(mailsTo(address)).toHaveLength(1)
  })

  it('寄信失敗：503 與 Retry-After，冷卻照樣生效（立刻重寄是 429）', async () => {
    h.clock.freeze(T0)
    const address = email('mailfail')
    h.mail.failNext()
    const r = await h.post('/auth/code', { email: address })
    expect(r.status).toBe(503)
    expect(r.body.code).toBe('EMAIL_SEND_FAILED')
    expect(r.headers.get('retry-after')).toBe('60')
    expect((await h.post('/auth/code', { email: address })).status).toBe(429)
  })
})

describe('TC-001-04 同一組碼輸錯 5 次後作廢', () => {
  it('連續輸錯 6 次：前 5 次各計一次、第 6 次不再計；之後正確碼也是 422', async () => {
    const address = email('six')
    const code = await requestCode(h, address)
    const counts: number[] = []
    for (let i = 0; i < 6; i++) {
      expect((await login(address, otherCode(code))).status).toBe(422)
      counts.push((await codeRow(address)).failed_attempts)
    }
    expect(counts).toEqual([1, 2, 3, 4, 5, 5])
    expect((await login(address, code)).status).toBe(422)
    expect((await codeRow(address)).used_at).toBeNull()
    expect(await accountsOf(address)).toHaveLength(0)
  })

  it('輸錯 4 次後正確碼可以登入', async () => {
    const address = email('four')
    const code = await requestCode(h, address)
    for (let i = 0; i < 4; i++) await login(address, otherCode(code))
    expect((await login(address, code)).status).toBe(200)
  })

  it('輸錯恰好 5 次後立刻輸入正確碼：422', async () => {
    const address = email('five')
    const code = await requestCode(h, address)
    for (let i = 0; i < 5; i++) await login(address, otherCode(code))
    expect((await codeRow(address)).failed_attempts).toBe(5)
    expect((await login(address, code)).status).toBe(422)
  })

  it('格式不對（不是 6 位數字）回 400，不計入輸錯次數', async () => {
    const address = email('format')
    await requestCode(h, address)
    for (const bad of ['12345', '1234567', 'abcdef', ' 12345']) {
      expect((await login(address, bad)).status).toBe(400)
    }
    expect((await codeRow(address)).failed_attempts).toBe(0)
  })
})

describe('TC-002-01 Session 到期與登出', () => {
  it('Session 恰好 24 小時後到期：前 1 毫秒仍可用，到期時回 401', async () => {
    h.clock.freeze(T0)
    const address = email('ttl')
    const r = await login(address, await requestCode(h, address))
    const cookie = `sid=${sidOf(r.setCookie)}`
    h.clock.advance(24 * 3_600_000 - 1)
    expect((await h.get('/auth/me', cookie)).status).toBe(200)
    h.clock.advance(1)
    const expired = await h.get('/auth/me', cookie)
    expect(expired.status).toBe(401)
    expect(expired.body.code).toBe('UNAUTHENTICATED')
  })

  it('登出：204、清除 cookie、刪除 Session 列；再用舊 cookie 回 401', async () => {
    const who = await account(h, 'STUDENT')
    const out = await h.post('/auth/logout', {}, who.cookie)
    expect(out.status).toBe(204)
    expect(out.setCookie).toEqual(['sid=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0'])
    expect(await h.sql('SELECT 1 FROM sessions WHERE id = $1', [who.sid])).toHaveLength(0)
    expect((await h.get('/auth/me', who.cookie)).status).toBe(401)
    expect((await h.post('/auth/logout', {}, who.cookie)).status).toBe(401)
  })

  it('偽造或格式錯誤的 sid 一律 401，且不查到別人的 Session', async () => {
    const who = await account(h, 'ADMIN')
    for (const sid of ['', 'abc', who.sid.toUpperCase(), who.sid.slice(0, 63), `${who.sid}0`, 'f'.repeat(64), `${who.sid.slice(0, 63)}'`]) {
      expect((await h.get('/admin/accounts', `sid=${sid}`)).status, sid).toBe(401)
    }
  })
})

describe('TC-N01-03 Session cookie 屬性', () => {
  it('Set-Cookie 與 SDS 完全相同，Session 編號為 64 位十六進位，回應主體不含 Session 編號', async () => {
    const address = email('cookie')
    const r = await login(address, await requestCode(h, address))
    expect(r.setCookie).toHaveLength(1)
    expect(r.setCookie[0]).toMatch(/^sid=[0-9a-f]{64}; HttpOnly; Secure; SameSite=Lax; Path=\/; Max-Age=86400$/)
    const sid = sidOf(r.setCookie)!
    expect(r.text).not.toContain(sid)
    expect(await h.sql('SELECT 1 FROM sessions WHERE id = $1', [sid])).toHaveLength(1)
  })
})

describe('TC-N01-02 驗證碼與 Session 編號不出現在錯誤回應與日誌', () => {
  it('寄碼、輸錯、重寄過快、登入、/auth/me、登出、寄信失敗：4xx／5xx 不含驗證碼，日誌不含驗證碼與 Session 編號', async () => {
    h.clock.freeze(T0)
    const hasher = h.app.get(CodeHasher)
    const address = email('secret')
    const code = await requestCode(h, address)
    const errors = [
      await login(address, otherCode(code)),
      await h.post('/auth/code', { email: address }),
      await login(address, 'bad'),
      await h.post('/auth/login', { email: 'not-an-email', code }),
    ]
    const ok = await login(address, code)
    const sid = sidOf(ok.setCookie)!
    await h.get('/auth/me', `sid=${sid}`)
    errors.push(await login(address, code))
    await h.post('/auth/logout', {}, `sid=${sid}`)
    errors.push(await h.get('/auth/me', `sid=${sid}`))

    // 寄信失敗的路徑：固定產生的碼，確認不會被記錄
    const failing = email('secret-fail')
    const gen = vi.spyOn(hasher, 'generate').mockReturnValue('424242')
    h.mail.failNext()
    errors.push(await h.post('/auth/code', { email: failing }))
    gen.mockRestore()

    expect(errors.every((r) => r.status >= 400)).toBe(true)
    for (const r of errors) {
      expect(r.text).not.toContain(code)
      expect(r.text).not.toContain('424242')
    }
    const logs = h.logs.text
    expect(logs).not.toContain(code)
    expect(logs).not.toContain('424242')
    expect(logs).not.toContain(sid)
    expect(logs).not.toContain(hasher.hash(code).toString('hex'))
  })
})
