import { execFile, spawn } from 'node:child_process'
import { cp, mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import pg from 'pg'
import type { TestProject } from 'vitest/node'
import { runMigrations } from '@server/shared/migrate'
import { withDatabase } from './db-url'

// 整個 server 測試共用一個 PostgreSQL：先建立套用好 migration 的範本資料庫，
// 每個測試檔再從範本複製出自己的資料庫（support/server/db.ts），所以測試檔可以並行。

declare module 'vitest' {
  export interface ProvidedContext {
    pgAdminUrl: string
    pgTemplate: string
  }
}

const run = promisify(execFile)
const HERE = path.dirname(fileURLToPath(import.meta.url))
const MIGRATIONS = path.resolve(HERE, '../../../../server/migrations')
const USER = 'postgres'
const PASSWORD = 'whitebox'
const TEMPLATE = 'wb_template'

type Stop = () => Promise<void>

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

async function startPackage(dir: string, port: number): Promise<Stop> {
  const { default: EmbeddedPostgres } = await import('embedded-postgres')
  const db = new EmbeddedPostgres({
    databaseDir: dir,
    port,
    user: USER,
    password: PASSWORD,
    persistent: false,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => {},
    onError: () => {},
  })
  await db.initialise()
  await db.start()
  return async () => {
    await db.stop()
    await rm(dir, { recursive: true, force: true })
  }
}

// Windows 路徑含非 ASCII 字元時 initdb 會失敗：把執行檔複製到暫存資料夾自己啟動
async function startAsciiCopy(port: number): Promise<Stop> {
  const pkg = createRequire(import.meta.url).resolve('@embedded-postgres/windows-x64')
  const source = path.resolve(path.dirname(pkg), '..', 'native')
  const root = path.join(os.tmpdir(), 'campus-whitebox-pg')
  const native = path.join(root, 'native')
  if (!(await stat(path.join(native, 'bin', 'postgres.exe')).then(() => true, () => false))) {
    await rm(native, { recursive: true, force: true })
    await mkdir(root, { recursive: true })
    await cp(source, native, { recursive: true })
  }
  const data = path.join(root, `data-${process.pid}`)
  const pwfile = path.join(root, `pw-${process.pid}`)
  await rm(data, { recursive: true, force: true })
  await writeFile(pwfile, PASSWORD)
  await run(path.join(native, 'bin', 'initdb.exe'), [
    `--pgdata=${data}`,
    '--auth=password',
    `--username=${USER}`,
    '--encoding=UTF8',
    '--locale=C',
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
    server.once('close', () => reject(new Error(`PostgreSQL 提前結束：${log}`)))
  })
  return async () => {
    await run(path.join(native, 'bin', 'pg_ctl.exe'), ['stop', '-D', data, '-m', 'fast'])
    await rm(data, { recursive: true, force: true })
  }
}

export default async function setup(project: TestProject): Promise<Stop> {
  let adminUrl = process.env.WHITEBOX_DATABASE_URL
  let stop: Stop = async () => {}
  if (!adminUrl) {
    const port = await freePort()
    const dir = path.resolve(HERE, '../../.pg', `data-${process.pid}`)
    const nonAscii = process.platform === 'win32' && /[^\x00-\x7f]/.test(dir)
    stop = nonAscii ? await startAsciiCopy(port) : await startPackage(dir, port)
    adminUrl = `postgres://${USER}:${PASSWORD}@127.0.0.1:${port}/postgres`
  }

  const admin = new pg.Client({ connectionString: adminUrl })
  await admin.connect()
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${TEMPLATE}`)
    await admin.query(`CREATE DATABASE ${TEMPLATE}`)
  } finally {
    await admin.end()
  }
  // 範本用伺服器自己的 migration 程式與 SQL 建立，和正式部署相同
  await runMigrations(withDatabase(adminUrl, TEMPLATE), MIGRATIONS)

  project.provide('pgAdminUrl', adminUrl)
  project.provide('pgTemplate', TEMPLATE)
  return stop
}
