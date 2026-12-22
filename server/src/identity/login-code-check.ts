import { timingSafeEqual } from 'node:crypto'

export interface LoginCodeRow {
  codeHash: Uint8Array
  expiresAt: Date
  failedAttempts: number
  usedAt: Date | null
}

export type CodeCheckResult = 'INVALID' | 'MISMATCH' | 'MATCH'

const MAX_FAILED_ATTEMPTS = 5

// 還能兌換：有這組碼、還沒用過、還沒到期、錯誤次數未滿
function isRedeemable(row: LoginCodeRow | null, now: Date): row is LoginCodeRow {
  if (row === null) return false
  if (row.usedAt !== null) return false
  if (now >= row.expiresAt) return false
  return row.failedAttempts < MAX_FAILED_ATTEMPTS
}

// 長度不同時 timingSafeEqual 會拋例外，所以先比長度
function sameHash(a: Uint8Array, b: Uint8Array): boolean {
  return a.byteLength === b.byteLength && timingSafeEqual(a, b)
}

export function checkCode(row: LoginCodeRow | null, codeHash: Uint8Array, now: Date): CodeCheckResult {
  if (!isRedeemable(row, now)) return 'INVALID'
  if (!sameHash(row.codeHash, codeHash)) return 'MISMATCH'
  return 'MATCH'
}

export function retryAfterSeconds(sentAt: Date, responseNow: Date): number {
  const remainingMs = sentAt.getTime() + 60_000 - responseNow.getTime()
  return Math.max(0, Math.ceil(remainingMs / 1_000))
}
