import { MAX_QUANTITY, QUANTITY_MESSAGE, readCart, readPending, validateNote, validateQuantity, writeCart } from './storage'
import type { Cart } from './storage'

// 購物車操作。每次都從 localStorage 重讀再寫回（各分頁共用同一份資料）；
// 有待確認的送單時購物車不能修改。購物車只存在瀏覽器，加入購物車不會動到可用量。

export const LOCKED_MESSAGE = '有訂單結果待確認，請先處理後再修改購物車'

export type CartResult = { ok: true } | { ok: false; reason: 'LOCKED' | 'INVALID' | 'OTHER_MERCHANT'; message: string }

const locked = (accountId: number): boolean => readPending(accountId) !== null
const fail = (reason: 'LOCKED' | 'INVALID' | 'OTHER_MERCHANT', message: string): CartResult => ({ ok: false, reason, message })

export function addToCart(
  accountId: number,
  merchant: { id: number; name: string },
  product: { id: number; name: string; unitPrice: number },
  quantityInput: string | number,
  replaceOtherMerchant = false,
): CartResult {
  if (locked(accountId)) return fail('LOCKED', LOCKED_MESSAGE)
  const q = validateQuantity(quantityInput)
  if (!q.ok) return fail('INVALID', q.message)
  let cart: Cart | null = readCart(accountId)
  if (cart && cart.merchantId !== merchant.id) {
    if (!replaceOtherMerchant) return fail('OTHER_MERCHANT', '購物車已有其他商家的商品，要清空後改加這項嗎？')
    cart = null
  }
  if (!cart) cart = { merchantId: merchant.id, merchantName: merchant.name, lines: [] }
  const existing = cart.lines.find((l) => l.productId === product.id)
  if (existing) {
    const total = existing.quantity + q.value
    if (total > MAX_QUANTITY) return fail('INVALID', `${QUANTITY_MESSAGE}（購物車內已有 ${existing.quantity} 份）`)
    existing.quantity = total
    existing.name = product.name
    existing.unitPrice = product.unitPrice
  } else {
    cart.lines.push({ productId: product.id, name: product.name, unitPrice: product.unitPrice, quantity: q.value, note: '' })
  }
  cart.merchantName = merchant.name
  writeCart(accountId, cart)
  return { ok: true }
}

export function setLineQuantity(accountId: number, productId: number, quantityInput: string | number): CartResult {
  if (locked(accountId)) return fail('LOCKED', LOCKED_MESSAGE)
  const q = validateQuantity(quantityInput)
  if (!q.ok) return fail('INVALID', q.message)
  const cart = readCart(accountId)
  const line = cart?.lines.find((l) => l.productId === productId)
  if (!cart || !line) return { ok: true }
  line.quantity = q.value
  writeCart(accountId, cart)
  return { ok: true }
}

export function setLineNote(accountId: number, productId: number, note: string): CartResult {
  if (locked(accountId)) return fail('LOCKED', LOCKED_MESSAGE)
  const n = validateNote(note)
  if (!n.ok) return fail('INVALID', n.message)
  const cart = readCart(accountId)
  const line = cart?.lines.find((l) => l.productId === productId)
  if (!cart || !line) return { ok: true }
  line.note = n.value
  writeCart(accountId, cart)
  return { ok: true }
}

export function removeLine(accountId: number, productId: number): CartResult {
  if (locked(accountId)) return fail('LOCKED', LOCKED_MESSAGE)
  const cart = readCart(accountId)
  if (!cart) return { ok: true }
  cart.lines = cart.lines.filter((l) => l.productId !== productId)
  writeCart(accountId, cart)
  return { ok: true }
}
