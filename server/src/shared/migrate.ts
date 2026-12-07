import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { Client } from 'pg'

// 固定的 advisory lock 鍵，讓同時執行的 migration 排隊
const LOCK_KEY = 8_100_001

export async function runMigrations(
  databaseUrl: string,
  migrationsDir: string = path.resolve(__dirname, '../../migrations'),
): Promise<string[]> {
  const files = (await readdir(migrationsDir)).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort()
  const client = new Client({ connectionString: databaseUrl, options: '-c TimeZone=Asia/Taipei' })
  await client.connect()
  const applied: string[] = []
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY])
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         version text PRIMARY KEY,
         applied_at timestamptz NOT NULL
       )`,
    )
    const done = new Set(
      (await client.query<{ version: string }>('SELECT version FROM schema_migrations')).rows.map(
        (r) => r.version,
      ),
    )
    for (const file of files) {
      if (done.has(file)) continue
      const sql = await readFile(path.join(migrationsDir, file), 'utf8')
      try {
        await client.query('BEGIN')
        await client.query(sql)
        await client.query('INSERT INTO schema_migrations (version, applied_at) VALUES ($1, now())', [file])
        await client.query('COMMIT')
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined)
        const reason = err instanceof Error ? err.message : String(err)
        throw new Error(`migration ${file} 失敗：${reason}`, { cause: err })
      }
      applied.push(file)
    }
    return applied
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => undefined)
    await client.end()
  }
}

if (require.main === module) {
  const url = process.env.DATABASE_URL
  if (!url) {
    console.error('缺少環境變數 DATABASE_URL')
    process.exit(1)
  }
  runMigrations(url).then(
    (applied) => {
      console.log(applied.length ? `已套用：${applied.join(', ')}` : '沒有待套用的 migration')
    },
    (err) => {
      console.error(err instanceof Error ? err.message : err)
      process.exit(1)
    },
  )
}
