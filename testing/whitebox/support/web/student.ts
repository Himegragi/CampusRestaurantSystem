// 學生端測試共用的資料與 localStorage 存取（鍵名依 web/src/student/storage.ts）

export const ME = 1 // FakeApi 的學生 accountId

export interface CartLine {
  productId: number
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

export const cart = (over: Partial<Cart> = {}): Cart => ({
  merchantId: 1,
  merchantName: '一餐便當',
  lines: [
    { productId: 1, name: '雞腿飯', unitPrice: 100, quantity: 2, note: '' },
    { productId: 2, name: '紅茶', unitPrice: 25, quantity: 1, note: '' },
  ],
  ...over,
})

export const KEY1 = '11111111-1111-4111-8111-111111111111'

export const pendingOf = (c: Cart, over: Record<string, unknown> = {}) => ({
  key: KEY1,
  merchantId: c.merchantId,
  lines: c.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, note: l.note, expectedName: l.name, expectedUnitPrice: l.unitPrice })),
  firstSentAt: Date.now(),
  uncertain: true,
  ...over,
})

export const seedCart = (c: Cart) => window.localStorage.setItem(`campus.cart.${ME}`, JSON.stringify(c))
export const seedPending = (p: object) => window.localStorage.setItem(`campus.pending.${ME}`, JSON.stringify(p))
export const storedCart = (): Cart | null => JSON.parse(window.localStorage.getItem(`campus.cart.${ME}`) ?? 'null')
export const storedPending = (): any => JSON.parse(window.localStorage.getItem(`campus.pending.${ME}`) ?? 'null')

export const menu = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  name: id === 1 ? '一餐便當' : '二餐飲料',
  location: id === 1 ? '一餐 1F' : null,
  pickupInstructions: '到櫃台報取餐碼',
  accepting: true,
  products: [
    { id: id * 10 + 1, name: id === 1 ? '雞腿飯' : '珍奶', unitPrice: id === 1 ? 100 : 55, available: 5 },
    { id: id * 10 + 2, name: '售完品', unitPrice: 90, available: 0 },
  ],
  ...over,
})

export const orderView = (over: Record<string, unknown> = {}) => ({
  id: 5,
  merchantId: 1,
  merchantName: '一餐便當',
  status: 'PENDING_ACCEPTANCE',
  total: 225,
  items: [
    { productId: 1, name: '雞腿飯', unitPrice: 100, quantity: 2, subtotal: 200, note: '' },
    { productId: 2, name: '紅茶', unitPrice: 25, quantity: 1, subtotal: 25, note: '' },
  ],
  cancelReason: null,
  createdAt: '2026-12-20T04:00:00.000Z',
  acceptedAt: null,
  readyAt: null,
  completedAt: null,
  cancelledAt: null,
  uncollectedAt: null,
  pickupCode: '0420',
  ...over,
})
