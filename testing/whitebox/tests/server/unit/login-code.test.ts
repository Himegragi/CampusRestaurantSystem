import { afterEach, describe, expect, it } from 'vitest'
import { CodeHasher } from '@server/identity/code-hasher'
import { isValidEmail, normalizeEmail } from '@server/identity/email'
import { checkCode, retryAfterSeconds, type LoginCodeRow } from '@server/identity/login-code-check'

// U：驗證碼的純函式（server/src/identity/login-code-check.ts、email.ts、code-hasher.ts）

const T = new Date('2026-12-20T02:00:00.000Z')
const EXPIRES = new Date(T.getTime() + 10 * 60_000)
const hasher = new CodeHasher()
const row = (over: Partial<LoginCodeRow> = {}): LoginCodeRow => ({
  codeHash: hasher.hash('123456'),
  expiresAt: EXPIRES,
  failedAttempts: 0,
  usedAt: null,
  ...over,
})
const right = hasher.hash('123456')
const wrong = hasher.hash('654321')

describe('TC-001-02 錯誤、逾期、已使用的驗證碼一律無效', () => {
  it('沒有驗證碼列：INVALID', () => {
    expect(checkCode(null, right, T)).toBe('INVALID')
  })

  it('已使用：即使碼正確也是 INVALID', () => {
    expect(checkCode(row({ usedAt: T }), right, T)).toBe('INVALID')
  })

  it('期限前 1 毫秒仍有效；恰好到期與到期後是 INVALID', () => {
    expect(checkCode(row(), right, new Date(EXPIRES.getTime() - 1))).toBe('MATCH')
    expect(checkCode(row(), right, EXPIRES)).toBe('INVALID')
    expect(checkCode(row(), right, new Date(EXPIRES.getTime() + 60_000))).toBe('INVALID')
  })

  it('碼不符是 MISMATCH（會被計為一次輸錯）；雜湊長度不同也不拋例外', () => {
    expect(checkCode(row(), wrong, T)).toBe('MISMATCH')
    expect(checkCode(row(), new Uint8Array(4), T)).toBe('MISMATCH')
  })
})

describe('TC-001-04 同一組碼輸錯 5 次後作廢', () => {
  it.each([0, 1, 2, 3, 4])('已錯 %i 次：仍區分相符與不符', (failedAttempts) => {
    expect(checkCode(row({ failedAttempts }), right, T)).toBe('MATCH')
    expect(checkCode(row({ failedAttempts }), wrong, T)).toBe('MISMATCH')
  })

  it.each([5, 6, 100])('已錯 %i 次：正確的碼也是 INVALID，錯的碼不再計為 MISMATCH', (failedAttempts) => {
    expect(checkCode(row({ failedAttempts }), right, T)).toBe('INVALID')
    expect(checkCode(row({ failedAttempts }), wrong, T)).toBe('INVALID')
  })
})

describe('TC-001-03 重寄等待秒數（Retry-After）', () => {
  it.each([
    [0, 60],
    [1, 60],
    [1_000, 59],
    [59_000, 1],
    [59_500, 1],
    [59_999, 1],
    [60_000, 0],
    [90_000, 0],
  ])('寄出後 %i 毫秒 → %i 秒', (elapsed, seconds) => {
    expect(retryAfterSeconds(T, new Date(T.getTime() + elapsed))).toBe(seconds)
  })
})

describe('TC-001-01 信箱正規化與驗證碼產生', () => {
  const secret = process.env.LOGIN_CODE_SECRET
  afterEach(() => {
    process.env.LOGIN_CODE_SECRET = secret
  })

  it('信箱去除前後空白並轉小寫（大寫建立的商家帳號可以用小寫登入）', () => {
    expect(normalizeEmail('  Shop.Owner@Campus.EDU ')).toBe('shop.owner@campus.edu')
    expect(isValidEmail(normalizeEmail('A@B.CO'))).toBe(true)
    for (const bad of ['', 'a', 'a@b', 'a b@c.d', '@c.d', 'a@.d', `${'x'.repeat(250)}@c.de`]) {
      expect(isValidEmail(normalizeEmail(bad)), bad).toBe(false)
    }
  })

  it('驗證碼是 6 位數字，保留前導 0；雜湊為 32 位元組且依密鑰而不同', () => {
    const codes = Array.from({ length: 5000 }, () => hasher.generate())
    expect(codes.every((c) => /^\d{6}$/.test(c))).toBe(true)
    expect(codes.some((c) => c.startsWith('0'))).toBe(true)
    expect(hasher.hash('000123')).toHaveLength(32)
    expect(hasher.hash('000123').equals(hasher.hash('000123'))).toBe(true)
    process.env.LOGIN_CODE_SECRET = 'another-secret-another-secret-0123456789'
    expect(new CodeHasher().hash('000123').equals(hasher.hash('000123'))).toBe(false)
  })

  it('密鑰缺少或不足 32 字元時無法建立（伺服器啟動失敗）', () => {
    process.env.LOGIN_CODE_SECRET = 'x'.repeat(31)
    expect(() => new CodeHasher()).toThrow()
    delete process.env.LOGIN_CODE_SECRET
    expect(() => new CodeHasher()).toThrow()
  })
})
