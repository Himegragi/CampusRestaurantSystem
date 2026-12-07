import { describe, expect, it } from 'vitest'
import { checkCode, retryAfterSeconds, type LoginCodeRow } from './login-code-check'

const sentAt = new Date('2026-12-01T00:00:00Z')
const expiresAt = new Date(sentAt.getTime() + 600_000)
const codeHash = Buffer.alloc(32, 1)
const wrongHash = Buffer.alloc(32, 2)
const row: LoginCodeRow = { codeHash, expiresAt, failedAttempts: 0, usedAt: null }

describe('checkCode', () => {
  it('有效期限前且已錯四次，仍區分相符與不符', () => {
    const lastAttempt = { ...row, failedAttempts: 4 }
    const now = new Date(expiresAt.getTime() - 1)
    expect(checkCode(lastAttempt, Buffer.from(codeHash), now)).toBe('MATCH')
    expect(checkCode(lastAttempt, wrongHash, now)).toBe('MISMATCH')
  })

  it('缺列、已使用、恰好到期或已錯五次，一律無效', () => {
    for (const candidate of [codeHash, wrongHash]) {
      expect(checkCode(null, candidate, sentAt)).toBe('INVALID')
      expect(checkCode({ ...row, usedAt: sentAt }, candidate, sentAt)).toBe('INVALID')
      expect(checkCode(row, candidate, expiresAt)).toBe('INVALID')
      expect(checkCode({ ...row, failedAttempts: 5 }, candidate, sentAt)).toBe('INVALID')
    }
  })
})

describe('retryAfterSeconds', () => {
  it('以回應時刻計算，未滿一秒進位，冷卻結束回傳零', () => {
    const after = (ms: number) => new Date(sentAt.getTime() + ms)
    expect(retryAfterSeconds(sentAt, sentAt)).toBe(60)
    expect(retryAfterSeconds(sentAt, after(45_000))).toBe(15)
    expect(retryAfterSeconds(sentAt, after(59_500))).toBe(1)
    expect(retryAfterSeconds(sentAt, after(60_000))).toBe(0)
    expect(retryAfterSeconds(sentAt, after(65_000))).toBe(0)
    expect(retryAfterSeconds(after(60_000), after(65_000))).toBe(55)
  })
})
