import { describe, expect, it } from 'vitest'
import { next, releasesStock, ORDER_ACTIONS, type OrderAction, type OrderRole } from '../src/orders/order-state-machine'
import { ORDER_STATUSES, type OrderStatus } from '../src/orders/order-status'

const ROLES: OrderRole[] = ['STUDENT', 'MERCHANT', 'ADMIN']

// SDS 3.3.1 轉換表
const ALLOWED: [OrderRole, OrderStatus, OrderAction, OrderStatus][] = [
  ['STUDENT', 'PENDING_ACCEPTANCE', 'cancel', 'CANCELLED'],
  ['MERCHANT', 'PENDING_ACCEPTANCE', 'reject', 'CANCELLED'],
  ['MERCHANT', 'PENDING_ACCEPTANCE', 'accept', 'PREPARING'],
  ['MERCHANT', 'PREPARING', 'cancel', 'CANCELLED'],
  ['MERCHANT', 'READY_FOR_PICKUP', 'cancel', 'CANCELLED'],
  ['MERCHANT', 'PREPARING', 'ready', 'READY_FOR_PICKUP'],
  ['MERCHANT', 'READY_FOR_PICKUP', 'complete', 'COMPLETED'],
  ['MERCHANT', 'READY_FOR_PICKUP', 'uncollected', 'UNCOLLECTED'],
]

describe('OrderStateMachine.next', () => {
  it.each(ALLOWED)('%s 對 %s 做 %s → %s', (role, from, action, to) => {
    expect(next(from, from, action, role)).toBe(to)
  })

  it('其餘「狀態 × 動作 × 角色」全部拒絕（含終止狀態）', () => {
    let checked = 0
    for (const status of ORDER_STATUSES)
      for (const action of ORDER_ACTIONS)
        for (const role of ROLES) {
          if (ALLOWED.some(([r, f, a]) => r === role && f === status && a === action)) continue
          expect(next(status, status, action, role), `${role} ${status} ${action}`).toBeNull()
          checked++
        }
    expect(checked).toBe(6 * 6 * 3 - ALLOWED.length)
  })

  it('預期狀態與目前狀態不同一律回 null（即使轉換本身合法）', () => {
    for (const [role, from, action] of ALLOWED)
      for (const expected of ORDER_STATUSES) {
        if (expected !== from) expect(next(from, expected, action, role)).toBeNull()
      }
  })

  it('ADMIN 什麼都不能做', () => {
    for (const status of ORDER_STATUSES)
      for (const action of ORDER_ACTIONS) expect(next(status, status, action, 'ADMIN')).toBeNull()
  })

  it('終止狀態不再改變', () => {
    for (const status of ['COMPLETED', 'CANCELLED', 'UNCOLLECTED'] as const)
      for (const action of ORDER_ACTIONS)
        for (const role of ROLES) expect(next(status, status, action, role)).toBeNull()
  })
})

describe('OrderStateMachine.releasesStock', () => {
  it('只有待商家確認 → 已取消才加回', () => {
    for (const from of ORDER_STATUSES)
      for (const to of ORDER_STATUSES) {
        expect(releasesStock(from, to), `${from} → ${to}`).toBe(from === 'PENDING_ACCEPTANCE' && to === 'CANCELLED')
      }
  })
})
