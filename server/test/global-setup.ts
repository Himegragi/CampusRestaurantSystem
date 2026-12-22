import { spawn, execFile } from 'node:child_process'
import { cp, mkdir, readdir, rm, stat } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { runMigrations } from '../src/shared/migrate'
import { selectTestDatabaseUrl } from './test-database-url'

const run = promisify(execFile)
const PG_USER = 'postgres'
const PG_PASSWORD = 'password'
const DB_NAME = 'campus_test'

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as net.AddressInfo
      srv.close(() => resolve(port))
    })
  })
}

async function createDatabase(port: number): Promise<void> {
  const { Client } = await import('pg')
  const c = new Client({ host: '127.0.0.1', port, user: PG_USER, password: PG_PASSWORD, database: 'postgres' })
  await c.connect()
  try {
    await c.query(`CREATE DATABASE ${DB_NAME}`)
  } finally {
    await c.end()
  }
}

type Stop = () => Promise<void>

// Windows 上資料庫剛關閉時檔案可能還沒釋放（EBUSY），所以要重試
const removeDir = (dir: string) => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

// 測試行程被強制終止時（例如 Stryker 結束 worker）來不及收尾，由下一次執行清掉它的 data-<pid>
async function removeStaleData(root: string, pgCtl: string): Promise<void> {
  for (const name of await readdir(root)) {
    const pid = /^data-(\d+)$/.exec(name)?.[1]
    if (!pid || isRunning(Number(pid))) continue
    const data = path.join(root, name)
    // 資料庫可能還在執行；已經停止時 pg_ctl 會失敗，可以忽略
    await run(pgCtl, ['stop', '-D', data, '-m', 'immediate', '-t', '5']).catch(() => {})
    // 其他行程可能同時在清同一個資料夾；清不掉就留給下一次，不影響這次測試
    await removeDir(data).catch(() => {})
  }
}

// 一般路徑：用 embedded-postgres 套件管理
async function startWithPackage(dir: string, port: number): Promise<Stop> {
  // 套件只有 ESM 型別，用變數名稱避免 tsc 的 moduleResolution 限制
  const name = 'embedded-postgres'
  const { default: EmbeddedPostgres } = await import(name)
  const pg = new EmbeddedPostgres({
    databaseDir: dir,
    port,
    user: PG_USER,
    password: PG_PASSWORD,
    // 資料夾由 setup 的收尾刪除：套件自己刪時不會重試，Windows 上檔案剛釋放時會失敗（EBUSY）
    persistent: true,
    initdbFlags: ['--encoding=UTF8'],
    onLog: () => {},
    onError: () => {},
  })
  await pg.initialise()
  await pg.start()
  await createDatabase(port)
  return () => pg.stop()
}

// Windows 專案路徑含非 ASCII 字元（例如中文資料夾）時，initdb 會因 ANSI 路徑轉換失敗。
// 改把二進位檔複製到 ASCII 的暫存路徑，自己呼叫 initdb / postgres。
async function startFromAsciiCopy(srcNative: string, port: number): Promise<Stop> {
  const root = path.join(os.tmpdir(), 'campus-pg-test')
  const native = path.join(root, 'native')
  const marker = path.join(native, 'bin', 'postgres.exe')
  const ok = await stat(marker).then(() => true, () => false)
  if (!ok) {
    await rm(native, { recursive: true, force: true })
    await mkdir(root, { recursive: true })
    await cp(srcNative, native, { recursive: true })
  }
  const pgCtl = path.join(native, 'bin', 'pg_ctl.exe')
  await removeStaleData(root, pgCtl)
  const data = path.join(root, `data-${process.pid}`)
  await removeDir(data)
  const pwfile = path.join(root, `pw-${process.pid}`)
  await (await import('node:fs/promises')).writeFile(pwfile, PG_PASSWORD)
  await run(path.join(native, 'bin', 'initdb.exe'), [
    `--pgdata=${data}`,
    '--auth=password',
    `--username=${PG_USER}`,
    '--encoding=UTF8',
    `--pwfile=${pwfile}`,
  ])
  await rm(pwfile, { force: true })

  const server = spawn(path.join(native, 'bin', 'postgres.exe'), ['-D', data, '-p', String(port)], {
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  await new Promise<void>((resolve, reject) => {
    let log = ''
    server.stderr.on('data', (chunk: Buffer) => {
      log += chunk.toString()
      if (log.includes('ready to accept connections')) resolve()
    })
    server.once('close', () => reject(new Error(`postgres 提前結束：${log}`)))
  })
  await createDatabase(port)
  return async () => {
    // 資料用完即丟，用 immediate 縮短收尾時間
    await run(pgCtl, ['stop', '-D', data, '-m', 'immediate'])
    await removeDir(data)
  }
}

export default async function setup(): Promise<Stop | void> {
  const externalUrl = selectTestDatabaseUrl(process.env)
  if (externalUrl) {
    process.env.DATABASE_URL = externalUrl
    await runMigrations(externalUrl)
    return
  }

  // Stryker 會同時開多個測試行程，各用一個資料夾，否則會互相刪除資料庫
  const suffix = process.env.STRYKER_MUTATOR_WORKER ? `-${process.pid}` : ''
  const dir = path.resolve(__dirname, `../.pg-test${suffix}`)
  await removeDir(dir)
  const port = await freePort()

  let stop: Stop
  const nonAscii = process.platform === 'win32' && /[^\x00-\x7f]/.test(dir)
  if (nonAscii) {
    const { createRequire } = await import('node:module')
    const pkg = createRequire(__filename).resolve('@embedded-postgres/windows-x64')
    stop = await startFromAsciiCopy(path.resolve(path.dirname(pkg), '..', 'native'), port)
  } else {
    stop = await startWithPackage(dir, port)
  }
  process.env.DATABASE_URL = `postgres://${PG_USER}:${PG_PASSWORD}@127.0.0.1:${port}/${DB_NAME}`
  await runMigrations(process.env.DATABASE_URL)

  return async () => {
    await stop()
    await removeDir(dir)
  }
}
