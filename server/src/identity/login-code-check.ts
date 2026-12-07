import { timingSafeEqual } from 'node:crypto'

export interface LoginCodeRow {
  codeHash: Uint8Array
  expiresAt: Date
  failedAttempts: number
  usedAt: Date | null
}

export type CodeCheckResult = 'INVALID' | 'MISMATCH' | 'MATCH'

export function checkCode(row: LoginCodeRow | null, codeHash: Uint8Array, now: Date): CodeCheckResult {
  if (!row || row.usedAt !== null || now >= row.expiresAt || row.failedAttempts >= 5) {
    return 'INVALID'
  }
  if (row.codeHash.byteLength !== codeHash.byteLength || !timingSafeEqual(row.codeHash, codeHash)) {
    return 'MISMATCH'
  }
  return 'MATCH'
}

export function retryAfterSeconds(sentAt: Date, responseNow: Date): number {
  const remainingMs = sentAt.getTime() + 60_000 - responseNow.getTime()
  return Math.max(0, Math.ceil(remainingMs / 1_000))
}
