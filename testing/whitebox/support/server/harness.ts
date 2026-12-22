import 'reflect-metadata'
import type { INestApplication, LoggerService } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { AddressInfo } from 'node:net'
import pg from 'pg'
import { inject } from 'vitest'
import { AppModule } from '@server/app.module'
import { EMAIL_SENDER, RecordingEmailSender } from '@server/identity/email-sender'
import { CLOCK, type Clock } from '@server/shared/clock'
import { Db } from '@server/shared/db'
import { withDatabase } from './db-url'

// 白箱整合測試的執行環境：真實 PostgreSQL（每個測試檔一個資料庫）+ 完整 AppModule，
// 只替換三樣東西：時鐘（可凍結、快轉）、寄信（記錄在記憶體）、日誌（收集起來檢查）。

/** 預設走真實時間；freeze 後固定，advance 快轉 */
export class TestClock implements Clock {
  private fixed: number | null = null
  now(): Date {
    return new Date(this.fixed ?? Date.now())
  }
  freeze(at: Date | string | number = Date.now()): void {
    this.fixed = new Date(at).getTime()
  }
  advance(ms: number): void {
    this.fixed = (this.fixed ?? Date.now()) + ms
  }
  release(): void {
    this.fixed = null
  }
}

const show = (v: unknown): string =>
  typeof v === 'string' ? v : v instanceof Error ? (v.stack ?? v.message) : JSON.stringify(v)

/** 收集 Nest Logger 的所有輸出（含 AllExceptionsFilter 的錯誤堆疊、送單日誌） */
export class LogCapture implements LoggerService {
  readonly lines: string[] = []
  private add(level: string, message: unknown, rest: unknown[]): void {
    this.lines.push([level, show(message), ...rest.map(show)].join(' '))
  }
  log(m: unknown, ...r: unknown[]) { this.add('LOG', m, r) }
  error(m: unknown, ...r: unknown[]) { this.add('ERROR', m, r) }
  warn(m: unknown, ...r: unknown[]) { this.add('WARN', m, r) }
  debug(m: unknown, ...r: unknown[]) { this.add('DEBUG', m, r) }
  verbose(m: unknown, ...r: unknown[]) { this.add('VERBOSE', m, r) }
  fatal(m: unknown, ...r: unknown[]) { this.add('FATAL', m, r) }
  get text(): string {
    return this.lines.join('\n')
  }
  /**
   * 第 from 行之後，含有 token（驗證碼、取餐碼）的日誌行。
   * 先去掉 UUID、時間與數字編號欄位，避免和 4 位或 6 位數字的碼碰巧相同。
   */
  linesWith(token: string, from = 0): string[] {
    const re = new RegExp(`(?<![0-9])${token}(?![0-9])`)
    return this.lines.slice(from).filter((l) =>
      re.test(
        l
          .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, '<uuid>')
          .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?/g, '<time>')
          .replace(/"(orderId|merchantId|studentId|status)":\d+/g, '"$1":<n>'),
      ),
    )
  }
  /** 送單日誌（OrderSubmission）解析成物件 */
  submissions(): Array<Record<string, unknown>> {
    const out: Array<Record<string, unknown>> = []
    for (const l of this.lines) {
      const i = l.indexOf('{"time"')
      if (l.includes('OrderSubmission') && i >= 0) out.push(JSON.parse(l.slice(i, l.lastIndexOf('}') + 1)))
    }
    return out
  }
}

export interface Res<T = any> {
  status: number
  headers: Headers
  setCookie: string[]
  text: string
  body: T
}

export interface CallOptions {
  cookie?: string
  body?: unknown
  headers?: Record<string, string>
}

let seq = 0

async function createDatabase(): Promise<string> {
  const adminUrl = inject('pgAdminUrl')
  const name = `wb_${process.pid}_${Date.now().toString(36)}_${seq++}`
  const admin = new pg.Client({ connectionString: adminUrl })
  await admin.connect()
  try {
    // 多個測試檔同時從範本複製時，PostgreSQL 可能回「範本正被使用」：稍等重試
    for (let attempt = 0; ; attempt++) {
      try {
        await admin.query(`CREATE DATABASE ${name} TEMPLATE ${inject('pgTemplate')}`)
        break
      } catch (e) {
        if (attempt >= 20) throw e
        await new Promise((r) => setTimeout(r, 100 + Math.random() * 200))
      }
    }
  } finally {
    await admin.end()
  }
  return name
}

export class Harness {
  private constructor(
    readonly app: INestApplication,
    readonly base: string,
    readonly db: Db,
    readonly pool: pg.Pool,
    readonly clock: TestClock,
    readonly mail: RecordingEmailSender,
    readonly logs: LogCapture,
    private readonly dbName: string,
  ) {}

  /** 建立新資料庫並啟動完整後端；module 可加入額外的測試用 controller */
  static async start(opts: { imports?: any[] } = {}): Promise<Harness> {
    const dbName = await createDatabase()
    const url = withDatabase(inject('pgAdminUrl'), dbName)
    process.env.DATABASE_URL = url // Db 在建構時讀取
    const clock = new TestClock()
    const mail = new RecordingEmailSender()
    const logs = new LogCapture()
    const mod = await Test.createTestingModule({ imports: [AppModule, ...(opts.imports ?? [])] })
      .overrideProvider(CLOCK)
      .useValue(clock)
      .overrideProvider(EMAIL_SENDER)
      .useValue(mail)
      .setLogger(logs)
      .compile()
    const app = mod.createNestApplication()
    app.useLogger(logs)
    await app.listen(0, '127.0.0.1')
    const { port } = app.getHttpServer().address() as AddressInfo
    // 測試自己的連線也固定 Asia/Taipei，與 Db 相同
    const pool = new pg.Pool({ connectionString: url, options: '-c TimeZone=Asia/Taipei', max: 20 })
    return new Harness(app, `http://127.0.0.1:${port}`, app.get(Db), pool, clock, mail, logs, dbName)
  }

  async call<T = any>(method: string, path: string, opts: CallOptions = {}): Promise<Res<T>> {
    const headers: Record<string, string> = { ...opts.headers }
    if (opts.cookie) headers.cookie = opts.cookie
    let body: string | undefined
    if (method !== 'GET') {
      headers['content-type'] ??= 'application/json'
      body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body ?? {})
    }
    const res = await fetch(this.base + path, { method, headers, body, redirect: 'manual' })
    const text = await res.text()
    let parsed: unknown = undefined
    try {
      parsed = text ? JSON.parse(text) : undefined
    } catch {
      parsed = undefined
    }
    return { status: res.status, headers: res.headers, setCookie: res.headers.getSetCookie(), text, body: parsed as T }
  }

  get<T = any>(path: string, cookie?: string) {
    return this.call<T>('GET', path, { cookie })
  }
  post<T = any>(path: string, body?: unknown, cookie?: string, headers?: Record<string, string>) {
    return this.call<T>('POST', path, { body, cookie, headers })
  }
  patch<T = any>(path: string, body?: unknown, cookie?: string) {
    return this.call<T>('PATCH', path, { body, cookie })
  }

  /** 直接查詢資料庫（白箱：用來準備資料與核對寫入結果） */
  async sql<R extends pg.QueryResultRow = any>(text: string, params: unknown[] = []): Promise<R[]> {
    return (await this.pool.query<R>(text, params)).rows
  }

  /** 取得獨立連線，用來持有鎖、製造並行的先後順序 */
  client(): Promise<pg.PoolClient> {
    return this.pool.connect()
  }

  /** 等到至少 n 個連線卡在等鎖（確認並行請求已經排隊） */
  async waitLockWaiters(n: number, timeoutMs = 10_000): Promise<void> {
    const until = Date.now() + timeoutMs
    for (;;) {
      const [{ c }] = await this.sql<{ c: number }>(
        `SELECT count(*)::int AS c FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      )
      if (c >= n) return
      if (Date.now() > until) throw new Error(`等不到 ${n} 個等鎖的連線（目前 ${c}）`)
      await new Promise((r) => setTimeout(r, 20))
    }
  }

  async close(): Promise<void> {
    await this.app.close()
    await this.pool.end()
    const admin = new pg.Client({ connectionString: inject('pgAdminUrl') })
    await admin.connect()
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${this.dbName} WITH (FORCE)`)
    } finally {
      await admin.end()
    }
  }
}
