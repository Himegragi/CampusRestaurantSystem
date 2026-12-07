import { Controller, Get } from '@nestjs/common'
import { Db } from '../shared/db'
import { AppError } from '../shared/errors'

@Controller('health')
export class HealthController {
  constructor(private readonly db: Db) {}

  @Get()
  async check(): Promise<{ status: string; db: string }> {
    try {
      await this.db.query('SELECT 1')
    } catch {
      throw new AppError(503, 'DB_UNAVAILABLE', '資料庫無法連線')
    }
    return { status: 'ok', db: 'ok' }
  }
}
