import { describe, expect, it } from 'vitest'
import { formatClock, formatMoney, formatTime, orderStatusLabel } from './format'

describe('format', () => {
  it('狀態標籤', () => {
    expect(orderStatusLabel).toEqual({
      PENDING_ACCEPTANCE: '待商家確認',
      PREPARING: '製作中',
      READY_FOR_PICKUP: '可取餐',
      COMPLETED: '已完成',
      CANCELLED: '已取消',
      UNCOLLECTED: '未取',
    })
  })
  it('金額', () => {
    expect(formatMoney(95)).toBe('NT$ 95')
    expect(formatMoney(1250)).toBe('NT$ 1,250')
  })
  it('時間用台北時區', () => {
    expect(formatTime('2026-12-07T06:05:00.000Z')).toBe('2026/12/07 14:05')
    expect(formatTime('2026-12-07T16:30:00.000Z')).toBe('2026/12/08 00:30')
    expect(formatClock('2026-12-07T06:05:00.000Z')).toBe('14:05')
    expect(formatTime(null)).toBe('—')
  })
})
