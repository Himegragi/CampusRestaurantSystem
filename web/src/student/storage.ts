import type { SubmitOrderLine } from '../api/types'

// 購物車與待確認的送單（SDS 3.3.2「前端恢復送單」）：存在 localStorage，以學生帳號編號區分。
// 購物車寫入失敗時可暫存於本分頁；送單識別須經 localStorage 回讀確認。

export const STORAGE_EVENT = 'campus:storage'
export const MAX_QUANTITY = 20
export const MAX_NOTE_LENGTH = 100
export const QUANTITY_MESSAGE = '數量必須是 1～20 的整數'
export const NOTE_MESSAGE = '備註不可超過 100 字'

export interface CartLine {
  productId: number
  /** 加入時看到的名稱與單價；送單時作為 expectedName / expectedUnitPrice */
  name: string
  unitPrice: number
  quantity: number
  note: string
}
export interface Cart {
  merchantId: number
  merchantName: string
  lines: CartLine[]
}
export interface PendingSubmission {
  key: string
  merchantId: number
  lines: SubmitOrderLine[]
  firstSentAt: number
  /** 「結果待確認」：請求可能已被伺服器處理 */
  uncertain: boolean
}

export const cartKey = (accountId: number): string => `campus.cart.${accountId}`
export const pendingKey = (accountId: number): string => `campus.pending.${accountId}`

const cartFallback = new Map<string, string | null>()
const uncertainKeys = new Map<number, string>()

function notifyStorage(): void {
  window.dispatchEvent(new Event(STORAGE_EVENT))
}

function writeLocal(key: string, value: string | null): boolean {
  try {
    if (value === null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, value)
    return window.localStorage.getItem(key) === value
  } catch {
    return false
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function parseCart(raw: string | null): Cart | null {
  if (raw === null) return null
  try {
    const v: unknown = JSON.parse(raw)
    if (!isObj(v) || typeof v.merchantId !== 'number' || typeof v.merchantName !== 'string' || !Array.isArray(v.lines)) return null
    const lines: CartLine[] = []
    for (const l of v.lines) {
      if (
        !isObj(l) ||
        typeof l.productId !== 'number' ||
        typeof l.name !== 'string' ||
        typeof l.unitPrice !== 'number' ||
        typeof l.quantity !== 'number' ||
        typeof l.note !== 'string'
      ) {
        return null
      }
      lines.push({ productId: l.productId, name: l.name, unitPrice: l.unitPrice, quantity: l.quantity, note: l.note })
    }
    return lines.length === 0 ? null : { merchantId: v.merchantId, merchantName: v.merchantName, lines }
  } catch {
    return null
  }
}

function parsePending(raw: string | null): PendingSubmission | null {
  if (raw === null) return null
  try {
    const v: unknown = JSON.parse(raw)
    if (
      !isObj(v) ||
      typeof v.key !== 'string' ||
      typeof v.merchantId !== 'number' ||
      !Array.isArray(v.lines) ||
      typeof v.firstSentAt !== 'number'
    ) {
      return null
    }
    return {
      key: v.key,
      merchantId: v.merchantId,
      lines: v.lines as SubmitOrderLine[],
      firstSentAt: v.firstSentAt,
      uncertain: v.uncertain === true,
    }
  } catch {
    return null
  }
}

export const parseStored = { cart: parseCart, pending: parsePending }

function readCartRaw(accountId: number): string | null {
  const key = cartKey(accountId)
  try {
    return cartFallback.has(key) ? cartFallback.get(key) ?? null : window.localStorage.getItem(key)
  } catch {
    return null
  }
}

export const readCart = (accountId: number): Cart | null => parseCart(readCartRaw(accountId))

export function writeCart(accountId: number, cart: Cart | null): boolean {
  const key = cartKey(accountId)
  const value = cart && cart.lines.length > 0 ? JSON.stringify(cart) : null
  const saved = writeLocal(key, value)
  if (saved) cartFallback.delete(key)
  else cartFallback.set(key, value)
  notifyStorage()
  return saved
}

export function readPending(accountId: number, requireStorage = false): PendingSubmission | null {
  try {
    const p = parsePending(window.localStorage.getItem(pendingKey(accountId)))
    if (p && uncertainKeys.get(accountId) === p.key) p.uncertain = true
    return p
  } catch (error) {
    if (requireStorage) throw error
    return null
  }
}

export function writePending(accountId: number, p: PendingSubmission | null): boolean {
  const saved = writeLocal(pendingKey(accountId), p ? JSON.stringify(p) : null)
  if (saved) uncertainKeys.delete(accountId)
  else if (p?.uncertain) uncertainKeys.set(accountId, p.key)
  notifyStorage()
  return saved
}

/** useSyncExternalStore 用：兩個值串成同一個字串，沒變就是同一個快照 */
export const storageSnapshot = (accountId: number): string =>
  JSON.stringify([readCartRaw(accountId), JSON.stringify(readPending(accountId))])

export const cartTotal = (lines: readonly CartLine[]): number =>
  lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0)

export const cartCount = (cart: Cart | null): number => (cart ? cart.lines.reduce((n, l) => n + l.quantity, 0) : 0)

export type Validation<T> = { ok: true; value: T } | { ok: false; message: string }

/** 把數量輸入轉成要檢查的文字；不是整數的數字直接不合法，回傳 null */
function quantityText(input: string | number): string | null {
  if (typeof input === 'string') return input.trim()
  if (Number.isInteger(input)) return String(input)
  return null
}

/** 數量：1～20 的整數（字串必須是純數字，拒絕 0、21、1.5、空白、文字） */
export function validateQuantity(input: string | number): Validation<number> {
  const text = quantityText(input)
  if (text === null || !/^\d{1,3}$/.test(text)) return { ok: false, message: QUANTITY_MESSAGE }
  const n = Number(text)
  return n >= 1 && n <= MAX_QUANTITY ? { ok: true, value: n } : { ok: false, message: QUANTITY_MESSAGE }
}

/** 備註：0～100 字，以 code point 計算 */
export function validateNote(note: string): Validation<string> {
  return [...note].length <= MAX_NOTE_LENGTH ? { ok: true, value: note } : { ok: false, message: NOTE_MESSAGE }
}
