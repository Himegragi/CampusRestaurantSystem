import { expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import type { Api, Res } from './http'
import { STATUSES } from './model'
import type { Line, MerchantOrder, Product, Status, StudentOrder } from './model'

export const line = (p: Pick<Product, 'id' | 'name' | 'unitPrice'>, quantity = 1, note = ''): Line => ({
  productId: p.id,
  quantity,
  note,
  expectedName: p.name,
  expectedUnitPrice: p.unitPrice,
})

/** 送單；key 是送單識別（Idempotency-Key） */
export function submit(stu: Api, merchantId: number, lines: Line[], key: string = randomUUID(), extra: Record<string, unknown> = {}): Promise<Res> {
  return stu.post('/orders', { merchantId, lines, ...extra }, { 'Idempotency-Key': key })
}

/** 送單並要求 201，回傳學生看到的訂單 */
export async function order(stu: Api, merchantId: number, lines: Line[]): Promise<StudentOrder> {
  const r = await submit(stu, merchantId, lines)
  expect(r.status, `POST /orders：${r.text}`).toBe(201)
  return r.body as StudentOrder
}

export function act(m: Api, id: number, action: string, expectedStatus: Status, extra: Record<string, unknown> = {}): Promise<Res> {
  return m.post(`/merchant/orders/${id}/${action}`, { expectedStatus, ...extra })
}

export function studentCancel(stu: Api, id: number, expectedStatus: Status): Promise<Res> {
  return stu.post(`/orders/${id}/cancel`, { expectedStatus })
}

export async function mustAct(m: Api, id: number, action: string, expectedStatus: Status, extra: Record<string, unknown> = {}): Promise<MerchantOrder> {
  const r = await act(m, id, action, expectedStatus, extra)
  expect(r.status, `${action} #${id}：${r.text}`).toBe(200)
  return r.body as MerchantOrder
}

export async function productsOf(m: Api): Promise<Product[]> {
  const r = await m.get('/merchant/products')
  expect(r.status, r.text).toBe(200)
  return r.body as Product[]
}

/** 商家全部商品的可用量：productId → available */
export async function stockOf(m: Api): Promise<Record<number, number>> {
  const out: Record<number, number> = {}
  for (const p of await productsOf(m)) out[p.id] = p.available
  return out
}

export async function merchantOrders(m: Api, statuses: Status[] = STATUSES): Promise<MerchantOrder[]> {
  const q = statuses.map((s) => `status=${s}`).join('&')
  const r = await m.get(`/merchant/orders?${q}`)
  expect(r.status, r.text).toBe(200)
  return r.body as MerchantOrder[]
}

export async function studentOrder(stu: Api, id: number): Promise<StudentOrder> {
  const r = await stu.get(`/orders/${id}`)
  expect(r.status, r.text).toBe(200)
  return r.body as StudentOrder
}

/** 把一張待商家確認的訂單推進到指定狀態 */
export async function driveTo(target: Status, o: StudentOrder, stu: Api, m: Api): Promise<void> {
  switch (target) {
    case 'PENDING_ACCEPTANCE':
      return
    case 'CANCELLED': {
      const r = await studentCancel(stu, o.id, 'PENDING_ACCEPTANCE')
      expect(r.status, r.text).toBe(200)
      return
    }
    default:
      break
  }
  await mustAct(m, o.id, 'accept', 'PENDING_ACCEPTANCE')
  if (target === 'PREPARING') return
  await mustAct(m, o.id, 'ready', 'PREPARING')
  if (target === 'READY_FOR_PICKUP') return
  if (target === 'COMPLETED') await mustAct(m, o.id, 'complete', 'READY_FOR_PICKUP', { pickupCode: o.pickupCode })
  else await mustAct(m, o.id, 'uncollected', 'READY_FOR_PICKUP')
}

/** 一個與 code 不同的 4 位數字 */
export const otherCode = (code: string): string => String((Number(code) + 1) % 10000).padStart(4, '0')
