import { Injectable } from '@nestjs/common'
import type { Tx } from '../shared/db'
import type {
  MenuForOrders,
  ProductSnapshot,
  ReleaseLine,
  ReserveRejected,
  ReserveRequest,
  ReserveResult,
} from './menu-for-orders'
import { MerchantRepository } from './merchant.repository'
import { ProductRepository } from './product.repository'

function assertLines(lines: readonly { productId: number; quantity: number }[]): void {
  if (lines.length === 0) throw new Error('明細不可為空')
  for (const l of lines) {
    if (!Number.isInteger(l.quantity) || l.quantity <= 0) {
      throw new Error(`數量必須是正整數：productId=${l.productId}`)
    }
  }
}

// 依 productId 加總數量，結果依編號由小到大排序
export function mergeLines(lines: readonly { productId: number; quantity: number }[]): { productId: number; quantity: number }[] {
  const totals = new Map<number, number>()
  for (const l of lines) totals.set(l.productId, (totals.get(l.productId) ?? 0) + l.quantity)
  return [...totals.entries()].sort((a, b) => a[0] - b[0]).map(([productId, quantity]) => ({ productId, quantity }))
}

@Injectable()
export class StockReservation implements MenuForOrders {
  constructor(
    private readonly merchants: MerchantRepository,
    private readonly products: ProductRepository,
  ) {}

  async reserveForOrder(tx: Tx, request: ReserveRequest): Promise<ReserveResult> {
    assertLines(request.lines)
    const merchant = await this.merchants.lockShared(tx, request.merchantId)
    if (!merchant || !merchant.accepting) return { ok: false, code: 'MERCHANT_NOT_ACCEPTING', products: [] }

    const merged = mergeLines(request.lines)
    const locked = new Map(
      (await this.products.lockByIds(tx, merged.map((m) => m.productId))).map((p) => [p.id, p]),
    )

    const failure = this.check(request, merged, locked)
    if (failure) return failure

    for (const m of merged) await this.products.decreaseAvailable(tx, m.productId, m.quantity)
    const snapshots = new Map<number, ProductSnapshot>()
    for (const m of merged) {
      const p = locked.get(m.productId)!
      snapshots.set(m.productId, { name: p.name, unitPrice: p.unitPrice })
    }
    return { ok: true, merchantName: merchant.name, snapshotsByProductId: snapshots }
  }

  async releaseForOrder(tx: Tx, lines: ReleaseLine[]): Promise<void> {
    assertLines(lines)
    // 下架商品也加回；不套用 9999 上限
    for (const m of mergeLines(lines)) await this.products.increaseAvailable(tx, m.productId, m.quantity)
  }

  // 依優先順序回傳第一類失敗，並列出該類所有受影響商品
  private check(
    request: ReserveRequest,
    merged: { productId: number; quantity: number }[],
    locked: Map<number, { merchantId: number; name: string; unitPrice: number; listed: boolean; available: number }>,
  ): ReserveRejected | null {
    const unavailable = merged
      .filter((m) => {
        const p = locked.get(m.productId)
        return !p || p.merchantId !== request.merchantId || !p.listed
      })
      .map((m) => ({ productId: m.productId }))
    if (unavailable.length > 0) return { ok: false, code: 'PRODUCT_UNAVAILABLE', products: unavailable }

    const changedIds = new Set<number>()
    for (const l of request.lines) {
      const p = locked.get(l.productId)!
      if (p.name !== l.expectedName || p.unitPrice !== l.expectedUnitPrice) changedIds.add(l.productId)
    }
    if (changedIds.size > 0) {
      const products = [...changedIds]
        .sort((a, b) => a - b)
        .map((id) => ({ productId: id, name: locked.get(id)!.name, unitPrice: locked.get(id)!.unitPrice }))
      return { ok: false, code: 'PRICE_CHANGED', products }
    }

    const short = merged
      .filter((m) => locked.get(m.productId)!.available < m.quantity)
      .map((m) => ({ productId: m.productId, available: locked.get(m.productId)!.available }))
    if (short.length > 0) return { ok: false, code: 'INSUFFICIENT_STOCK', products: short }
    return null
  }
}
