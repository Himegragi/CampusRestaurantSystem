// docker compose 與資料庫通道。
//
// 資料庫沒有對外開 port（只有 proxy 開 80/443），所以在 app 容器裡啟動一個 node 程序，
// 用 app 已安裝的 pg 套件連線，從 stdin 收 JSON 指令、從 stdout 回 JSON 結果。
// 不修改任何檔案：程序只存在記憶體，測試結束就結束。
import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { ROOT, sleep } from './env.mjs'

export function dockerEnv() {
  const env = { ...process.env }
  // docker 不在 PATH 時，補上 Docker Desktop 的常見位置
  const extra = [process.env.NOFRAMEWORK_DOCKER_BIN, 'D:\\Docker\\DockerDesktop\\resources\\bin', 'C:\\Program Files\\Docker\\Docker\\resources\\bin']
    .filter((p) => p && existsSync(p))
  if (extra.length > 0) {
    const sep = process.platform === 'win32' ? ';' : ':'
    const key = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
    env[key] = `${extra.join(sep)}${sep}${env[key] ?? ''}`
  }
  return env
}

/** 執行 docker compose；inherit 為 true 時輸出直接印在畫面上 */
export function compose(args, { inherit = false } = {}) {
  try {
    return execFileSync('docker', ['compose', ...args], {
      cwd: ROOT,
      env: dockerEnv(),
      stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
  } catch (e) {
    throw new Error(`docker compose ${args.join(' ')} 失敗：${e.stderr || e.message}`)
  }
}

/** app 服務從 since 之後的系統運作日誌 */
export function appLogsSince(since) {
  // 留 2 秒誤差，避免容器與本機時鐘的些微差距漏掉開頭幾行
  const from = new Date(since.getTime() - 2000).toISOString()
  return compose(['logs', '--no-color', '--no-log-prefix', '--since', from, 'app'])
}

/** 部署步驟：建立第一位管理員（FR-002；可重複執行） */
export function seedAdmin() {
  return compose(['exec', '-T', 'app', 'node', 'dist/identity/seed-admin.js'])
}

// 在 app 容器內執行的程式（CommonJS）。application_name 以 nf- 開頭，計算「被擋住的請求」時排除自己。
const AGENT = String.raw`
const { Pool, Client } = require('pg');
const readline = require('readline');
const url = process.env.DATABASE_URL;
const pool = new Pool({ connectionString: url, application_name: 'nf-agent', max: 4 });
pool.on('error', () => {});
const conns = new Map();
const send = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const errOf = (e) => ({ message: String((e && e.message) || e), code: e && e.code, constraint: e && e.constraint });
const asResult = (r) => ({ rows: r.rows, rowCount: r.rowCount, command: r.command });
async function handle(m) {
  if (m.op === 'query') return asResult(await pool.query(m.sql, m.params || []));
  if (m.op === 'open') {
    const c = new Client({ connectionString: url, application_name: 'nf-hold' });
    c.on('error', () => {});
    await c.connect();
    conns.set(m.conn, c);
    const r = await c.query('SELECT pg_backend_pid() AS pid');
    return { pid: r.rows[0].pid };
  }
  if (m.op === 'exec') {
    const c = conns.get(m.conn);
    if (!c) throw new Error('沒有這條連線：' + m.conn);
    return asResult(await c.query(m.sql, m.params || []));
  }
  if (m.op === 'close') {
    const c = conns.get(m.conn);
    conns.delete(m.conn);
    if (c) await c.end();
    return {};
  }
  if (m.op === 'appDbTimezone') {
    // 用系統自己的 Db 類別（dist/shared/db.js）開連線，查它的連線時區
    const { Db } = require('/app/dist/shared/db.js');
    const db = new Db();
    try {
      const r = await db.query('SHOW TimeZone');
      return { timezone: r.rows[0].TimeZone };
    } finally {
      await db.onModuleDestroy();
    }
  }
  throw new Error('不認得的指令：' + m.op);
}
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch (e) { return; }
  handle(m).then((result) => send({ id: m.id, ok: true, result }), (e) => send({ id: m.id, ok: false, error: errOf(e) }));
});
rl.on('close', () => {
  Promise.all([...conns.values()].map((c) => c.end().catch(() => {})))
    .then(() => pool.end())
    .finally(() => process.exit(0));
});
pool.query('SELECT 1').then(() => send({ ready: true }), (e) => { send({ ready: false, error: errOf(e) }); process.exit(1); });
`

// 被 pid 直接或間接擋住、而且不是測試自己的連線（application_name 不是 nf-*）的後端數量
const BLOCKED_SQL = `
WITH RECURSIVE w(pid) AS (
  SELECT a.pid FROM pg_stat_activity a WHERE $1::int = ANY(pg_blocking_pids(a.pid))
  UNION
  SELECT a.pid FROM pg_stat_activity a JOIN w ON w.pid = ANY(pg_blocking_pids(a.pid))
)
SELECT count(*)::int AS n FROM w JOIN pg_stat_activity a USING (pid) WHERE a.application_name NOT LIKE 'nf-%'`

/** 一條自己開的交易連線：用來先拿到鎖，讓系統的請求照指定的順序排隊 */
export class Held {
  constructor(agent, conn, pid) {
    this.agent = agent
    this.conn = conn
    /** 這條連線在 PostgreSQL 的後端編號 */
    this.pid = pid
    this.closed = false
  }
  exec(sql, params = []) {
    return this.agent.send({ op: 'exec', conn: this.conn, sql, params })
  }
  commit() {
    return this.exec('COMMIT')
  }
  async close() {
    if (this.closed) return
    this.closed = true
    // 結束連線時，未提交的交易自動回滾、鎖釋放
    await this.agent.send({ op: 'close', conn: this.conn }).catch(() => {})
  }
}

export class DbAgent {
  static async start() {
    const code = `eval(Buffer.from('${Buffer.from(AGENT, 'utf8').toString('base64')}','base64').toString('utf8'))`
    const child = spawn('docker', ['compose', 'exec', '-T', 'app', 'node', '-e', code], {
      cwd: ROOT,
      env: dockerEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const agent = new DbAgent(child)
    await agent.ready
    return agent
  }

  constructor(child) {
    this.child = child
    this.seq = 0
    this.pending = new Map()
    this.stderr = ''
    this.closed = false
    let settle
    this.ready = new Promise((resolve, reject) => {
      settle = { resolve, reject }
    })
    this.settle = settle
    const timer = setTimeout(() => settle.reject(new Error('資料庫通道 30 秒內沒有就緒')), 30_000)
    this.ready.then(
      () => clearTimeout(timer),
      () => clearTimeout(timer),
    )
    createInterface({ input: child.stdout }).on('line', (line) => this.onLine(line))
    child.stderr.on('data', (d) => {
      this.stderr += d
    })
    child.on('error', (e) => this.fail(e))
    child.on('exit', (code) => this.fail(new Error(`資料庫通道已結束（exit ${code}）${this.stderr.trim() ? `：${this.stderr.trim()}` : ''}`)))
  }

  fail(err) {
    this.closed = true
    this.settle.reject(err)
    for (const p of this.pending.values()) p.reject(err)
    this.pending.clear()
  }

  onLine(line) {
    let m
    try {
      m = JSON.parse(line)
    } catch {
      return
    }
    if ('ready' in m) {
      if (m.ready) this.settle.resolve()
      else this.settle.reject(new Error(`資料庫通道無法連線：${m.error?.message}`))
      return
    }
    const p = this.pending.get(m.id)
    if (!p) return
    this.pending.delete(m.id)
    if (m.ok) p.resolve(m.result)
    else {
      const e = new Error(`SQL 失敗：${m.error.message}`)
      e.code = m.error.code
      e.constraint = m.error.constraint
      p.reject(e)
    }
  }

  send(msg) {
    if (this.closed) return Promise.reject(new Error('資料庫通道已關閉'))
    const id = ++this.seq
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.child.stdin.write(`${JSON.stringify({ id, ...msg })}\n`)
    })
  }

  /** 以連線池執行一句 SQL（自動提交）；回傳 { rows, rowCount, command } */
  query(sql, params = []) {
    return this.send({ op: 'query', sql, params })
  }

  async rows(sql, params) {
    return (await this.query(sql, params)).rows
  }

  async one(sql, params) {
    return (await this.query(sql, params)).rows[0]
  }

  /** 第一列第一欄 */
  async value(sql, params) {
    const row = (await this.query(sql, params)).rows[0]
    return row === undefined ? undefined : Object.values(row)[0]
  }

  /** 開一條新連線並 BEGIN */
  async begin() {
    const conn = `c${++this.seq}`
    const { pid } = await this.send({ op: 'open', conn })
    const h = new Held(this, conn, pid)
    await h.exec('BEGIN')
    return h
  }

  /** 系統有幾個請求正被 pid 這條連線（直接或間接）擋住 */
  async blockedBy(pid) {
    return this.value(BLOCKED_SQL, [pid])
  }

  /** 等到系統至少有 n 個請求被 pid 擋住（代表那些請求已經進入交易、在排隊等鎖） */
  async waitBlocked(pid, n, timeoutMs = 15_000) {
    const deadline = Date.now() + timeoutMs
    let seen = 0
    while (Date.now() < deadline) {
      seen = await this.blockedBy(pid)
      if (seen >= n) return seen
      await sleep(30)
    }
    throw new Error(`等了 ${timeoutMs} ms，只有 ${seen} 個請求在等鎖（預期 ${n} 個）`)
  }

  /** 系統的 Db 類別開出的連線使用的時區 */
  async appDbTimezone() {
    return (await this.send({ op: 'appDbTimezone' })).timezone
  }

  async stop() {
    if (this.closed) return
    this.child.stdin.end()
    const exited = new Promise((r) => this.child.once('exit', r))
    const result = await Promise.race([exited.then(() => 'exit'), sleep(5000).then(() => 'timeout')])
    if (result === 'timeout') this.child.kill()
    this.closed = true
  }
}
