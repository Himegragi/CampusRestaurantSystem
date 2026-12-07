import type { SubmitOrderLine } from '../api/types'

// 購物車與待確認的送單（SDS 3.3.2「前端恢復送單」）：存在 localStorage，以學生帳號編號區分。
// 每次存取都包 try/catch；localStorage 不能用時退回記憶體（只在這個分頁有效）。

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

const memory = new Map<string, string>()

export function readRaw(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return memory.get(key) ?? null
  }
}

export function writeRaw(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, value)
  } catch {
    if (value === null) memory.delete(key)
    else memory.set(key, value)
  }
  try {
    window.dispatchEvent(new Event(STORAGE_EVENT))
  } catch {
    // 沒有 window 事件也不影響資料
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

export const readCart = (accountId: number): Cart | null => parseCart(readRaw(cartKey(accountId)))
export const writeCart = (accountId: number, cart: Cart | null): void =>
  writeRaw(cartKey(accountId), cart && cart.lines.length > 0 ? JSON.stringify(cart) : null)
export const readPending = (accountId: number): PendingSubmission | null => parsePending(readRaw(pendingKey(accountId)))
export const writePending = (accountId: number, p: PendingSubmission | null): void =>
  writeRaw(pendingKey(accountId), p ? JSON.stringify(p) : null)

/** useSyncExternalStore 用：兩個值串成同一個字串，沒變就是同一個快照 */
export const storageSnapshot = (accountId: number): string =>
  JSON.stringify([readRaw(cartKey(accountId)), readRaw(pendingKey(accountId))])

export const cartTotal = (lines: readonly CartLine[]): number =>
  lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0)

export const cartCount = (cart: Cart | null): number => (cart ? cart.lines.reduce((n, l) => n + l.quantity, 0) : 0)

export type Validation<T> = { ok: true; value: T } | { ok: false; message: string }

/** 數量：1～20 的整數（字串必須是純數字，拒絕 0、21、1.5、空白、文字） */
export function validateQuantity(input: string | number): Validation<number> {
  const text = typeof input === 'number' ? (Number.isInteger(input) ? String(input) : 'x') : input.trim()
  if (!/^\d{1,3}$/.test(text)) return { ok: false, message: QUANTITY_MESSAGE }
  const n = Number(text)
  return n >= 1 && n <= MAX_QUANTITY ? { ok: true, value: n } : { ok: false, message: QUANTITY_MESSAGE }
}

/** 備註：0～100 字，以 code point 計算 */
export function validateNote(note: string): Validation<string> {
  return [...note].length <= MAX_NOTE_LENGTH ? { ok: true, value: note } : { ok: false, message: NOTE_MESSAGE }
}
