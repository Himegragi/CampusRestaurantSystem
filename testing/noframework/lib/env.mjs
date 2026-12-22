// 路徑、設定與小工具。沒有任何第三方套件。
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** testing/noframework/ */
export const HERE = join(dirname(fileURLToPath(import.meta.url)), '..')
/** 專案根目錄 */
export const ROOT = join(HERE, '..', '..')
export const RESULTS_DIR = join(HERE, 'results')

export const BASE_URL = process.env.NOFRAMEWORK_BASE_URL ?? 'https://localhost'
export const MAILPIT_URL = process.env.NOFRAMEWORK_MAILPIT_URL ?? 'http://127.0.0.1:8025'

/** 讀專案根目錄 .env 中的一個值；沒有檔案或沒有這個鍵時回傳 undefined */
export function envValue(key) {
  const file = join(ROOT, '.env')
  if (!existsSync(file)) return undefined
  for (const raw of readFileSync(file, 'utf8').replace(/^﻿/, '').split(/\r?\n/)) {
    const i = raw.indexOf('=')
    if (i > 0 && !raw.trimStart().startsWith('#') && raw.slice(0, i).trim() === key) return raw.slice(i + 1).trim()
  }
  return undefined
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 每次呼叫都不同的短字串（只含 0-9a-z），用在信箱、商家與商品名稱 */
export const uniq = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** 一個只會在這次測試出現的信箱（Mailpit 以收件人搜尋驗證碼信）；全小寫，與系統正規化後保存的值相同 */
export const newEmail = (tag) => `nf-${tag.toLowerCase()}-${uniq()}@campus.local`
