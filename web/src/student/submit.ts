import { ApiError, api } from '../api/client'
import type { Account, OrderView, PriceChangedDetails } from '../api/types'
import { reloadPage } from './env'
import { readCart, readPending, writeCart, writePending } from './storage'
import type { PendingSubmission } from './storage'

// SDS 3.3.2「前端恢復送單」。這個檔案不碰 React：所有決定都從 localStorage 重讀，不信任畫面上的舊資料。
// NetworkError 與 5xx 會在標記「結果待確認」後原樣丟出（由 useAction 顯示）；
// 400/409 等伺服器明確拒絕則以回傳值表示。

export const RETRY_WINDOW_MS = 10 * 60 * 1000

export type SubmitOutcome =
  | { kind: 'created'; order: OrderView }
  | { kind: 'storage-unavailable' }
  /** 畫面帳號與目前登入帳號不同：已重新載入頁面，沒有送單 */
  | { kind: 'reloading' }
  /** 購物車已清空（例如別的分頁已送出），沒有送單 */
  | { kind: 'empty' }
  /** 查詢得 404：目前查不到，識別保留 */
  | { kind: 'not-found' }
  /** 首次送出滿 10 分鐘：只能查詢，沒有重送 */
  | { kind: 'expired' }
  /** 從未結果不明就收到 PRICE_CHANGED：識別已清除、購物車保留 */
  | { kind: 'price-changed'; products: PriceChangedDetails }
  /** 從未結果不明就收到 400／409：識別已清除、購物車保留供修正 */
  | { kind: 'rejected'; error: ApiError }
  /** 結果不明之後收到 400／409：識別與內容保留，繼續查詢 */
  | { kind: 'rejected-uncertain'; error: ApiError }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

export function priceDetails(details: unknown): PriceChangedDetails {
  if (!Array.isArray(details)) return []
  const out: PriceChangedDetails = []
  for (const d of details) {
    if (isObj(d) && typeof d.productId === 'number' && typeof d.name === 'string' && typeof d.unitPrice === 'number') {
      out.push({ productId: d.productId, name: d.name, unitPrice: d.unitPrice })
    }
  }
  return out
}

async function accountMatches(accountId: number): Promise<boolean> {
  const me = await api.get<Account>('/auth/me')
  if (me.accountId !== accountId) {
    reloadPage()
    return false
  }
  return true
}

function markUncertain(accountId: number, key: string): void {
  const p = readPending(accountId)
  if (p && p.key === key && !p.uncertain) writePending(accountId, { ...p, uncertain: true })
}

/** 訂單成立：清除識別與購物車（只在儲存的識別仍是這一個時，避免清掉別的分頁後來的資料） */
function complete(accountId: number, key: string): void {
  const p = readPending(accountId)
  if (p && p.key === key) {
    if (writeCart(accountId, null)) writePending(accountId, null)
  }
}

/** 只用 GET /orders/by-submission/:key 查詢，不重送 */
export async function queryPending(accountId: number): Promise<SubmitOutcome> {
  const p = readPending(accountId)
  if (!p) return { kind: 'empty' }
  return queryKey(accountId, p)
}

async function queryKey(accountId: number, p: PendingSubmission): Promise<SubmitOutcome> {
  // 一旦要查詢，就視為結果不明（可能是別的分頁還在送，或回應遺失）
  markUncertain(accountId, p.key)
  try {
    const order = await api.get<OrderView>(`/orders/by-submission/${encodeURIComponent(p.key)}`)
    complete(accountId, p.key)
    return { kind: 'created', order }
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return { kind: 'not-found' }
    throw e
  }
}

async function post(accountId: number, p: PendingSubmission): Promise<SubmitOutcome> {
  try {
    const order = await api.post<OrderView>(
      '/orders',
      { merchantId: p.merchantId, lines: p.lines },
      { headers: { 'Idempotency-Key': p.key } },
    )
    complete(accountId, p.key)
    return { kind: 'created', order }
  } catch (e) {
    if (e instanceof ApiError && e.status < 500) return rejected(accountId, p, e)
    markUncertain(accountId, p.key) // 逾時、斷線、5xx
    throw e
  }
}

async function rejected(accountId: number, p: PendingSubmission, error: ApiError): Promise<SubmitOutcome> {
  const stored = readPending(accountId)
  const wasUncertain = p.uncertain || (stored?.key === p.key && stored.uncertain)
  if (!wasUncertain) {
    if (stored?.key === p.key) writePending(accountId, null) // 保留購物車，下次送出用新識別
    if (error.code === 'PRICE_CHANGED') return { kind: 'price-changed', products: priceDetails(error.details) }
    return { kind: 'rejected', error }
  }
  // 原請求可能還在處理：保留識別與內容，繼續查詢
  try {
    const after = await queryKey(accountId, p)
    if (after.kind === 'created') return after
  } catch {
    // 查詢失敗不影響已收到的拒絕訊息
  }
  return { kind: 'rejected-uncertain', error }
}

/** 按下「送出訂單」 */
export async function submitCart(accountId: number): Promise<SubmitOutcome> {
  if (!(await accountMatches(accountId))) return { kind: 'reloading' }
  let pending: PendingSubmission | null
  try {
    pending = readPending(accountId, true)
  } catch {
    return { kind: 'storage-unavailable' }
  }
  if (pending) return queryKey(accountId, pending) // 沿用同一個識別並查詢，不產生新的
  const cart = readCart(accountId)
  if (!cart || cart.lines.length === 0) return { kind: 'empty' }
  const fresh: PendingSubmission = {
    key: crypto.randomUUID(),
    merchantId: cart.merchantId,
    lines: cart.lines.map((l) => ({
      productId: l.productId,
      quantity: l.quantity,
      note: l.note,
      expectedName: l.name,
      expectedUnitPrice: l.unitPrice,
    })),
    firstSentAt: Date.now(),
    uncertain: false,
  }
  if (!writePending(accountId, fresh)) return { kind: 'storage-unavailable' }
  return post(accountId, fresh)
}

/** 「用原內容重試，可能成立訂單」：未滿 10 分鐘才以原識別、原內容重送 */
export async function retryPending(accountId: number): Promise<SubmitOutcome> {
  if (!(await accountMatches(accountId))) return { kind: 'reloading' }
  const stored = readPending(accountId)
  if (!stored) return { kind: 'empty' }
  if (Date.now() - stored.firstSentAt >= RETRY_WINDOW_MS) return { kind: 'expired' }
  const p = { ...stored, uncertain: true }
  if (!writePending(accountId, p)) return { kind: 'storage-unavailable' }
  return post(accountId, p)
}

/** 放棄這次送單：清除識別，購物車恢復可修改；舊識別不再使用 */
export function giveUpPending(accountId: number): boolean {
  return writePending(accountId, null)
}

/** 學生確認新價格：改寫購物車中該商品所有明細的預期名稱與單價 */
export function applyNewPrices(accountId: number, products: PriceChangedDetails): void {
  const cart = readCart(accountId)
  if (!cart) return
  for (const line of cart.lines) {
    const latest = products.find((p) => p.productId === line.productId)
    if (latest) {
      line.name = latest.name
      line.unitPrice = latest.unitPrice
    }
  }
  writeCart(accountId, cart)
}

export function canRetry(p: PendingSubmission, now: number = Date.now()): boolean {
  return p.uncertain && now - p.firstSentAt < RETRY_WINDOW_MS
}
