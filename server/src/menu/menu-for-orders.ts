import type { Tx } from '../shared/db'

// 給 Orders 的「檢查並保留」介面，只在後端程序內呼叫，不對外提供 HTTP（SDS 3.2.2）
export interface ReserveLine {
  productId: number
  quantity: number
  expectedName: string
  expectedUnitPrice: number
}
export interface ReserveRequest {
  merchantId: number
  lines: ReserveLine[]
}
export interface ProductSnapshot {
  name: string
  unitPrice: number
}
export interface ReserveOk {
  ok: true
  merchantName: string
  snapshotsByProductId: ReadonlyMap<number, ProductSnapshot>
}
export type ReserveRejected =
  | { ok: false; code: 'MERCHANT_NOT_ACCEPTING'; products: [] }
  | { ok: false; code: 'PRODUCT_UNAVAILABLE'; products: { productId: number }[] }
  | { ok: false; code: 'PRICE_CHANGED'; products: { productId: number; name: string; unitPrice: number }[] }
  | { ok: false; code: 'INSUFFICIENT_STOCK'; products: { productId: number; available: number }[] }
export type ReserveResult = ReserveOk | ReserveRejected
export interface ReleaseLine {
  productId: number
  quantity: number
}

export interface MenuForOrders {
  reserveForOrder(tx: Tx, request: ReserveRequest): Promise<ReserveResult>
  releaseForOrder(tx: Tx, lines: ReleaseLine[]): Promise<void>
}

export const MENU_FOR_ORDERS = Symbol('MENU_FOR_ORDERS')
