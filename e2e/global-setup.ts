import { request } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ADMIN_STATE, AUTH_DIR, BASE_URL, HERE, MAILPIT_URL, RUN_INFO, loginAPI, uniq } from './helpers'
import type { RunInfo } from './helpers'

const HOW_TO_START = [
  '系統沒有在執行。請先在專案根目錄：',
  '  cp .env.example .env     # 並把 LOGIN_CODE_SECRET 換成 openssl rand -hex 32 的結果',
  '  docker compose up --build -d --wait',
  '或直接執行 e2e/run.ps1（會自動建立 .env、重建系統並執行測試）。',
].join('\n')

function envValue(file: string, key: string): string | undefined {
  if (!existsSync(file)) return undefined
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = new RegExp(`^${key}=(.*)$`).exec(line.trim())
    if (m) return m[1].trim()
  }
  return undefined
}

export default async function globalSetup(): Promise<void> {
  const root = join(HERE, '..')
  const api = await request.newContext({ baseURL: BASE_URL, ignoreHTTPSErrors: true })
  try {
    const h = await api.get('/health')
    if (!h.ok()) throw new Error('health 回應不是 2xx')
    const body = (await h.json()) as { status?: string; db?: string }
    if (body.status !== 'ok' || body.db !== 'ok') throw new Error(`health 回應異常：${JSON.stringify(body)}`)
  } catch (e) {
    throw new Error(`無法連到 ${BASE_URL}/health（${(e as Error).message}）。\n${HOW_TO_START}`)
  }
  try {
    const m = await fetch(`${MAILPIT_URL}/api/v1/info`)
    if (!m.ok) throw new Error(`HTTP ${m.status}`)
  } catch (e) {
    throw new Error(`無法連到 Mailpit ${MAILPIT_URL}（${(e as Error).message}）。\n${HOW_TO_START}`)
  }

  // docker 不在 PATH 時，補上 Docker Desktop 的預設位置
  const env = { ...process.env }
  const dockerBin = 'D:\\Docker\\DockerDesktop\\resources\\bin'
  if (existsSync(dockerBin)) {
    const key = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'Path'
    env[key] = `${dockerBin};${env[key] ?? ''}`
  }
  const dotenv = join(root, '.env')
  const firstAdminEmail = envValue(dotenv, 'FIRST_ADMIN_EMAIL') ?? 'admin@campus.local'
  try {
    execFileSync('docker', ['compose', 'exec', '-T', 'app', 'node', 'dist/identity/seed-admin.js'], {
      cwd: root,
      env,
      stdio: 'pipe',
    })
  } catch (e) {
    const err = e as { stderr?: Buffer; message: string }
    throw new Error(`seed-admin 失敗：${err.stderr?.toString() || err.message}`)
  }

  mkdirSync(AUTH_DIR, { recursive: true })
  // 上一次執行留下的管理員登入狀態還有效就直接用（同一信箱 60 秒內不能重寄驗證碼）
  let admin = await request.newContext({ baseURL: BASE_URL, ignoreHTTPSErrors: true, storageState: existsSync(ADMIN_STATE) ? ADMIN_STATE : undefined })
  const me = await admin.get('/auth/me')
  if (!me.ok()) {
    await admin.dispose()
    admin = await request.newContext({ baseURL: BASE_URL, ignoreHTTPSErrors: true })
    await loginAPI(admin, firstAdminEmail)
  }
  // 情境 1 要用真實畫面登入管理員：另建一個新的管理員帳號（避免重用同一信箱撞到 60 秒限制）
  const stamp = uniq()
  const uiAdminEmail = `e2e-admin-${stamp}@campus.local`
  const created = await admin.post('/admin/accounts', { data: { email: uiAdminEmail, role: 'ADMIN' } })
  if (created.status() !== 201) throw new Error(`建立管理員帳號失敗：${created.status()} ${await created.text()}`)
  await admin.storageState({ path: ADMIN_STATE })
  await admin.dispose()
  const info: RunInfo = { firstAdminEmail, uiAdminEmail, stamp }
  writeFileSync(RUN_INFO, JSON.stringify(info, null, 2))
}
