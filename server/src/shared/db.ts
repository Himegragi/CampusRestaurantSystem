import { Injectable, OnModuleDestroy } from '@nestjs/common'
import { Pool, QueryResult, QueryResultRow } from 'pg'

// 交易物件：只能執行 SQL，且只在 transaction(fn) 執行期間有效
export interface Tx {
  query<R extends QueryResultRow = any>(text: string, params?: unknown[]): Promise<QueryResult<R>>
}

export type TxResult<T> = { commit: boolean; value: T }

@Injectable()
export class Db implements OnModuleDestroy {
  private readonly pool: Pool

  constructor() {
    const connectionString = process.env.DATABASE_URL
    if (!connectionString) {
      throw new Error('缺少環境變數 DATABASE_URL，無法連線資料庫')
    }
    // 每條連線的時區固定為 Asia/Taipei（DR-002）；隔離等級用預設 READ COMMITTED（DD-2）
    this.pool = new Pool({ connectionString, options: '-c TimeZone=Asia/Taipei' })
    this.pool.on('error', (err: Error) => console.error(err.message))
  }

  query<R extends QueryResultRow = any>(text: string, params?: unknown[]): Promise<QueryResult<R>> {
    return this.pool.query<R>(text, params as any[])
  }

  async transaction<T>(fn: (tx: Tx) => Promise<TxResult<T>>): Promise<T> {
    const client = await this.pool.connect()
    let active = true
    const tx: Tx = {
      query(text, params) {
        if (!active) return Promise.reject(new Error('交易已結束，Tx 不可再使用'))
        return client.query(text, params as any[])
      },
    }
    let releaseErr: Error | undefined
    try {
      await client.query('BEGIN')
      let result: TxResult<T>
      try {
        result = await fn(tx)
      } finally {
        active = false
      }
      await client.query(result.commit ? 'COMMIT' : 'ROLLBACK')
      return result.value
    } catch (err) {
      try {
        await client.query('ROLLBACK')
      } catch (rollbackErr) {
        // 回滾失敗代表連線已損壞，釋放時帶上錯誤讓連線池丟棄它
        releaseErr = rollbackErr instanceof Error ? rollbackErr : new Error(String(rollbackErr))
      }
      throw err
    } finally {
      client.release(releaseErr)
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end()
  }
}
