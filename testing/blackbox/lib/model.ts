// 系統對外 API 的資料形狀，依 SDS 3.2.3、3.3.3

export interface Product {
  id: number
  name: string
  unitPrice: number
  listed: boolean
  available: number
}

export type Status =
  | 'PENDING_ACCEPTANCE'
  | 'PREPARING'
  | 'READY_FOR_PICKUP'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'UNCOLLECTED'

export const STATUSES: Status[] = [
  'PENDING_ACCEPTANCE',
  'PREPARING',
  'READY_FOR_PICKUP',
  'COMPLETED',
  'CANCELLED',
  'UNCOLLECTED',
]
export const TERMINAL: Status[] = ['COMPLETED', 'CANCELLED', 'UNCOLLECTED']
export const DEFAULT_MERCHANT_STATUSES: Status[] = ['PENDING_ACCEPTANCE', 'PREPARING', 'READY_FOR_PICKUP']

export interface OrderItem {
  productId: number
  name: string
  unitPrice: number
  quantity: number
  subtotal: number
  note: string
}

export interface MerchantOrder {
  id: number
  merchantId: number
  merchantName: string
  status: Status
  total: number
  items: OrderItem[]
  cancelReason: string | null
  createdAt: string
  acceptedAt: string | null
  readyAt: string | null
  completedAt: string | null
  cancelledAt: string | null
  uncollectedAt: string | null
}

export interface StudentOrder extends MerchantOrder {
  pickupCode: string
}

export type TimeField = 'createdAt' | 'acceptedAt' | 'readyAt' | 'completedAt' | 'cancelledAt' | 'uncollectedAt'
export const TIME_FIELDS: TimeField[] = ['createdAt', 'acceptedAt', 'readyAt', 'completedAt', 'cancelledAt', 'uncollectedAt']

/** 每個狀態寫入的時間欄位（SDS 3.3.1 轉換表「寫入時間」欄） */
export const TIME_OF: Record<Status, TimeField> = {
  PENDING_ACCEPTANCE: 'createdAt',
  PREPARING: 'acceptedAt',
  READY_FOR_PICKUP: 'readyAt',
  COMPLETED: 'completedAt',
  CANCELLED: 'cancelledAt',
  UNCOLLECTED: 'uncollectedAt',
}

/** 商家收到的訂單欄位白名單（SDS 3.3.3） */
export const MERCHANT_VIEW_KEYS = [
  'id',
  'merchantId',
  'merchantName',
  'status',
  'total',
  'items',
  'cancelReason',
  'createdAt',
  'acceptedAt',
  'readyAt',
  'completedAt',
  'cancelledAt',
  'uncollectedAt',
].sort()
export const ITEM_KEYS = ['productId', 'name', 'unitPrice', 'quantity', 'subtotal', 'note'].sort()

export type MerchantAction = 'accept' | 'reject' | 'cancel' | 'ready' | 'complete' | 'uncollected'
export const MERCHANT_ACTIONS: MerchantAction[] = ['accept', 'reject', 'cancel', 'ready', 'complete', 'uncollected']

/** 狀態表（需求 §5.4、SDS 3.3.1）：角色 × 動作 × 從哪個狀態 → 到哪個狀態 */
export const TRANSITIONS: Array<{ role: 'STUDENT' | 'MERCHANT'; action: string; from: Status; to: Status }> = [
  { role: 'STUDENT', action: 'cancel', from: 'PENDING_ACCEPTANCE', to: 'CANCELLED' },
  { role: 'MERCHANT', action: 'reject', from: 'PENDING_ACCEPTANCE', to: 'CANCELLED' },
  { role: 'MERCHANT', action: 'accept', from: 'PENDING_ACCEPTANCE', to: 'PREPARING' },
  { role: 'MERCHANT', action: 'cancel', from: 'PREPARING', to: 'CANCELLED' },
  { role: 'MERCHANT', action: 'cancel', from: 'READY_FOR_PICKUP', to: 'CANCELLED' },
  { role: 'MERCHANT', action: 'ready', from: 'PREPARING', to: 'READY_FOR_PICKUP' },
  { role: 'MERCHANT', action: 'complete', from: 'READY_FOR_PICKUP', to: 'COMPLETED' },
  { role: 'MERCHANT', action: 'uncollected', from: 'READY_FOR_PICKUP', to: 'UNCOLLECTED' },
]

export interface Line {
  productId: number
  quantity: number
  note: string
  expectedName: string
  expectedUnitPrice: number
}
