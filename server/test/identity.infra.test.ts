import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { CodeHasher } from '../src/identity/code-hasher'
import { MailpitEmailSender, RecordingEmailSender } from '../src/identity/email-sender'
import { seedAdmin } from '../src/identity/seed-admin'
import { Db } from '../src/shared/db'
import { insertMerchant, makeDb, resetIdentityTables } from './helpers'

describe('MailpitEmailSender', () => {
  let server: http.Server
  let status = 200
  let received: { method?: string; url?: string; body?: any } = {}
  const saved = { url: process.env.MAILPIT_URL, from: process.env.MAIL_FROM }

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        received = { method: req.method, url: req.url, body: JSON.parse(Buffer.concat(chunks).toString()) }
        res.statusCode = status
        res.end('{}')
      })
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    process.env.MAILPIT_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    process.env.MAIL_FROM = 'from@campus.test'
  })
  afterAll(async () => {
    process.env.MAILPIT_URL = saved.url
    process.env.MAIL_FROM = saved.from
    await new Promise((r) => server.close(r))
  })
  beforeEach(() => {
    status = 200
    received = {}
  })

  it('以正確的網址與內容呼叫 Mailpit', async () => {
    await new MailpitEmailSender().send('to@example.com', '主旨', '內文 123456')
    expect(received.method).toBe('POST')
    expect(received.url).toBe('/api/v1/send')
    expect(received.body).toEqual({
      From: { Email: 'from@campus.test' },
      To: [{ Email: 'to@example.com' }],
      Subject: '主旨',
      Text: '內文 123456',
    })
  })

  it('非 2xx 與連線失敗都會拋錯，且訊息不含內文', async () => {
    status = 500
    const err = await new MailpitEmailSender().send('to@example.com', 's', 'SECRET-CODE').catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(String(err.message)).not.toContain('SECRET-CODE')

    process.env.MAILPIT_URL = 'http://127.0.0.1:1'
    await expect(new MailpitEmailSender().send('to@example.com', 's', 't')).rejects.toThrow()
    process.env.MAILPIT_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
})

describe('RecordingEmailSender', () => {
  it('記錄信件，failNext 只失敗一次，failAlways 持續失敗', async () => {
    const s = new RecordingEmailSender()
    await s.send('a@b.co', 's', 't')
    s.failNext()
    await expect(s.send('a@b.co', 's', 't')).rejects.toThrow()
    await s.send('a@b.co', 's2', 't2')
    expect(s.sent.map((m) => m.subject)).toEqual(['s', 's2'])
    s.failAlways = true
    await expect(s.send('a@b.co', 's', 't')).rejects.toThrow()
  })
})

describe('CodeHasher', () => {
  it('密鑰缺少或過短時建構失敗', () => {
    const saved = process.env.LOGIN_CODE_SECRET
    try {
      delete process.env.LOGIN_CODE_SECRET
      expect(() => new CodeHasher()).toThrow('LOGIN_CODE_SECRET')
      process.env.LOGIN_CODE_SECRET = 'short'
      expect(() => new CodeHasher()).toThrow('LOGIN_CODE_SECRET')
    } finally {
      process.env.LOGIN_CODE_SECRET = saved
    }
  })

  it('hash 固定為 32 位元組且可重現；generate 為 6 位數字', () => {
    const h = new CodeHasher()
    expect(h.hash('123456')).toHaveLength(32)
    expect(h.hash('123456').equals(h.hash('123456'))).toBe(true)
    expect(h.hash('123456').equals(h.hash('123457'))).toBe(false)
    for (let i = 0; i < 200; i++) expect(h.generate()).toMatch(/^\d{6}$/)
  })
})

describe('seedAdmin', () => {
  let db: Db
  beforeAll(() => {
    db = makeDb().db
  })
  beforeEach(() => resetIdentityTables(db))
  afterEach(() => undefined)
  afterAll(() => db.onModuleDestroy())

  const url = () => process.env.DATABASE_URL!

  it('建立管理員、正規化信箱，重複執行冪等', async () => {
    expect(await seedAdmin(url(), ' Root@Example.COM ')).toBe('CREATED')
    expect(await seedAdmin(url(), 'root@example.com')).toBe('EXISTS')
    const { rows } = await db.query('SELECT email, role FROM accounts')
    expect(rows).toEqual([{ email: 'root@example.com', role: 'ADMIN' }])
  })

  it('信箱格式不正確時拋錯', async () => {
    await expect(seedAdmin(url(), 'nope')).rejects.toThrow('格式')
  })

  it('信箱屬於非管理員帳號時拋錯且不修改', async () => {
    const mid = await insertMerchant(db)
    await db.query(`INSERT INTO accounts (email, role, merchant_id) VALUES ('shop@example.com', 'MERCHANT', $1)`, [mid])
    await db.query(`INSERT INTO accounts (email, role) VALUES ('stu@example.com', 'STUDENT')`)
    await expect(seedAdmin(url(), 'shop@example.com')).rejects.toThrow('商家')
    await expect(seedAdmin(url(), 'stu@example.com')).rejects.toThrow('學生')
    const { rows } = await db.query('SELECT role FROM accounts ORDER BY id')
    expect(rows.map((r) => r.role)).toEqual(['MERCHANT', 'STUDENT'])
  })
})
