import { Injectable } from '@nestjs/common'
import { Db, Tx } from '../shared/db'
import type { OrderStatus } from './order-status'
import type {
  MerchantOrderRow,
  NewOrder,
  Order,
  OrderItem,
  OrderOwner,
  StatusChange,
} from './order.types'

type Queryable = Pick<Tx, 'query'>

export const PAGE_SIZE = 20

const MERCHANT_COLUMNS =
  'id, merchant_id, merchant_name, status, total, cancel_reason, created_at, accepted_at, ready_at, completed_at, cancelled_at, uncollected_at'
const ORDER_COLUMNS = `${MERCHANT_COLUMNS}, student_id, submission_key, pickup_code, cancelled_by`

// 新狀態對應的時間欄位（SDS 3.3.2 狀態操作步驟 5）
const TIME_COLUMN: Partial<Record<OrderStatus, string>> = {
  PREPARING: 'accepted_at',
  READY_FOR_PICKUP: 'ready_at',
  COMPLETED: 'completed_at',
  CANCELLED: 'cancelled_at',
  UNCOLLECTED: 'uncollected_at',
}

function toMerchantRow(r: any, items: OrderItem[]): MerchantOrderRow {
  return {
    id: Number(r.id),
    merchantId: Number(r.merchant_id),
    merchantName: r.merchant_name,
    status: r.status,
    total: r.total,
    items,
    cancelReason: r.cancel_reason,
    createdAt: r.created_at,
    acceptedAt: r.accepted_at,
    readyAt: r.ready_at,
    completedAt: r.completed_at,
    cancelledAt: r.cancelled_at,
    uncollectedAt: r.uncollected_at,
  }
}

function toOrder(r: any, items: OrderItem[]): Order {
  return {
    ...toMerchantRow(r, items),
    studentId: Number(r.student_id),
    submissionKey: r.submission_key,
    pickupCode: r.pickup_code,
    cancelledBy: r.cancelled_by,
  }
}

@Injectable()
export class OrderRepository {
  constructor(private readonly db: Db) {}

  async findByKey(studentId: number, key: string): Promise<Order | null> {
    const { rows } = await this.db.query(
      `SELECT ${ORDER_COLUMNS} FROM orders WHERE student_id = $1 AND submission_key = $2`,
      [studentId, key],
    )
    return (await this.withItems(this.db, rows, toOrder))[0] ?? null
  }

  async listForStudent(studentId: number, page: number): Promise<Order[]> {
    const { rows } = await this.db.query(
      `SELECT ${ORDER_COLUMNS} FROM orders WHERE student_id = $1 ORDER BY id DESC LIMIT $2 OFFSET $3`,
      [studentId, PAGE_SIZE, (page - 1) * PAGE_SIZE],
    )
    return this.withItems(this.db, rows, toOrder)
  }

  async findForStudent(studentId: number, id: number): Promise<Order | null> {
    const { rows } = await this.db.query(
      `SELECT ${ORDER_COLUMNS} FROM orders WHERE id = $1 AND student_id = $2`,
      [id, studentId],
    )
    return (await this.withItems(this.db, rows, toOrder))[0] ?? null
  }

  // 商家清單：SQL 不選取 pickup_code 與 student_id；由新到舊
  async listForMerchant(merchantId: number, statuses: OrderStatus[]): Promise<MerchantOrderRow[]> {
    const { rows } = await this.db.query(
      `SELECT ${MERCHANT_COLUMNS} FROM orders WHERE merchant_id = $1 AND status = ANY($2) ORDER BY id DESC`,
      [merchantId, statuses],
    )
    return this.withItems(this.db, rows, toMerchantRow)
  }

  // 依歸屬條件鎖列；查不到（含不屬於該擁有者）回 null
  async lockOwned(tx: Tx, id: number, owner: OrderOwner): Promise<Order | null> {
    const [column, ownerId] = 'studentId' in owner ? ['student_id', owner.studentId] : ['merchant_id', owner.merchantId]
    const { rows } = await tx.query(
      `SELECT ${ORDER_COLUMNS} FROM orders WHERE id = $1 AND ${column} = $2 FOR UPDATE`,
      [id, ownerId],
    )
    return (await this.withItems(tx, rows, toOrder))[0] ?? null
  }

  async insert(tx: Tx, order: NewOrder, items: OrderItem[]): Promise<Order> {
    const { rows } = await tx.query(
      `INSERT INTO orders (student_id, merchant_id, merchant_name, submission_key, status, total, pickup_code, created_at)
       VALUES ($1, $2, $3, $4, 'PENDING_ACCEPTANCE', $5, $6, $7)
       RETURNING ${ORDER_COLUMNS}`,
      [order.studentId, order.merchantId, order.merchantName, order.submissionKey, order.total, order.pickupCode, order.createdAt],
    )
    const id = rows[0].id
    const params: unknown[] = []
    const values = items.map((it, i) => {
      params.push(id, i + 1, it.productId, it.name, it.unitPrice, it.quantity, it.subtotal, it.note)
      const b = i * 8
      return `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7}, $${b + 8})`
    })
    await tx.query(
      `INSERT INTO order_items (order_id, line_no, product_id, product_name, unit_price, quantity, subtotal, note) VALUES ${values.join(', ')}`,
      params,
    )
    return toOrder(rows[0], items.map((i) => ({ ...i })))
  }

  // 只寫新狀態對應的那一個時間欄位；是否允許轉換由呼叫端（狀態機）決定
  async updateStatus(tx: Tx, id: number, change: StatusChange): Promise<void> {
    const column = TIME_COLUMN[change.status]
    if (!column) throw new Error(`不能把訂單改成 ${change.status}`)
    if (change.status === 'CANCELLED') {
      await tx.query(
        `UPDATE orders SET status = $2, ${column} = $3, cancel_reason = $4, cancelled_by = $5 WHERE id = $1`,
        [id, change.status, change.at, change.reason ?? null, change.cancelledBy ?? null],
      )
      return
    }
    await tx.query(`UPDATE orders SET status = $2, ${column} = $3 WHERE id = $1`, [id, change.status, change.at])
  }

  private async withItems<T>(q: Queryable, rows: any[], build: (r: any, items: OrderItem[]) => T): Promise<T[]> {
    if (rows.length === 0) return []
    const { rows: itemRows } = await q.query(
      `SELECT order_id, product_id, product_name, unit_price, quantity, subtotal, note
       FROM order_items WHERE order_id = ANY($1) ORDER BY order_id, line_no`,
      [rows.map((r) => r.id)],
    )
    const byOrder = new Map<string, OrderItem[]>()
    for (const r of itemRows) {
      const list = byOrder.get(String(r.order_id)) ?? []
      list.push({
        productId: Number(r.product_id),
        name: r.product_name,
        unitPrice: r.unit_price,
        quantity: r.quantity,
        subtotal: r.subtotal,
        note: r.note,
      })
      byOrder.set(String(r.order_id), list)
    }
    return rows.map((r) => build(r, byOrder.get(String(r.id)) ?? []))
  }
}
