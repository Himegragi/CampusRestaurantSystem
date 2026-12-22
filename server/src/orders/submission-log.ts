import { Injectable, Logger } from '@nestjs/common'

export interface SubmissionLogEntry {
  time: string
  studentId: number
  merchantId: number | null
  submissionKey: string | null
  status: number
  orderId: number | null
  code: string | null
}

// 送單日誌（SDS 3.3.2）：一次送單一行 JSON，不含取餐碼與電子郵件（NFR-001）
@Injectable()
export class SubmissionLog {
  readonly logger = new Logger('OrderSubmission')

  record(entry: SubmissionLogEntry): void {
    this.logger.log(JSON.stringify(entry))
  }
}
