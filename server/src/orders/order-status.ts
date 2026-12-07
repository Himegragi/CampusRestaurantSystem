export const ORDER_STATUSES = [
  'PENDING_ACCEPTANCE',
  'PREPARING',
  'READY_FOR_PICKUP',
  'COMPLETED',
  'CANCELLED',
  'UNCOLLECTED',
] as const

export type OrderStatus = (typeof ORDER_STATUSES)[number]
