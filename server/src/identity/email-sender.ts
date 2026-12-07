import { Injectable } from '@nestjs/common'

export interface EmailSender {
  send(to: string, subject: string, text: string): Promise<void>
}

export const EMAIL_SENDER = Symbol('EMAIL_SENDER')

// 透過 Mailpit 的 HTTP API 寄信；內文含驗證碼，不可寫入日誌（NFR-001）
@Injectable()
export class MailpitEmailSender implements EmailSender {
  async send(to: string, subject: string, text: string): Promise<void> {
    const base = process.env.MAILPIT_URL
    const from = process.env.MAIL_FROM
    if (!base || !from) throw new Error('缺少環境變數 MAILPIT_URL 或 MAIL_FROM，無法寄信')
    const res = await fetch(`${base.replace(/\/+$/, '')}/api/v1/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ From: { Email: from }, To: [{ Email: to }], Subject: subject, Text: text }),
      signal: AbortSignal.timeout(5_000),
    })
    if (!res.ok) throw new Error(`寄信失敗：Mailpit 回應 ${res.status}`)
  }
}

export interface SentEmail {
  to: string
  subject: string
  text: string
}

// 測試用：記錄寄出的信，可指定失敗
export class RecordingEmailSender implements EmailSender {
  readonly sent: SentEmail[] = []
  failAlways = false
  private failures = 0

  failNext(count = 1): void {
    this.failures += count
  }

  async send(to: string, subject: string, text: string): Promise<void> {
    if (this.failAlways || this.failures > 0) {
      if (this.failures > 0) this.failures--
      throw new Error('模擬寄信失敗')
    }
    this.sent.push({ to, subject, text })
  }
}
