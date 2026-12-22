import { Injectable } from '@nestjs/common'
import { randomBytes } from 'node:crypto'
import { Db, Tx } from '../shared/db'
import type { Actor } from './actor'

const SESSION_TTL_MS = 24 * 3_600_000
const SESSION_ID_PATTERN = /^[0-9a-f]{64}$/

@Injectable()
export class SessionStore {
  constructor(private readonly db: Db) {}

  async create(tx: Tx, accountId: number, now: Date): Promise<{ id: string; expiresAt: Date }> {
    const id = randomBytes(32).toString('hex')
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS)
    await tx.query('INSERT INTO sessions (id, account_id, expires_at) VALUES ($1, $2, $3)', [
      id,
      accountId,
      expiresAt,
    ])
    return { id, expiresAt }
  }

  // 找不到、已到期或格式不對都回傳 null，不拋例外
  async resolve(sessionId: string, now: Date): Promise<Actor | null> {
    if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) return null
    const { rows } = await this.db.query(
      `SELECT a.id, a.role, a.merchant_id
         FROM sessions s JOIN accounts a ON a.id = s.account_id
        WHERE s.id = $1 AND s.expires_at > $2`,
      [sessionId, now],
    )
    const r = rows[0]
    if (!r) return null
    const accountId = Number(r.id)
    switch (r.role) {
      case 'STUDENT':
        return { accountId, role: 'STUDENT' }
      case 'ADMIN':
        return { accountId, role: 'ADMIN' }
      case 'MERCHANT':
        return { accountId, role: 'MERCHANT', merchantId: Number(r.merchant_id) }
      default:
        return null
    }
  }

  async revoke(sessionId: string): Promise<void> {
    if (typeof sessionId !== 'string') return
    await this.db.query('DELETE FROM sessions WHERE id = $1', [sessionId])
  }
}
