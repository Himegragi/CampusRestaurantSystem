import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const BASE_URL = process.env.BLACKBOX_BASE_URL ?? 'https://localhost'
export const MAILPIT_URL = process.env.BLACKBOX_MAILPIT_URL ?? 'http://127.0.0.1:8025'
/** 為 1 時執行需要等待 10 分鐘的測試（驗證碼逾期） */
export const SLOW = process.env.BLACKBOX_SLOW === '1'

export const HERE = dirname(dirname(fileURLToPath(import.meta.url)))
export const ROOT = join(HERE, '..', '..')
export const AUTH_DIR = join(HERE, '.auth')
export const ADMIN_STATE = join(AUTH_DIR, 'admin.json')
export const RUN_INFO = join(AUTH_DIR, 'run.json')
export const RESULTS_DIR = join(HERE, 'results')

export interface RunInfo {
  firstAdminEmail: string
  startedAt: string
}

export const runInfo = (): RunInfo => JSON.parse(readFileSync(RUN_INFO, 'utf8')) as RunInfo

/** 讀 .env 中的一個值（沒有檔案或沒有這個鍵時回傳 undefined） */
export function envValue(key: string): string | undefined {
  const file = join(ROOT, '.env')
  if (!existsSync(file)) return undefined
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = new RegExp(`^${key}=(.*)$`).exec(line.trim())
    if (m) return m[1].trim()
  }
  return undefined
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** 每次呼叫都不同的短字串，用在信箱、商家與商品名稱 */
export function uniq(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/** 一個只會在這次測試出現的信箱（Mailpit 以收件人搜尋驗證碼信） */
export const newEmail = (tag: string): string => `bb-${tag}-${uniq()}@campus.local`
