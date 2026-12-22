import { Injectable } from '@nestjs/common'
import { createHmac, randomInt } from 'node:crypto'

@Injectable()
export class CodeHasher {
  private readonly secret: string

  constructor() {
    const secret = process.env.LOGIN_CODE_SECRET
    if (!secret || secret.length < 32) {
      throw new Error('缺少環境變數 LOGIN_CODE_SECRET，或長度不足 32 個字元')
    }
    this.secret = secret
  }

  // HMAC-SHA256，密鑰為伺服器端設定
  hash(code: string): Buffer {
    return createHmac('sha256', this.secret).update(code).digest()
  }

  // 6 位數字，不足補零
  generate(): string {
    return String(randomInt(0, 1_000_000)).padStart(6, '0')
  }
}
