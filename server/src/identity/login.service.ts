import { Inject, Injectable } from '@nestjs/common'
import { CLOCK, Clock } from '../shared/clock'
import { Db } from '../shared/db'
import { AppError, validationError } from '../shared/errors'
import type { Role } from './actor'
import { AccountService } from './account.service'
import { CodeHasher } from './code-hasher'
import { EMAIL_SENDER, EmailSender } from './email-sender'
import { isValidEmail, normalizeEmail } from './email'
import { checkCode, retryAfterSeconds } from './login-code-check'
import { LoginCodeRepository } from './login-code.repository'
import { SessionStore } from './session.store'

export type RequestCodeResult =
  | { kind: 'CODE_SENT' }
  | { kind: 'RESEND_TOO_SOON' | 'EMAIL_SEND_FAILED'; retryAfterSeconds: number }

export interface LoginResult {
  sessionId: string
  expiresAt: Date
  role: Role
}

const RESEND_COOLDOWN_MS = 60_000
const MAX_REGENERATE = 10

type IssueOutcome = 'ISSUED' | 'TOO_SOON' | 'EMAIL_SEND_FAILED'

@Injectable()
export class LoginService {
  constructor(
    private readonly db: Db,
    private readonly codes: LoginCodeRepository,
    private readonly sessions: SessionStore,
    private readonly accounts: AccountService,
    private readonly hasher: CodeHasher,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async requestCode(rawEmail: string): Promise<RequestCodeResult> {
    const email = normalizeEmail(rawEmail)
    if (!isValidEmail(email)) throw validationError('信箱格式不正確')

    // 先產生驗證碼與雜湊；碼與舊碼相同時在鎖內重抽
    let code = this.hasher.generate()
    let hash = this.hasher.hash(code)

    const outcome = await this.db.transaction<IssueOutcome>(async (tx) => {
      const existing = await this.codes.lockForIssue(tx, email)
      const now = this.clock.now() // 取得鎖之後才取時間
      if (existing && now.getTime() < existing.sentAt.getTime() + RESEND_COOLDOWN_MS) {
        return { commit: false, value: 'TOO_SOON' }
      }
      if (existing) {
        const previousHash = Buffer.from(existing.codeHash)
        for (let i = 0; i < MAX_REGENERATE && previousHash.equals(hash); i++) {
          code = this.hasher.generate()
          hash = this.hasher.hash(code)
        }
        if (previousHash.equals(hash)) return { commit: false, value: 'EMAIL_SEND_FAILED' }
      }
      await this.codes.issue(tx, email, hash, now)
      return { commit: true, value: 'ISSUED' }
    })

    if (outcome === 'ISSUED') {
      try {
        await this.sender.send(
          email,
          '校園點餐系統登入驗證碼',
          `您的登入驗證碼是 ${code}，10 分鐘內有效。如果不是您本人操作，請忽略這封信。`,
        )
        return { kind: 'CODE_SENT' }
      } catch {
        // 不記錄例外內容，避免內文帶出驗證碼；寫入與冷卻仍生效
        return { kind: 'EMAIL_SEND_FAILED', retryAfterSeconds: await this.remaining(email) }
      }
    }
    return {
      kind: outcome === 'TOO_SOON' ? 'RESEND_TOO_SOON' : outcome,
      retryAfterSeconds: await this.remaining(email),
    }
  }

  // 讀取已提交的最新 sent_at，並再取一次時間（並行重寄時以新版為準）
  private async remaining(email: string): Promise<number> {
    const sentAt = await this.codes.findSentAt(email)
    const responseNow = this.clock.now()
    return sentAt ? retryAfterSeconds(sentAt, responseNow) : 0
  }

  async login(rawEmail: string, code: string): Promise<LoginResult> {
    const email = normalizeEmail(rawEmail)
    if (!isValidEmail(email) || !/^\d{6}$/.test(code)) throw validationError('信箱或驗證碼格式不正確')
    const hash = this.hasher.hash(code)

    const result = await this.db.transaction<LoginResult | null>(async (tx) => {
      const row = await this.codes.lockByEmail(tx, email)
      const now = this.clock.now()
      const check = checkCode(row, hash, now)
      if (check === 'INVALID') return { commit: false, value: null }
      if (check === 'MISMATCH') {
        await this.codes.recordFailure(tx, email)
        return { commit: true, value: null }
      }
      await this.codes.markUsed(tx, email, now)
      const account = await this.accounts.findOrCreateStudent(tx, email)
      const session = await this.sessions.create(tx, account.id, now)
      return { commit: true, value: { sessionId: session.id, expiresAt: session.expiresAt, role: account.role } }
    })
    if (!result) throw new AppError(422, 'CODE_INVALID', '驗證碼錯誤或已失效')
    return result
  }

  logout(sessionId: string): Promise<void> {
    return this.sessions.revoke(sessionId)
  }
}
