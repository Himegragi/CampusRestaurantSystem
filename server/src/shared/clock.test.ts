import { describe, expect, it } from 'vitest'
import { FixedClock } from './clock'

describe('FixedClock', () => {
  it('回傳設定的時間，且可用 set 更新', () => {
    const clock = new FixedClock(new Date('2026-01-01T00:00:00Z'))
    expect(clock.now().toISOString()).toBe('2026-01-01T00:00:00.000Z')
    clock.set(new Date('2026-02-01T00:00:00Z'))
    expect(clock.now().toISOString()).toBe('2026-02-01T00:00:00.000Z')
  })
})
