import { Inject, Injectable } from '@nestjs/common'
import type { StudentActor } from '../identity/actor'
import {
  MENU_FOR_ORDERS,
  type MenuForOrders,
  type ReserveLine,
  type ReserveRejected,
} from '../menu/menu-for-orders'
import { CLOCK, Clock } from '../shared/clock'
import { Db } from '../shared/db'
import { OrderRepository } from './order.repository'
import { type OrderView, type Order, type OrderItem, toOrderView } from './order.types'
import { PickupCodeGenerator } from './pickup-code.generator'

export interface SubmitLine extends ReserveLine {
  note: string
}
export interface SubmitOrderRequest {
  merchantId: number
  lines: SubmitLine[]
}

export type SubmitOrderResult =
  | { kind: 'CREATED' | 'EXISTING'; order: OrderView }
  | { kind: 'REJECTED'; reason: ReserveRejected }

const UNIQUE_VIOLATION = '23505'
const SUBMISSION_KEY_CONSTRAINT = 'orders_student_submission_key'

function isSubmissionKeyConflict(err: unknown): boolean {
  const e = err as { code?: string; constraint?: string } | null
  return e?.code === UNIQUE_VIOLATION && e.constraint === SUBMISSION_KEY_CONSTRAINT
}

@Injectable()
export class OrderService {
  constructor(
    private readonly db: Db,
    private readonly orders: OrderRepository,
    @Inject(MENU_FOR_ORDERS) private readonly menu: MenuForOrders,
    private readonly pickupCodes: PickupCodeGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  // SDS 3.3.2 送單步驟 2～5
  async submitOrder(actor: StudentActor, key: string, request: SubmitOrderRequest): Promise<SubmitOrderResult> {
    const existing = await this.orders.findByKey(actor.accountId, key)
    if (existing) return { kind: 'EXISTING', order: toOrderView(existing) }

    let rejected: ReserveRejected | null = null
    try {
      const created = await this.db.transaction<Order | null>(async (tx) => {
        const reserved = await this.menu.reserveForOrder(tx, {
          merchantId: request.merchantId,
          lines: request.lines.map((l) => ({
            productId: l.productId,
            quantity: l.quantity,
            expectedName: l.expectedName,
            expectedUnitPrice: l.expectedUnitPrice,
          })),
        })
        if (!reserved.ok) {
          rejected = reserved
          return { commit: false, value: null }
        }
        // 金額只用快照單價計算，不採信前端
        const items: OrderItem[] = request.lines.map((l) => {
          const snap = reserved.snapshotsByProductId.get(l.productId)!
          return {
            productId: l.productId,
            name: snap.name,
            unitPrice: snap.unitPrice,
            quantity: l.quantity,
            subtotal: snap.unitPrice * l.quantity,
            note: l.note,
          }
        })
        const order = await this.orders.insert(
          tx,
          {
            studentId: actor.accountId,
            merchantId: request.merchantId,
            merchantName: reserved.merchantName,
            submissionKey: key,
            total: items.reduce((sum, i) => sum + i.subtotal, 0),
            pickupCode: this.pickupCodes.generate(),
            createdAt: this.clock.now(),
          },
          items,
        )
        return { commit: true, value: order }
      })
      if (created) return { kind: 'CREATED', order: toOrderView(created) }
    } catch (err) {
      // 唯一限制衝突：交易已回滾，轉去查先到的訂單
      if (!isSubmissionKeyConflict(err)) throw err
    }

    const again = await this.orders.findByKey(actor.accountId, key)
    if (again) return { kind: 'EXISTING', order: toOrderView(again) }
    if (rejected) return { kind: 'REJECTED', reason: rejected }
    throw new Error('送單識別衝突，但查不到原訂單')
  }

  async listForStudent(actor: StudentActor, page: number): Promise<OrderView[]> {
    return (await this.orders.listForStudent(actor.accountId, page)).map(toOrderView)
  }

  async getForStudent(actor: StudentActor, id: number): Promise<OrderView | null> {
    const order = await this.orders.findForStudent(actor.accountId, id)
    return order ? toOrderView(order) : null
  }

  async getBySubmission(actor: StudentActor, key: string): Promise<OrderView | null> {
    const order = await this.orders.findByKey(actor.accountId, key)
    return order ? toOrderView(order) : null
  }
}

