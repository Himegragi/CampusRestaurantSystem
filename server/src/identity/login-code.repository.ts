import { Injectable } from '@nestjs/common'
import { Db, Tx } from '../shared/db'
import type { LoginCodeRow } from './login-code-check'

export type StoredLoginCode = LoginCodeRow & { sentAt: Date }

const CODE_TTL_MS = 10 * 60_000

const SELECT_ROW = `SELECT code_hash, sent_at, expires_at, failed_attempts, used_at
                      FROM login_codes WHERE email = $1 FOR UPDATE`

function toRow(r: any): StoredLoginCode {
  return {
    codeHash: r.code_hash,
    sentAt: r.sent_at,
    expiresAt: r.expires_at,
    failedAttempts: r.failed_attempts,
    usedAt: r.used_at,
  }
}

@Injectable()
export class LoginCodeRepository {
  constructor(private readonly db: Db) {}

  // 先以信箱雜湊取得交易層級 advisory lock（缺列時也能序列化），再另一句鎖列。
  // email 須已正規化。
  async lockForIssue(tx: Tx, email: string): Promise<StoredLoginCode | null> {
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [email])
    const { rows } = await tx.query(SELECT_ROW, [email])
    return rows[0] ? toRow(rows[0]) : null
  }

  async lockByEmail(tx: Tx, email: string): Promise<StoredLoginCode | null> {
    const { rows } = await tx.query(SELECT_ROW, [email])
    return rows[0] ? toRow(rows[0]) : null
  }

  async issue(tx: Tx, email: string, codeHash: Buffer, now: Date): Promise<Date> {
    const expiresAt = new Date(now.getTime() + CODE_TTL_MS)
    const { rows } = await tx.query(
      `INSERT INTO login_codes (email, code_hash, sent_at, expires_at, failed_attempts, used_at)
       VALUES ($1, $2, $3, $4, 0, NULL)
       ON CONFLICT (email) DO UPDATE
         SET code_hash = EXCLUDED.code_hash, sent_at = EXCLUDED.sent_at,
             expires_at = EXCLUDED.expires_at, failed_attempts = 0, used_at = NULL
       RETURNING sent_at`,
      [email, codeHash, now, expiresAt],
    )
    return rows[0].sent_at
  }

  // 直接用連線池讀取已提交的最新值
  async findSentAt(email: string): Promise<Date | null> {
    const { rows } = await this.db.query('SELECT sent_at FROM login_codes WHERE email = $1', [email])
    return rows[0]?.sent_at ?? null
  }

  async recordFailure(tx: Tx, email: string): Promise<void> {
    await tx.query('UPDATE login_codes SET failed_attempts = failed_attempts + 1 WHERE email = $1', [email])
  }

  async markUsed(tx: Tx, email: string, now: Date): Promise<void> {
    await tx.query('UPDATE login_codes SET used_at = $2 WHERE email = $1', [email, now])
  }
}
