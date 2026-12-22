import { Injectable } from '@nestjs/common'
import { Db, Tx } from '../shared/db'
import { AppError, validationError } from '../shared/errors'
import type { Role } from './actor'
import { isValidEmail, normalizeEmail } from './email'

export interface Account {
  id: number
  email: string
  role: Role
  merchantId: number | null
}

export interface AccountView {
  accountId: number
  email: string
  role: Role
  merchantId: number | null
}

const toNum = (v: string | number | null): number | null => (v === null ? null : Number(v))

function toAccount(r: any): Account {
  return { id: Number(r.id), email: r.email, role: r.role, merchantId: toNum(r.merchant_id) }
}

function toView(r: any): AccountView {
  return { accountId: Number(r.id), email: r.email, role: r.role, merchantId: toNum(r.merchant_id) }
}

@Injectable()
export class AccountService {
  constructor(private readonly db: Db) {}

  async listAccounts(): Promise<AccountView[]> {
    const { rows } = await this.db.query(
      `SELECT id, email, role, merchant_id FROM accounts WHERE role IN ('MERCHANT', 'ADMIN') ORDER BY id`,
    )
    return rows.map(toView)
  }

  async createAccount(input: {
    email: string
    role: 'MERCHANT' | 'ADMIN'
    merchantId?: number
  }): Promise<number> {
    const email = normalizeEmail(String(input.email ?? ''))
    if (!isValidEmail(email)) throw validationError('信箱格式不正確')
    const { role, merchantId } = input
    if (role === 'MERCHANT') {
      if (!Number.isSafeInteger(merchantId) || (merchantId as number) <= 0) {
        throw validationError('商家帳號必須指定商家')
      }
    } else if (role === 'ADMIN') {
      if (merchantId !== undefined && merchantId !== null) {
        throw validationError('管理員帳號不能指定商家')
      }
    } else {
      throw validationError('角色只能是商家或管理員')
    }
    try {
      const { rows } = await this.db.query(
        'INSERT INTO accounts (email, role, merchant_id) VALUES ($1, $2, $3) RETURNING id',
        [email, role, role === 'MERCHANT' ? merchantId : null],
      )
      return Number(rows[0].id)
    } catch (err) {
      const e = err as { code?: string; constraint?: string }
      if (e.code === '23505' && e.constraint === 'accounts_email_key') {
        throw new AppError(409, 'EMAIL_TAKEN', '此信箱已有帳號')
      }
      if (e.code === '23505' && e.constraint === 'accounts_merchant_id_key') {
        throw new AppError(409, 'MERCHANT_HAS_ACCOUNT', '此商家已有帳號')
      }
      if (e.code === '23503') throw new AppError(404, 'NOT_FOUND', '找不到商家')
      throw err
    }
  }

  async getProfile(accountId: number): Promise<AccountView | null> {
    const { rows } = await this.db.query('SELECT id, email, role, merchant_id FROM accounts WHERE id = $1', [
      accountId,
    ])
    return rows[0] ? toView(rows[0]) : null
  }

  // 已有帳號就回傳該帳號（不論角色）；否則建立學生帳號。email 須已正規化
  async findOrCreateStudent(tx: Tx, email: string): Promise<Account> {
    await tx.query(
      `INSERT INTO accounts (email, role) VALUES ($1, 'STUDENT') ON CONFLICT (email) DO NOTHING`,
      [email],
    )
    const { rows } = await tx.query('SELECT id, email, role, merchant_id FROM accounts WHERE email = $1', [
      email,
    ])
    return toAccount(rows[0])
  }
}
