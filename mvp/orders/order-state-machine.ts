export type OrderStatus =
  | 'PENDING_ACCEPTANCE'
  | 'PREPARING'
  | 'READY_FOR_PICKUP'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'UNCOLLECTED'

type Action = 'accept' | 'reject' | 'cancel' | 'ready' | 'complete' | 'uncollected'
type Role = 'STUDENT' | 'MERCHANT' | 'ADMIN'

const merchantTransitions: Partial<Record<OrderStatus, Partial<Record<Action, OrderStatus>>>> = {
  PENDING_ACCEPTANCE: { accept: 'PREPARING', reject: 'CANCELLED' },
  PREPARING: { ready: 'READY_FOR_PICKUP', cancel: 'CANCELLED' },
  READY_FOR_PICKUP: { complete: 'COMPLETED', uncollected: 'UNCOLLECTED', cancel: 'CANCELLED' },
}

export function next(
  status: OrderStatus,
  expectedStatus: OrderStatus,
  action: Action,
  role: Role,
): OrderStatus | null {
  if (status !== expectedStatus) return null
  if (role === 'MERCHANT') return merchantTransitions[status]?.[action] ?? null
  if (role === 'STUDENT' && status === 'PENDING_ACCEPTANCE' && action === 'cancel') {
    return 'CANCELLED'
  }
  return null
}
