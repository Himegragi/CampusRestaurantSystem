import { Inject, Injectable } from '@nestjs/common'
import type { Actor, MerchantActor, StudentActor } from '../identity/actor'
import {
  MENU_FOR_ORDERS,
  type MenuForOrders,
  type ReserveLine,
  type ReserveRejected,
} from '../menu/menu-for-orders'
import { CLOCK, Clock } from '../shared/clock'
import { Db } from '../shared/db'
import { AppError, conflict, notFound } from '../shared/errors'
import { next, releasesStock, type OrderAction } from './order-state-machine'
import type { OrderStatus } from './order-status'
import { OrderRepository } from './order.repository'
import {
  type MerchantOrderView,
  type OrderView,
  type Order,
  type OrderItem,
  type OrderOwner,
  type StatusChange,
  toMerchantOrderView,
  toOrderView,
} from './order.types'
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

export interface OrderCommand {
  action: OrderAction
  expectedStatus: OrderStatus
  reason?: string
  pickupCode?: string
}

export type ActorOrderView = OrderView | MerchantOrderView

type CommandOutcome =
  | { kind: 'OK'; order: Order }
  | { kind: 'NOT_FOUND' }
  | { kind: 'STATE_CHANGED'; status: OrderStatus }
  | { kind: 'PICKUP_CODE_MISMATCH' }

const UNIQUE_VIOLATION = '23505'
const SUBMISSION_KEY_CONSTRAINT = 'orders_student_submission_key'

function isSubmissionKeyConflict(err: unknown): boolean {
  const e = err as { code?: string; constraint?: string } | null
  return e?.code === UNIQUE_VIOLATION && e.constraint === SUBMISSION_KEY_CONSTRAINT
}

// 只有改成 CANCELLED 才記錄取消方；ADMIN 已在 applyCommand 開頭被拒，不會進來
function resolveCancelledBy(
  to: OrderStatus,
  role: (StudentActor | MerchantActor)['role'],
): StatusChange['cancelledBy'] {
  if (to !== 'CANCELLED') return undefined
  return role === 'STUDENT' ? 'STUDENT' : 'MERCHANT'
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

  async listForMerchant(actor: MerchantActor, statuses: OrderStatus[]): Promise<MerchantOrderView[]> {
    return (await this.orders.listForMerchant(actor.merchantId, statuses)).map(toMerchantOrderView)
  }

  // SDS 3.3.2 狀態操作步驟 1～5；業務失敗以回傳值結束交易（回滾），交易外再轉成 AppError
  async applyCommand(actor: Actor, orderId: number, command: OrderCommand): Promise<ActorOrderView> {
    if (actor.role === 'ADMIN') throw new Error('管理員不能操作訂單')
    const owner: OrderOwner =
      actor.role === 'STUDENT' ? { studentId: actor.accountId } : { merchantId: actor.merchantId }
    const role = actor.role

    const outcome = await this.db.transaction<CommandOutcome>(async (tx) => {
      const order = await this.orders.lockOwned(tx, orderId, owner)
      if (!order) return { commit: false, value: { kind: 'NOT_FOUND' } }
      const to = next(order.status, command.expectedStatus, command.action, role)
      if (!to) return { commit: false, value: { kind: 'STATE_CHANGED', status: order.status } }
      if (command.action === 'complete' && command.pickupCode !== order.pickupCode) {
        return { commit: false, value: { kind: 'PICKUP_CODE_MISMATCH' } }
      }
      if (releasesStock(order.status, to)) {
        await this.menu.releaseForOrder(
          tx,
          order.items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
        )
      }
      await this.orders.updateStatus(tx, orderId, {
        status: to,
        at: this.clock.now(),
        reason: command.reason,
        cancelledBy: resolveCancelledBy(to, role),
      })
      // 仍持有列鎖，重讀得到剛寫入的值
      const updated = await this.orders.lockOwned(tx, orderId, owner)
      return { commit: true, value: { kind: 'OK', order: updated! } }
    })

    switch (outcome.kind) {
      case 'NOT_FOUND':
        throw notFound('找不到訂單')
      case 'STATE_CHANGED':
        throw conflict('ORDER_STATE_CHANGED', '訂單狀態已改變', { status: outcome.status })
      case 'PICKUP_CODE_MISMATCH':
        throw new AppError(422, 'PICKUP_CODE_MISMATCH', '取餐碼不正確')
      case 'OK':
        return role === 'STUDENT' ? toOrderView(outcome.order) : toMerchantOrderView(outcome.order)
    }
  }
}
