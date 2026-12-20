import { request } from '@playwright/test'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { seedAdmin } from './lib/docker'
import { ADMIN_STATE, AUTH_DIR, BASE_URL, MAILPIT_URL, RUN_INFO, envValue } from './lib/env'
import type { RunInfo } from './lib/env'
import { mailCount, waitCode } from './lib/mail'

const HOW_TO_START = [
  '系統沒有在執行。請在 testing/blackbox/ 執行 .\\run.ps1（會建立 .env、重建系統並執行測試），',
  '或先在專案根目錄 docker compose up --build -d --wait，再在 testing/blackbox/ 執行 npm test。',
].join('\n')

export default async function globalSetup(): Promise<void> {
  const api = await request.newContext({ baseURL: BASE_URL, ignoreHTTPSErrors: true })
  try {
    try {
      const h = await api.get('/health')
      const body = (await h.json()) as { status?: string; db?: string }
      if (!h.ok() || body.status !== 'ok' || body.db !== 'ok') throw new Error(`health 回應異常：${h.status()} ${JSON.stringify(body)}`)
    } catch (e) {
      throw new Error(`無法連到 ${BASE_URL}/health（${(e as Error).message}）。\n${HOW_TO_START}`)
    }
    try {
      const m = await fetch(`${MAILPIT_URL}/api/v1/info`)
      if (!m.ok) throw new Error(`HTTP ${m.status}`)
    } catch (e) {
      throw new Error(`無法連到 Mailpit ${MAILPIT_URL}（${(e as Error).message}）。\n${HOW_TO_START}`)
    }
  } finally {
    await api.dispose()
  }

  // 部署步驟：建立第一位管理員（可重複執行）
  seedAdmin()
  const firstAdminEmail = (envValue('FIRST_ADMIN_EMAIL') ?? 'admin@campus.local').trim().toLowerCase()

  mkdirSync(AUTH_DIR, { recursive: true })
  // 上次留下的管理員 Session 還有效就沿用（同一信箱 60 秒內不能重寄驗證碼）
  let admin = await request.newContext({
    baseURL: BASE_URL,
    ignoreHTTPSErrors: true,
    storageState: existsSync(ADMIN_STATE) ? ADMIN_STATE : undefined,
  })
  try {
    const me = await admin.get('/auth/me')
    if (!me.ok() || ((await me.json()) as { role?: string }).role !== 'ADMIN') {
      await admin.dispose()
      admin = await request.newContext({ baseURL: BASE_URL, ignoreHTTPSErrors: true })
      const before = await mailCount(firstAdminEmail)
      const r = await admin.post('/auth/code', { data: { email: firstAdminEmail } })
      if (r.status() !== 202) {
        throw new Error(`第一位管理員寄碼回 ${r.status()}：${await r.text()}（60 秒內重寄會被拒，請稍候再執行）`)
      }
      const code = await waitCode(firstAdminEmail, before)
      const l = await admin.post('/auth/login', { data: { email: firstAdminEmail, code } })
      if (!l.ok()) throw new Error(`第一位管理員登入失敗：${l.status()} ${await l.text()}`)
    }
    await admin.storageState({ path: ADMIN_STATE })
  } finally {
    await admin.dispose()
  }
  const info: RunInfo = { firstAdminEmail, startedAt: new Date().toISOString() }
  writeFileSync(RUN_INFO, JSON.stringify(info, null, 2))
}
