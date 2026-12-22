import { describe, expect, it } from 'vitest'
import { next, ORDER_ACTIONS, releasesStock, type OrderAction, type OrderRole } from '@server/orders/order-state-machine'
import { ORDER_STATUSES, type OrderStatus } from '@server/orders/order-status'

// U：訂單狀態機（server/src/orders/order-state-machine.ts）。
// 預期的轉換表依需求 FR-016～FR-020 與 SDS 3.3.1 另外寫一份，不讀程式裡的表，兩者逐格比對。

const ROLES: OrderRole[] = ['STUDENT', 'MERCHANT', 'ADMIN']
const TERMINAL: OrderStatus[] = ['COMPLETED', 'CANCELLED', 'UNCOLLECTED']

const EXPECTED: Record<OrderRole, Partial<Record<OrderStatus, Partial<Record<OrderAction, OrderStatus>>>>> = {
  MERCHANT: {
    PENDING_ACCEPTANCE: { accept: 'PREPARING', reject: 'CANCELLED' },
    PREPARING: { ready: 'READY_FOR_PICKUP', cancel: 'CANCELLED' },
    READY_FOR_PICKUP: { complete: 'COMPLETED', uncollected: 'UNCOLLECTED', cancel: 'CANCELLED' },
  },
  STUDENT: { PENDING_ACCEPTANCE: { cancel: 'CANCELLED' } },
  ADMIN: {},
}

const combos = ROLES.flatMap((role) =>
  ORDER_STATUSES.flatMap((status) => ORDER_ACTIONS.map((action) => ({ role, status, action }))),
)

describe('TC-016-02 狀態 × 動作 × 角色全部組合', () => {
  it('狀態與動作的列舉和需求相同（6 種狀態、6 種動作）', () => {
    expect([...ORDER_STATUSES].sort()).toEqual(
      ['CANCELLED', 'COMPLETED', 'PENDING_ACCEPTANCE', 'PREPARING', 'READY_FOR_PICKUP', 'UNCOLLECTED'],
    )
    expect([...ORDER_ACTIONS].sort()).toEqual(['accept', 'cancel', 'complete', 'ready', 'reject', 'uncollected'])
  })

  it(`${combos.length} 種組合逐一比對：表上的轉換成功，其餘一律 null`, () => {
    const mismatches = combos.filter(
      ({ role, status, action }) => next(status, status, action, role) !== (EXPECTED[role][status]?.[action] ?? null),
    )
    expect(mismatches).toEqual([])
    // 確認表上恰好 8 個合法轉換
    expect(combos.filter(({ role, status, action }) => next(status, status, action, role) !== null)).toHaveLength(8)
  })

  it('管理員什麼都不能做', () => {
    for (const { status, action } of combos) expect(next(status, status, action, 'ADMIN')).toBeNull()
  })

  it('TC-020-01 終止狀態（已完成、已取消、未取）不再改變', () => {
    for (const status of TERMINAL) {
      for (const action of ORDER_ACTIONS) for (const role of ROLES) expect(next(status, status, action, role)).toBeNull()
    }
  })
})

describe('TC-016-01 依狀態表轉換', () => {
  it('接單 → 備妥 → 完成', () => {
    expect(next('PENDING_ACCEPTANCE', 'PENDING_ACCEPTANCE', 'accept', 'MERCHANT')).toBe('PREPARING')
    expect(next('PREPARING', 'PREPARING', 'ready', 'MERCHANT')).toBe('READY_FOR_PICKUP')
    expect(next('READY_FOR_PICKUP', 'READY_FOR_PICKUP', 'complete', 'MERCHANT')).toBe('COMPLETED')
  })

  it('TC-020-01 只有可取餐能標記未取', () => {
    const from = ORDER_STATUSES.filter((s) => next(s, s, 'uncollected', 'MERCHANT') !== null)
    expect(from).toEqual(['READY_FOR_PICKUP'])
  })

  it('TC-017-01 學生只能取消待商家確認的訂單', () => {
    const from = ORDER_STATUSES.filter((s) => next(s, s, 'cancel', 'STUDENT') !== null)
    expect(from).toEqual(['PENDING_ACCEPTANCE'])
  })
})

describe('TC-016-03 預期狀態與目前狀態不同一律拒絕', () => {
  it('每個合法轉換配上其他 5 種預期狀態都回 null（即使轉換本身合法）', () => {
    for (const role of ROLES) {
      for (const [status, actions] of Object.entries(EXPECTED[role]) as Array<[OrderStatus, Record<string, OrderStatus>]>) {
        for (const action of Object.keys(actions) as OrderAction[]) {
          for (const expected of ORDER_STATUSES.filter((s) => s !== status)) {
            expect(next(status, expected, action, role), `${role} ${status}/${expected} ${action}`).toBeNull()
          }
        }
      }
    }
  })
})

describe('TC-018-03 只有待商家確認 → 已取消才加回可用量', () => {
  it('36 種「從 → 到」組合中只有一種加回', () => {
    const releasing = ORDER_STATUSES.flatMap((from) => ORDER_STATUSES.map((to) => [from, to] as const)).filter(([from, to]) =>
      releasesStock(from, to),
    )
    expect(releasing).toEqual([['PENDING_ACCEPTANCE', 'CANCELLED']])
  })

  it('製作中、可取餐取消；完成；未取：都不加回', () => {
    expect(releasesStock('PREPARING', 'CANCELLED')).toBe(false)
    expect(releasesStock('READY_FOR_PICKUP', 'CANCELLED')).toBe(false)
    expect(releasesStock('READY_FOR_PICKUP', 'COMPLETED')).toBe(false)
    expect(releasesStock('READY_FOR_PICKUP', 'UNCOLLECTED')).toBe(false)
  })
})
