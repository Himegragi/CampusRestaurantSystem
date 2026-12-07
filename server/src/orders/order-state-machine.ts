import type { OrderStatus } from './order-status'

export type OrderAction = 'accept' | 'reject' | 'cancel' | 'ready' | 'complete' | 'uncollected'
export type OrderRole = 'STUDENT' | 'MERCHANT' | 'ADMIN'

export const ORDER_ACTIONS: readonly OrderAction[] = ['accept', 'reject', 'cancel', 'ready', 'complete', 'uncollected']

// SDS 3.3.1 轉換表（商家部分）
const merchantTransitions: Partial<Record<OrderStatus, Partial<Record<OrderAction, OrderStatus>>>> = {
  PENDING_ACCEPTANCE: { accept: 'PREPARING', reject: 'CANCELLED' },
  PREPARING: { ready: 'READY_FOR_PICKUP', cancel: 'CANCELLED' },
  READY_FOR_PICKUP: { complete: 'COMPLETED', uncollected: 'UNCOLLECTED', cancel: 'CANCELLED' },
}

// 預期狀態與目前狀態不同，或轉換不在表上，一律回 null
export function next(
  status: OrderStatus,
  expectedStatus: OrderStatus,
  action: OrderAction,
  role: OrderRole,
): OrderStatus | null {
  if (status !== expectedStatus) return null
  if (role === 'MERCHANT') return merchantTransitions[status]?.[action] ?? null
  if (role === 'STUDENT' && status === 'PENDING_ACCEPTANCE' && action === 'cancel') return 'CANCELLED'
  return null
}

// 只有待商家確認被取消（學生取消或商家拒單）才加回可用量（FR-018）
export function releasesStock(from: OrderStatus, to: OrderStatus): boolean {
  return from === 'PENDING_ACCEPTANCE' && to === 'CANCELLED'
}
