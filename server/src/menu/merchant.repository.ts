import { Injectable } from '@nestjs/common'
import { Db, Tx } from '../shared/db'
import type { Merchant, MerchantInput, MerchantPatch } from './menu.types'

const COLUMNS = 'id, name, location, pickup_instructions, accepting'

function toMerchant(r: any): Merchant {
  return {
    id: Number(r.id),
    name: r.name,
    location: r.location,
    pickupInstructions: r.pickup_instructions,
    accepting: r.accepting,
  }
}

const FIELD_COLUMNS: Record<keyof MerchantInput, string> = {
  name: 'name',
  location: 'location',
  pickupInstructions: 'pickup_instructions',
}

@Injectable()
export class MerchantRepository {
  constructor(private readonly db: Db) {}

  async listAll(): Promise<Merchant[]> {
    const { rows } = await this.db.query(`SELECT ${COLUMNS} FROM merchants ORDER BY id`)
    return rows.map(toMerchant)
  }

  async findById(id: number): Promise<Merchant | null> {
    const { rows } = await this.db.query(`SELECT ${COLUMNS} FROM merchants WHERE id = $1`, [id])
    return rows[0] ? toMerchant(rows[0]) : null
  }

  // 共享鎖：多筆送單可同時讀取，但會擋住接單開關的更新（SDS 3.2.2）
  async lockShared(tx: Tx, id: number): Promise<Merchant | null> {
    const { rows } = await tx.query(`SELECT ${COLUMNS} FROM merchants WHERE id = $1 FOR SHARE`, [id])
    return rows[0] ? toMerchant(rows[0]) : null
  }

  async insert(input: MerchantInput): Promise<number> {
    const { rows } = await this.db.query(
      'INSERT INTO merchants (name, location, pickup_instructions) VALUES ($1, $2, $3) RETURNING id',
      [input.name, input.location, input.pickupInstructions],
    )
    return Number(rows[0].id)
  }

  // 只更新有提供的欄位；找不到回傳 null
  async update(id: number, patch: MerchantPatch): Promise<Merchant | null> {
    const sets: string[] = []
    const params: unknown[] = [id]
    for (const key of Object.keys(FIELD_COLUMNS) as Array<keyof MerchantInput>) {
      if (patch[key] === undefined) continue
      params.push(patch[key])
      sets.push(`${FIELD_COLUMNS[key]} = $${params.length}`)
    }
    if (sets.length === 0) return this.findById(id)
    const { rows } = await this.db.query(
      `UPDATE merchants SET ${sets.join(', ')} WHERE id = $1 RETURNING ${COLUMNS}`,
      params,
    )
    return rows[0] ? toMerchant(rows[0]) : null
  }

  async setAccepting(id: number, accepting: boolean): Promise<Merchant | null> {
    const { rows } = await this.db.query(
      `UPDATE merchants SET accepting = $2 WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, accepting],
    )
    return rows[0] ? toMerchant(rows[0]) : null
  }
}
