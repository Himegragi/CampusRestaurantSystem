// 後端回應形狀（見 server/src/**/*.types.ts 與各 controller）。時間欄位是 ISO 字串或 null。

export type Role = 'STUDENT' | 'MERCHANT' | 'ADMIN'

export const ORDER_STATUSES = [
  'PENDING_ACCEPTANCE',
  'PREPARING',
  'READY_FOR_PICKUP',
  'COMPLETED',
  'CANCELLED',
  'UNCOLLECTED',
] as const
export type OrderStatus = (typeof ORDER_STATUSES)[number]

// ---- 身分 ----
/** GET /auth/me、GET /admin/accounts 的一列 */
export interface Account {
  accountId: number
  email: string
  role: Role
  merchantId: number | null
}
/** POST /auth/login 的回應 */
export interface LoginResult {
  role: Role
}
export interface CodeRequest {
  email: string
}
export interface LoginRequest {
  email: string
  code: string
}
/** POST /admin/accounts（只能建立商家與管理員） */
export interface CreateAccountRequest {
  email: string
  role: 'MERCHANT' | 'ADMIN'
  merchantId?: number
}
export interface CreateAccountResult {
  accountId: number
}

// ---- 商家與菜單 ----
/** GET /merchant/me、PATCH /merchant/accepting、PATCH /admin/merchants/:id */
export interface Merchant {
  id: number
  name: string
  location: string | null
  pickupInstructions: string | null
  accepting: boolean
}
/** GET /merchants */
export interface MerchantSummary {
  id: number
  name: string
  location: string | null
  accepting: boolean
}
/** GET /merchants/:id/menu（只含上架商品） */
export interface MenuView {
  id: number
  name: string
  location: string | null
  pickupInstructions: string | null
  accepting: boolean
  products: MenuProduct[]
}
export interface MenuProduct {
  id: number
  name: string
  unitPrice: number
  available: number
}
/** GET /merchant/products、POST/PATCH /merchant/products（含下架） */
export interface Product {
  id: number
  merchantId: number
  name: string
  unitPrice: number
  listed: boolean
  available: number
}
export interface ProductInput {
  name: string
  unitPrice: number
  available: number
  listed?: boolean
}
export type ProductPatch = Partial<ProductInput>
export interface MerchantInput {
  name: string
  location?: string | null
  pickupInstructions?: string | null
}
export type MerchantPatch = Partial<MerchantInput>
export interface CreateMerchantResult {
  merchantId: number
}
export interface AcceptingRequest {
  accepting: boolean
}

// ---- 訂單 ----
export interface OrderItemView {
  productId: number
  name: string
  unitPrice: number
  quantity: number
  subtotal: number
  note: string
}
/** 商家看到的訂單：沒有取餐碼與學生資料 */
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
/** 學生看到的訂單（含取餐碼） */
export type OrderView = MerchantOrderView & { pickupCode: string }

export interface SubmitOrderLine {
  productId: number
  quantity: number
  note?: string
  expectedName: string
  expectedUnitPrice: number
}
/** POST /orders，另需標頭 Idempotency-Key（UUID） */
export interface SubmitOrderRequest {
  merchantId: number
  lines: SubmitOrderLine[]
}
/** POST /orders/:id/cancel */
export interface StudentCancelRequest {
  expectedStatus: OrderStatus
}
export type MerchantAction = 'accept' | 'reject' | 'cancel' | 'ready' | 'complete' | 'uncollected'
/** POST /merchant/orders/:id/:action；reject、cancel 需 reason（1～100 字），complete 需 pickupCode */
export interface MerchantActionRequest {
  expectedStatus: OrderStatus
  reason?: string
  pickupCode?: string
}

// ---- 錯誤 ----
export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'INTERNAL_ERROR'
  | 'DB_UNAVAILABLE'
  | 'RESEND_TOO_SOON'
  | 'EMAIL_SEND_FAILED'
  | 'CODE_INVALID'
  | 'EMAIL_TAKEN'
  | 'MERCHANT_HAS_ACCOUNT'
  | 'MERCHANT_NOT_ACCEPTING'
  | 'PRODUCT_UNAVAILABLE'
  | 'PRICE_CHANGED'
  | 'INSUFFICIENT_STOCK'
  | 'ORDER_STATE_CHANGED'
  | 'PICKUP_CODE_MISMATCH'

/** 錯誤回應主體 */
export interface ErrorBody {
  code: ErrorCode | string
  message: string
  details?: unknown
}

/** 409 的 details（SDS 3.3.3）；MERCHANT_NOT_ACCEPTING 沒有 details */
export type ProductUnavailableDetails = Array<{ productId: number }>
export type PriceChangedDetails = Array<{ productId: number; name: string; unitPrice: number }>
export type InsufficientStockDetails = Array<{ productId: number; available: number }>
/** ORDER_STATE_CHANGED 的 details */
export interface OrderStateChangedDetails {
  status: OrderStatus
}
