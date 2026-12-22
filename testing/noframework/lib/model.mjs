// 系統對外 API 的資料形狀與狀態表（需求 §5.4、SDS 3.3.1、3.3.3）

export const STATUSES = ['PENDING_ACCEPTANCE', 'PREPARING', 'READY_FOR_PICKUP', 'COMPLETED', 'CANCELLED', 'UNCOLLECTED']
export const TERMINAL = ['COMPLETED', 'CANCELLED', 'UNCOLLECTED']
export const MERCHANT_ACTIONS = ['accept', 'reject', 'cancel', 'ready', 'complete', 'uncollected']
export const ROLES = ['STUDENT', 'MERCHANT', 'ADMIN']

export const TIME_FIELDS = ['createdAt', 'acceptedAt', 'readyAt', 'completedAt', 'cancelledAt', 'uncollectedAt']

/** 每個狀態寫入的時間欄位（SDS 3.3.1 轉換表「寫入時間」欄） */
export const TIME_OF = {
  PENDING_ACCEPTANCE: 'createdAt',
  PREPARING: 'acceptedAt',
  READY_FOR_PICKUP: 'readyAt',
  COMPLETED: 'completedAt',
  CANCELLED: 'cancelledAt',
  UNCOLLECTED: 'uncollectedAt',
}

/** 商家收到的訂單欄位白名單（SDS 3.3.3） */
export const MERCHANT_VIEW_KEYS = ['id', 'merchantId', 'merchantName', 'status', 'total', 'items', 'cancelReason', ...TIME_FIELDS].sort()
export const ITEM_KEYS = ['productId', 'name', 'unitPrice', 'quantity', 'subtotal', 'note'].sort()

/** 狀態表：角色 × 動作 × 從哪個狀態 → 到哪個狀態 */
export const TRANSITIONS = [
  { role: 'STUDENT', action: 'cancel', from: 'PENDING_ACCEPTANCE', to: 'CANCELLED' },
  { role: 'MERCHANT', action: 'reject', from: 'PENDING_ACCEPTANCE', to: 'CANCELLED' },
  { role: 'MERCHANT', action: 'accept', from: 'PENDING_ACCEPTANCE', to: 'PREPARING' },
  { role: 'MERCHANT', action: 'cancel', from: 'PREPARING', to: 'CANCELLED' },
  { role: 'MERCHANT', action: 'cancel', from: 'READY_FOR_PICKUP', to: 'CANCELLED' },
  { role: 'MERCHANT', action: 'ready', from: 'PREPARING', to: 'READY_FOR_PICKUP' },
  { role: 'MERCHANT', action: 'complete', from: 'READY_FOR_PICKUP', to: 'COMPLETED' },
  { role: 'MERCHANT', action: 'uncollected', from: 'READY_FOR_PICKUP', to: 'UNCOLLECTED' },
]
