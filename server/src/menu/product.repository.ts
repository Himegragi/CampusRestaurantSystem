import { Injectable } from '@nestjs/common'
import { Db, Tx } from '../shared/db'
import type { Product, ProductInput, ProductPatch } from './menu.types'

const COLUMNS = 'id, merchant_id, name, unit_price, listed, available'

function toProduct(r: any): Product {
  return {
    id: Number(r.id),
    merchantId: Number(r.merchant_id),
    name: r.name,
    unitPrice: r.unit_price,
    listed: r.listed,
    available: r.available,
  }
}

const FIELD_COLUMNS: Record<keyof ProductInput, string> = {
  name: 'name',
  unitPrice: 'unit_price',
  available: 'available',
  listed: 'listed',
}

@Injectable()
export class ProductRepository {
  constructor(private readonly db: Db) {}

  async listByMerchant(merchantId: number, listedOnly: boolean): Promise<Product[]> {
    const { rows } = await this.db.query(
      `SELECT ${COLUMNS} FROM products WHERE merchant_id = $1 AND ($2::boolean = false OR listed) ORDER BY id`,
      [merchantId, listedOnly],
    )
    return rows.map(toProduct)
  }

  async insert(merchantId: number, input: ProductInput): Promise<Product> {
    const { rows } = await this.db.query(
      `INSERT INTO products (merchant_id, name, unit_price, available, listed)
       VALUES ($1, $2, $3, $4, $5) RETURNING ${COLUMNS}`,
      [merchantId, input.name, input.unitPrice, input.available, input.listed],
    )
    return toProduct(rows[0])
  }

  // 同時比對商品編號與商家編號；不屬於該商家時回傳 null
  async update(merchantId: number, id: number, patch: ProductPatch): Promise<Product | null> {
    const sets: string[] = []
    const params: unknown[] = [id, merchantId]
    for (const key of Object.keys(FIELD_COLUMNS) as Array<keyof ProductInput>) {
      if (patch[key] === undefined) continue
      params.push(patch[key])
      sets.push(`${FIELD_COLUMNS[key]} = $${params.length}`)
    }
    if (sets.length === 0) return null
    const { rows } = await this.db.query(
      `UPDATE products SET ${sets.join(', ')} WHERE id = $1 AND merchant_id = $2 RETURNING ${COLUMNS}`,
      params,
    )
    return rows[0] ? toProduct(rows[0]) : null
  }

  // 依編號排序鎖列，避免死結（DD-2）
  async lockByIds(tx: Tx, ids: number[]): Promise<Product[]> {
    const { rows } = await tx.query(
      `SELECT ${COLUMNS} FROM products WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE`,
      [ids],
    )
    return rows.map(toProduct)
  }

  async decreaseAvailable(tx: Tx, id: number, quantity: number): Promise<void> {
    await tx.query('UPDATE products SET available = available - $2 WHERE id = $1', [id, quantity])
  }

  async increaseAvailable(tx: Tx, id: number, quantity: number): Promise<void> {
    await tx.query('UPDATE products SET available = available + $2 WHERE id = $1', [id, quantity])
  }
}
