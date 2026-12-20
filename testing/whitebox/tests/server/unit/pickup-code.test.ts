import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PickupCodeGenerator } from '@server/orders/pickup-code.generator'

// U：取餐碼產生器（server/src/orders/pickup-code.generator.ts）。
// 以 mock 取代 node:crypto 的 randomInt，直接指定亂數，檢查邊界值與前導 0（STS 缺口 G-12）。

const randomInt = vi.hoisted(() => vi.fn())
vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>()
  return { ...actual, randomInt }
})

describe('TC-019-02 取餐碼為 4 位數字', () => {
  beforeEach(async () => {
    const actual = await vi.importActual<typeof import('node:crypto')>('node:crypto')
    randomInt.mockReset()
    randomInt.mockImplementation((min: number, max: number) => actual.randomInt(min, max))
  })

  it('亂數範圍是 0～9999（randomInt 的上限不含 10000）', () => {
    new PickupCodeGenerator().generate()
    expect(randomInt).toHaveBeenCalledWith(0, 10000)
  })

  it.each([
    [0, '0000'],
    [7, '0007'],
    [42, '0042'],
    [999, '0999'],
    [1000, '1000'],
    [9999, '9999'],
  ])('亂數 %i → "%s"（保留前導 0，固定 4 碼）', (value, code) => {
    randomInt.mockReturnValueOnce(value)
    expect(new PickupCodeGenerator().generate()).toBe(code)
  })

  it('實際產生 20,000 次：全部符合資料庫 CHECK ^[0-9]{4}$，且出現前導 0', () => {
    const gen = new PickupCodeGenerator()
    const codes = Array.from({ length: 20_000 }, () => gen.generate())
    expect(codes.every((c) => /^[0-9]{4}$/.test(c))).toBe(true)
    expect(codes.some((c) => c.startsWith('0'))).toBe(true)
    expect(new Set(codes).size).toBeGreaterThan(5000)
  })
})
