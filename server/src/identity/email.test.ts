import { describe, expect, it } from 'vitest'
import { isValidEmail, normalizeEmail } from './email'

describe('normalizeEmail', () => {
  it('去除前後空白並轉小寫', () => {
    expect(normalizeEmail('  Alice@Example.COM \n')).toBe('alice@example.com')
  })
})

describe('isValidEmail', () => {
  it('接受一般信箱', () => {
    expect(isValidEmail('a@b.co')).toBe(true)
    expect(isValidEmail('first.last+tag@school.edu.tw')).toBe(true)
  })
  it('拒絕格式不正確的字串', () => {
    for (const bad of ['', 'abc', 'a@b', 'a@@b.co', 'a b@c.co', '@b.co', 'a@.co', 'a@b.', 'a@b..co']) {
      expect(isValidEmail(bad), bad).toBe(false)
    }
  })
  it('長度上限 254', () => {
    const domain = '@example.com'
    expect(isValidEmail('a'.repeat(254 - domain.length) + domain)).toBe(true)
    expect(isValidEmail('a'.repeat(255 - domain.length) + domain)).toBe(false)
  })
})
