import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../src/app.module'
import { AccountService } from '../src/identity/account.service'
import { CodeHasher } from '../src/identity/code-hasher'
import { EMAIL_SENDER, RecordingEmailSender } from '../src/identity/email-sender'
import { LoginCodeRepository } from '../src/identity/login-code.repository'
import { CLOCK, FixedClock } from '../src/shared/clock'
import { Db } from '../src/shared/db'
import { insertMerchant, resetIdentityTables, T0 } from './helpers'

// 讓測試在固定時間點之外，也能指定接下來幾次 now() 的回傳值
class ScriptedClock extends FixedClock {
  queue: Date[] = []
  now(): Date {
    return this.queue.shift() ?? super.now()
  }
}

// 第 n 次寄信前先執行 hook（可等待、可推進時鐘、可拋錯模擬失敗）
class HookSender extends RecordingEmailSender {
  hooks: Array<(() => Promise<void> | void) | undefined> = []
  calls = 0
  async send(to: string, subject: string, text: string): Promise<void> {
    const hook = this.hooks[this.calls++]
    if (hook) await hook()
    return super.send(to, subject, text)
  }
}

const at = (ms: number) => new Date(T0.getTime() + ms)
const SEC = 1000
const EMAIL = 'student@example.com'
const CODE_RE = /\d{6}/
const COOKIE_ATTRS = 'HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=86400'

describe('Identity HTTP（登入、授權、安全）', () => {
  let app: INestApplication
  let server: ReturnType<INestApplication['getHttpServer']>
  let db: Db
  let clock: ScriptedClock
  let sender: HookSender
  const responses: string[] = []

  beforeAll(async () => {
    clock = new ScriptedClock(T0)
    sender = new HookSender()
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CLOCK)
      .useValue(clock)
      .overrideProvider(EMAIL_SENDER)
      .useValue(sender)
      .compile()
    app = mod.createNestApplication()
    await app.init()
    server = app.getHttpServer()
    db = app.get(Db)
  })
  afterAll(async () => {
    await app.close()
  })
  beforeEach(async () => {
    await resetIdentityTables(db)
    clock.set(T0)
    clock.queue = []
    sender.sent.length = 0
    sender.hooks = []
    sender.calls = 0
    sender.failAlways = false
    responses.length = 0
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const track = <T extends { text: string; headers: unknown }>(res: T): T => {
    responses.push(res.text, JSON.stringify(res.headers))
    return res
  }
  const post = async (url: string, body: unknown = {}, cookie?: string) => {
    const r = request(server).post(url)
    if (cookie) r.set('Cookie', cookie)
    return track(await r.send(body as object))
  }
  const get = async (url: string, cookie?: string) => {
    const r = request(server).get(url)
    if (cookie) r.set('Cookie', cookie)
    return track(await r.send())
  }
  const requestCode = (email = EMAIL) => post('/auth/code', { email })
  const lastCode = (): string => {
    const m = CODE_RE.exec(sender.sent[sender.sent.length - 1].text)
    return m![0]
  }
  const wrongOf = (code: string) => (code === '000000' ? '000001' : '000000')
  const login = (code: string, email = EMAIL) => post('/auth/login', { email, code })
  const cookieOf = (res: { headers: Record<string, unknown> }): string => {
    const raw = (res.headers['set-cookie'] as unknown as string[])[0]
    return raw.split(';')[0]
  }
  // 以信箱登入並回傳 cookie；商家與管理員帳號需先建立
  const loginAs = async (email: string): Promise<string> => {
    expect((await requestCode(email)).status).toBe(202)
    const res = await login(lastCode(), email)
    expect(res.status).toBe(200)
    return cookieOf(res)
  }
  const makeAdmin = async (email = 'admin@example.com') => {
    await app.get(AccountService).createAccount({ email, role: 'ADMIN' })
    return loginAs(email)
  }
  const dbOne = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows[0]
  const failedAttempts = async () =>
    (await dbOne('SELECT failed_attempts FROM login_codes WHERE email = $1', [EMAIL])).failed_attempts as number
  const sessionCount = async () => Number((await dbOne('SELECT count(*) FROM sessions')).count)

  describe('FR-001 驗證碼兌換', () => {
    it('INVALID：缺列與到期都回 422，且不寫入任何資料', async () => {
      const res = await login('123456')
      expect(res.status).toBe(422)
      expect(res.body).toEqual({ code: 'CODE_INVALID', message: '驗證碼錯誤或已失效' })
      expect(Number((await dbOne('SELECT count(*) FROM login_codes')).count)).toBe(0)

      await requestCode()
      const code = lastCode()
      clock.set(at(10 * 60 * SEC)) // 恰好到期
      expect((await login(wrongOf(code))).status).toBe(422)
      expect(await failedAttempts()).toBe(0)
      expect((await login(code)).status).toBe(422)
      expect(await sessionCount()).toBe(0)
    })

    it('MISMATCH：前 5 次有效輸錯各提交 +1，第 6 次不再加計；之後正確碼也是 422', async () => {
      await requestCode()
      const code = lastCode()
      for (let i = 1; i <= 5; i++) {
        expect((await login(wrongOf(code))).status).toBe(422)
        expect(await failedAttempts()).toBe(i)
      }
      expect((await login(wrongOf(code))).status).toBe(422)
      expect(await failedAttempts()).toBe(5)
      expect((await login(code)).status).toBe(422)
      expect(await sessionCount()).toBe(0)
    })

    it('MATCH：建立學生帳號與 Session，之後重送同一組碼為 INVALID 且不變更資料', async () => {
      await requestCode()
      const code = lastCode()
      const res = await login(code)
      expect(res.status).toBe(200)
      expect(res.body).toEqual({ role: 'STUDENT' })
      expect(await sessionCount()).toBe(1)
      expect((await login(code)).status).toBe(422)
      expect((await login(wrongOf(code))).status).toBe(422)
      expect(await failedAttempts()).toBe(0)
      expect(await sessionCount()).toBe(1)
    })

    it('兩次同時兌換同一組正確碼：一個 200、一個 422，只有一筆 Session', async () => {
      await requestCode()
      const code = lastCode()
      const results = await Promise.all([login(code), login(code)])
      expect(results.map((r) => r.status).sort()).toEqual([200, 422])
      expect(await sessionCount()).toBe(1)
    })

    it('格式錯誤回 400 VALIDATION_ERROR（信箱、非 6 位數字、缺欄位）', async () => {
      for (const body of [
        { email: 'nope', code: '123456' },
        { email: EMAIL, code: '12345' },
        { email: EMAIL, code: 'abcdef' },
        { email: EMAIL },
        { code: '123456' },
        { email: EMAIL, code: 123456 },
      ]) {
        const res = await post('/auth/login', body)
        expect(res.status).toBe(400)
        expect(res.body.code).toBe('VALIDATION_ERROR')
      }
    })
  })

  describe('FR-001 寄碼與重寄倒數', () => {
    it('首次寄碼 202 空本文，信件含 6 位碼與 10 分鐘', async () => {
      const res = await requestCode()
      expect(res.status).toBe(202)
      expect(res.text).toBe('')
      expect(sender.sent).toHaveLength(1)
      expect(sender.sent[0].to).toBe(EMAIL)
      expect(sender.sent[0].text).toMatch(/\d{6}/)
      expect(sender.sent[0].text).toContain('10 分鐘')
    })

    it('信箱格式不符回 400', async () => {
      expect((await post('/auth/code', { email: 'bad' })).status).toBe(400)
      expect((await post('/auth/code', {})).status).toBe(400)
      expect((await post('/auth/code', { email: 5 })).status).toBe(400)
    })

    it('59.5 秒重寄 429、Retry-After: 1，舊碼保留且不寄信', async () => {
      await requestCode()
      const old = lastCode()
      clock.set(at(59_500))
      const res = await requestCode()
      expect(res.status).toBe(429)
      expect(res.headers['retry-after']).toBe('1')
      expect(res.body).toEqual({ code: 'RESEND_TOO_SOON', message: '請稍後再重新寄送驗證碼' })
      expect(sender.sent).toHaveLength(1)
      expect((await login(old)).status).toBe(200)
    })

    it('恰滿 60 秒可重寄：舊碼作廢，新碼只能登入一次', async () => {
      await requestCode()
      const old = lastCode()
      clock.set(at(60 * SEC))
      expect((await requestCode()).status).toBe(202)
      const fresh = lastCode()
      expect((await login(old)).status).toBe(422) // 舊碼已被覆寫（若與新碼偶然相同則下一行會成功，機率可忽略）
      expect(await failedAttempts()).toBe(1)
      expect((await login(fresh)).status).toBe(200)
      expect((await login(fresh)).status).toBe(422)
    })

    it('舊碼已使用後，滿 60 秒重寄的新碼仍可登入一次', async () => {
      await requestCode()
      expect((await login(lastCode())).status).toBe(200)
      clock.set(at(60 * SEC))
      expect((await requestCode()).status).toBe(202)
      const fresh = lastCode()
      expect((await login(fresh)).status).toBe(200)
      expect((await login(fresh)).status).toBe(422)
    })

    it('重抽用盡仍是舊碼時回 503，保留原列且不寄信', async () => {
      const hasher = app.get(CodeHasher)
      const generate = vi.spyOn(hasher, 'generate').mockReturnValue('111111')
      expect((await requestCode()).status).toBe(202)
      const readCode = () => dbOne('SELECT * FROM login_codes WHERE email = $1', [EMAIL])
      const before = await readCode()

      clock.set(at(60 * SEC))
      const res = await requestCode()
      expect(res.status).toBe(503)
      expect(res.body.code).toBe('EMAIL_SEND_FAILED')
      expect(res.headers['retry-after']).toBe('0')
      expect(generate).toHaveBeenCalledTimes(12)
      expect(sender.calls).toBe(1)
      expect(await readCode()).toEqual(before)
    })

    it('新碼與舊碼相同時重抽（雜湊與舊的不同）', async () => {
      const hasher = app.get(CodeHasher)
      const spy = vi.spyOn(hasher, 'generate').mockReturnValueOnce('111111')
      await requestCode()
      expect(lastCode()).toBe('111111')
      const oldHash = (await dbOne('SELECT code_hash FROM login_codes WHERE email = $1', [EMAIL])).code_hash as Buffer
      clock.set(at(60 * SEC))
      spy.mockReturnValueOnce('111111') // 製造碰撞，第二次呼叫回到真實亂數
      expect((await requestCode()).status).toBe(202)
      const fresh = lastCode()
      expect(fresh).not.toBe('111111')
      const newHash = (await dbOne('SELECT code_hash FROM login_codes WHERE email = $1', [EMAIL])).code_hash as Buffer
      expect(newHash.equals(oldHash)).toBe(false)
      expect((await login(fresh)).status).toBe(200)
    })

    it('兩個首次並行請求：只寄出一封，一個 202、另一個 429 且 Retry-After: 60', async () => {
      const results = await Promise.all([requestCode(), requestCode()])
      expect(results.map((r) => r.status).sort()).toEqual([202, 429])
      const tooSoon = results.find((r) => r.status === 429)!
      expect(tooSoon.headers['retry-after']).toBe('60')
      expect(sender.sent).toHaveLength(1)
    })

    it('等待鎖時時間跨過 60 秒：取得鎖後以當時時間判斷，可以寄', async () => {
      await requestCode()
      clock.set(at(30 * SEC))
      const repo = app.get(LoginCodeRepository)
      let release!: () => void
      const gate = new Promise<void>((r) => (release = r))
      let held!: () => void
      const holding = new Promise<void>((r) => (held = r))
      const holder = db.transaction(async (tx) => {
        await repo.lockForIssue(tx, EMAIL)
        held()
        await gate
        return { commit: false, value: 0 }
      })
      await holding
      const pending = requestCode() // 卡在 advisory lock
      for (let i = 0; i < 200; i++) {
        const n = Number(
          (await dbOne(`SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`)).count,
        )
        if (n > 0) break
        await new Promise((r) => setTimeout(r, 10))
      }
      clock.set(at(60 * SEC))
      release()
      await holder
      expect((await pending).status).toBe(202)
      expect(sender.sent).toHaveLength(2)
    })

    it('寄信在 sent_at 後 45 秒失敗：503、Retry-After: 15，冷卻仍生效', async () => {
      sender.hooks[0] = () => {
        clock.set(at(45 * SEC))
        throw new Error('寄信失敗')
      }
      const res = await requestCode()
      expect(res.status).toBe(503)
      expect(res.headers['retry-after']).toBe('15')
      expect(res.body.code).toBe('EMAIL_SEND_FAILED')
      expect(Number((await dbOne('SELECT count(*) FROM login_codes')).count)).toBe(1)
      clock.set(at(46 * SEC))
      expect((await requestCode()).status).toBe(429)
    })

    it('寄信失敗但回應產生時已滿 60 秒：Retry-After: 0', async () => {
      sender.hooks[0] = () => {
        clock.set(at(60 * SEC))
        throw new Error('寄信失敗')
      }
      const res = await requestCode()
      expect(res.status).toBe(503)
      expect(res.headers['retry-after']).toBe('0')
    })

    it('429 到回應產生時冷卻已滿：Retry-After: 0', async () => {
      await requestCode()
      clock.queue = [at(59_500), at(60 * SEC)] // 交易內判斷 59.5 秒，產生回應時 60 秒
      const res = await requestCode()
      expect(res.status).toBe(429)
      expect(res.headers['retry-after']).toBe('0')
    })

    it('第 60 秒另一請求已重寄、第 65 秒舊寄信才失敗：503、Retry-After: 55', async () => {
      let release!: () => void
      const gate = new Promise<void>((r) => (release = r))
      let started!: () => void
      const sending = new Promise<void>((r) => (started = r))
      sender.hooks[0] = async () => {
        started()
        await gate
        throw new Error('寄信失敗')
      }
      const first = requestCode() // 第 0 秒寫入並提交，寄信卡住
      await sending
      clock.set(at(60 * SEC))
      expect((await requestCode()).status).toBe(202) // 並行請求在第 60 秒重寄成功
      clock.set(at(65 * SEC))
      release()
      const res = await first
      expect(res.status).toBe(503)
      expect(res.headers['retry-after']).toBe('55')
    })

    it('回應與信箱是否已有帳號無關', async () => {
      await app.get(AccountService).createAccount({ email: 'admin@example.com', role: 'ADMIN' })
      const a = await requestCode('admin@example.com')
      const b = await requestCode('stranger@example.com')
      expect(a.status).toBe(b.status)
      expect(a.text).toBe(b.text)
    })
  })

  describe('FR-002 角色與授權', () => {
    it('沒有 Session 時每個受保護端點都回 401', async () => {
      for (const res of [
        await post('/auth/logout'),
        await get('/auth/me'),
        await get('/admin/accounts'),
        await post('/admin/accounts', { email: 'x@example.com', role: 'ADMIN' }),
      ]) {
        expect(res.status).toBe(401)
        expect(res.body.code).toBe('UNAUTHENTICATED')
      }
      expect((await get('/auth/me', 'sid=' + 'a'.repeat(64))).status).toBe(401)
      expect((await get('/auth/me', 'sid=garbage')).status).toBe(401)
    })

    it('三種角色呼叫 /auth/me 與 /admin/*', async () => {
      const merchantId = await insertMerchant(db)
      await app.get(AccountService).createAccount({ email: 'shop@example.com', role: 'MERCHANT', merchantId })
      const student = await loginAs('s@example.com')
      const merchant = await loginAs('shop@example.com')
      const admin = await makeAdmin()

      expect((await get('/auth/me', student)).body).toMatchObject({ email: 's@example.com', role: 'STUDENT', merchantId: null })
      expect((await get('/auth/me', merchant)).body).toMatchObject({ role: 'MERCHANT', merchantId })
      expect((await get('/auth/me', admin)).body).toMatchObject({ role: 'ADMIN', merchantId: null })

      for (const cookie of [student, merchant]) {
        const list = await get('/admin/accounts', cookie)
        expect(list.status).toBe(403)
        expect(list.body.code).toBe('FORBIDDEN')
        const create = await post('/admin/accounts', { email: 'z@example.com', role: 'ADMIN' }, cookie)
        expect(create.status).toBe(403)
      }
      expect(Number((await dbOne(`SELECT count(*) FROM accounts WHERE email = 'z@example.com'`)).count)).toBe(0)

      const list = await get('/admin/accounts', admin)
      expect(list.status).toBe(200)
      expect(list.body.map((a: { role: string }) => a.role).sort()).toEqual(['ADMIN', 'MERCHANT'])
    })

    it('請求本文帶的角色與商家編號一律忽略', async () => {
      await requestCode()
      const res = await post('/auth/login', { email: EMAIL, code: lastCode(), role: 'ADMIN', merchantId: 1 })
      expect(res.body).toEqual({ role: 'STUDENT' })
      const me = await get('/auth/me', cookieOf(res))
      expect(me.body.role).toBe('STUDENT')
      expect((await get('/admin/accounts', cookieOf(res))).status).toBe(403)
    })

    it('管理員建立帳號：201、重複商家 409、ADMIN 帶 merchantId 400、不存在商家 404、重複信箱 409', async () => {
      const admin = await makeAdmin()
      const merchantId = await insertMerchant(db)
      const ok = await post('/admin/accounts', { email: 'A@x.com', role: 'MERCHANT', merchantId }, admin)
      expect(ok.status).toBe(201)
      expect(ok.body).toEqual({ accountId: expect.any(Number) })

      const dup = await post('/admin/accounts', { email: 'b@x.com', role: 'MERCHANT', merchantId }, admin)
      expect(dup.status).toBe(409)
      expect(dup.body.code).toBe('MERCHANT_HAS_ACCOUNT')
      expect((await post('/admin/accounts', { email: 'a@x.com', role: 'ADMIN' }, admin)).body.code).toBe('EMAIL_TAKEN')
      expect((await post('/admin/accounts', { email: 'c@x.com', role: 'ADMIN', merchantId }, admin)).status).toBe(400)
      expect((await post('/admin/accounts', { email: 'd@x.com', role: 'MERCHANT', merchantId: 9999 }, admin)).status).toBe(404)
      for (const body of [
        { email: 'e@x.com', role: 'STUDENT' },
        { email: 'e@x.com', role: 'MERCHANT' },
        { email: 'e@x.com', role: 'MERCHANT', merchantId: '1' },
        { email: 'bad', role: 'ADMIN' },
        { role: 'ADMIN' },
      ]) {
        expect((await post('/admin/accounts', body, admin)).status).toBe(400)
      }
    })

    it('大寫信箱建立的商家帳號，以小寫信箱登入得到 MERCHANT 與 merchantId', async () => {
      const admin = await makeAdmin()
      const merchantId = await insertMerchant(db)
      await post('/admin/accounts', { email: 'Shop@Example.COM', role: 'MERCHANT', merchantId }, admin)
      await requestCode('shop@example.com')
      const res = await login(lastCode(), 'shop@example.com')
      expect(res.body).toEqual({ role: 'MERCHANT' })
      expect((await get('/auth/me', cookieOf(res))).body).toMatchObject({ role: 'MERCHANT', merchantId })
    })

    it('Session 24 小時後到期回 401', async () => {
      const cookie = await loginAs(EMAIL)
      clock.set(at(24 * 3600 * SEC - 1))
      expect((await get('/auth/me', cookie)).status).toBe(200)
      clock.set(at(24 * 3600 * SEC))
      expect((await get('/auth/me', cookie)).status).toBe(401)
    })

    it('登出：204、清除 cookie，再用舊 cookie 回 401', async () => {
      const cookie = await loginAs(EMAIL)
      const res = await post('/auth/logout', {}, cookie)
      expect(res.status).toBe(204)
      expect((res.headers['set-cookie'] as unknown as string[])[0]).toBe('sid=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0')
      expect(await sessionCount()).toBe(0)
      expect((await get('/auth/me', cookie)).status).toBe(401)
    })
  })

  describe('NFR-001 安全', () => {
    it('Set-Cookie 屬性完全相符，主體不含 Session 編號', async () => {
      await requestCode()
      const res = await login(lastCode())
      const raw = (res.headers['set-cookie'] as unknown as string[])
      expect(raw).toHaveLength(1)
      const sid = (await dbOne('SELECT id FROM sessions')).id as string
      expect(raw[0]).toBe(`sid=${sid}; ${COOKIE_ATTRS}`)
      expect(sid).toMatch(/^[0-9a-f]{64}$/)
      expect(res.text).not.toContain(sid)
      expect(res.body).toEqual({ role: 'STUDENT' })
    })

    it('任何 4xx、5xx 回應都不含驗證碼', async () => {
      await requestCode()
      const code = lastCode()
      const bad = wrongOf(code)
      await login(bad)
      await login('12345')
      await requestCode() // 429
      sender.failAlways = true
      clock.set(at(60 * SEC))
      const failed = await requestCode() // 503（新碼已寫入）
      expect(failed.status).toBe(503)
      await post('/auth/code', { email: 'bad' })
      await get('/auth/me')
      const sentCodes = [code]
      for (const text of responses) {
        for (const c of sentCodes) expect(text).not.toContain(c)
      }
      expect(failed.text).not.toMatch(CODE_RE)
    })

    it('日誌不含驗證碼與 Session 編號', async () => {
      const lines: string[] = []
      const capture = (chunk: unknown) => {
        lines.push(String(chunk))
        return true
      }
      vi.spyOn(process.stdout, 'write').mockImplementation(capture as never)
      vi.spyOn(process.stderr, 'write').mockImplementation(capture as never)
      for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const) {
        vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(' ')))
      }
      await requestCode()
      const code = lastCode()
      sender.failAlways = true
      clock.set(at(60 * SEC))
      await requestCode()
      sender.failAlways = false
      await login(wrongOf(code))
      clock.set(at(120 * SEC))
      await requestCode()
      const fresh = lastCode()
      const ok = await login(fresh)
      const sid = (await dbOne('SELECT id FROM sessions')).id as string
      await get('/auth/me', cookieOf(ok))
      await post('/auth/logout', {}, cookieOf(ok))
      vi.restoreAllMocks()
      const joined = lines.join('\n')
      expect(joined).not.toContain(code)
      expect(joined).not.toContain(fresh)
      expect(joined).not.toContain(sid)
    })
  })

  describe('JSON-only 與錯誤格式', () => {
    it('表單與純文字請求回 415', async () => {
      const form = await request(server).post('/auth/code').type('form').send({ email: EMAIL })
      expect(form.status).toBe(415)
      expect(form.body).toEqual({ code: 'UNSUPPORTED_MEDIA_TYPE', message: '只接受 JSON 請求' })
      const text = await request(server).post('/auth/code').type('text').send(`{"email":"${EMAIL}"}`)
      expect(text.status).toBe(415)
      const none = await request(server).post('/auth/logout')
      expect(none.status).toBe(415)
      const put = await request(server).put('/admin/accounts').type('form').send('a=1')
      expect(put.status).toBe(415)
      expect(sender.sent).toHaveLength(0)
    })

    it('application/json 可帶 charset', async () => {
      const res = await request(server)
        .post('/auth/code')
        .set('Content-Type', 'application/json; charset=utf-8')
        .send(JSON.stringify({ email: EMAIL }))
      expect(res.status).toBe(202)
    })

    it('JSON 格式錯誤回 400 VALIDATION_ERROR', async () => {
      const res = await request(server).post('/auth/code').set('Content-Type', 'application/json').send('{bad')
      expect(res.status).toBe(400)
      expect(res.body).toEqual({ code: 'VALIDATION_ERROR', message: '請求內容不正確' })
    })
  })
})
