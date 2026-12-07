import type { OrderStatus } from './order-status'

// ---- 對外的 View（JSON 形狀）----
export interface OrderItemView {
  productId: number
  name: string
  unitPrice: number
  quantity: number
  subtotal: number
  note: string
}

// 商家看得到的白名單（SDS 3.3.3）：沒有取餐碼、學生編號、取消者（NFR-007）
export interface MerchantOrderView {
  id: number
  merchantId: number
  merchantName: string
  status: OrderStatus
  total: number
  items: OrderItemView[]
  cancelReason: string | null
  createdAt: string
  acceptedAt: string | null
  readyAt: string | null
  completedAt: string | null
  cancelledAt: string | null
  uncollectedAt: string | null
}
export type OrderView = MerchantOrderView & { pickupCode: string }

// ---- Repository 內部資料 ----
export interface OrderItem {
  productId: number
  name: string
  unitPrice: number
  quantity: number
  subtotal: number
  note: string
}

// 商家清單的資料列：SQL 不選取 pickup_code 與 student_id
export interface MerchantOrderRow {
  id: number
  merchantId: number
  merchantName: string
  status: OrderStatus
  total: number
  items: OrderItem[]
  cancelReason: string | null
  createdAt: Date
  acceptedAt: Date | null
  readyAt: Date | null
  completedAt: Date | null
  cancelledAt: Date | null
  uncollectedAt: Date | null
}

export interface Order extends MerchantOrderRow {
  studentId: number
  submissionKey: string
  pickupCode: string
  cancelledBy: 'STUDENT' | 'MERCHANT' | null
}

export interface NewOrder {
  studentId: number
  merchantId: number
  merchantName: string
  submissionKey: string
  total: number
  pickupCode: string
  createdAt: Date
}

export type OrderOwner = { studentId: number } | { merchantId: number }

export interface StatusChange {
  status: OrderStatus
  at: Date
  reason?: string
  cancelledBy?: 'STUDENT' | 'MERCHANT'
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null)

// 一律逐欄位列出，不展開資料列，避免多出欄位外洩
export function toMerchantOrderView(o: MerchantOrderRow): MerchantOrderView {
  return {
    id: o.id,
    merchantId: o.merchantId,
    merchantName: o.merchantName,
    status: o.status,
    total: o.total,
    items: o.items.map((i) => ({
      productId: i.productId,
      name: i.name,
      unitPrice: i.unitPrice,
      quantity: i.quantity,
      subtotal: i.subtotal,
      note: i.note,
    })),
    cancelReason: o.cancelReason,
    createdAt: o.createdAt.toISOString(),
    acceptedAt: iso(o.acceptedAt),
    readyAt: iso(o.readyAt),
    completedAt: iso(o.completedAt),
    cancelledAt: iso(o.cancelledAt),
    uncollectedAt: iso(o.uncollectedAt),
  }
}

export function toOrderView(o: Order): OrderView {
  return { ...toMerchantOrderView(o), pickupCode: o.pickupCode }
}
