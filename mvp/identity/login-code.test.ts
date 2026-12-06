import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkCode, retryAfterSeconds, type LoginCodeRow } from './login-code.ts'

const sentAt = new Date('2026-12-01T00:00:00Z')
const expiresAt = new Date(sentAt.getTime() + 600_000)
const codeHash = Buffer.alloc(32, 1)
const wrongHash = Buffer.alloc(32, 2)
const row: LoginCodeRow = { codeHash, expiresAt, failedAttempts: 0, usedAt: null }

test('有效期限前且已錯四次，仍區分相符與不符', () => {
  const lastAttempt = { ...row, failedAttempts: 4 }
  const now = new Date(expiresAt.getTime() - 1)
  assert.equal(checkCode(lastAttempt, Buffer.from(codeHash), now), 'MATCH')
  assert.equal(checkCode(lastAttempt, wrongHash, now), 'MISMATCH')
})

test('缺列、已使用、恰好到期或已錯五次，一律無效', () => {
  for (const candidate of [codeHash, wrongHash]) {
    assert.equal(checkCode(null, candidate, sentAt), 'INVALID')
    assert.equal(checkCode({ ...row, usedAt: sentAt }, candidate, sentAt), 'INVALID')
    assert.equal(checkCode(row, candidate, expiresAt), 'INVALID')
    assert.equal(checkCode({ ...row, failedAttempts: 5 }, candidate, sentAt), 'INVALID')
  }
})

test('重寄倒數以回應時刻計算，未滿一秒進位，冷卻結束回傳零', () => {
  const after = (ms: number) => new Date(sentAt.getTime() + ms)
  assert.equal(retryAfterSeconds(sentAt, sentAt), 60)
  assert.equal(retryAfterSeconds(sentAt, after(45_000)), 15)
  assert.equal(retryAfterSeconds(sentAt, after(59_500)), 1)
  assert.equal(retryAfterSeconds(sentAt, after(60_000)), 0)
  assert.equal(retryAfterSeconds(sentAt, after(65_000)), 0)
  assert.equal(retryAfterSeconds(after(60_000), after(65_000)), 55)
})
