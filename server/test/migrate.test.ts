import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Client } from 'pg'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../src/shared/migrate'

const url = () => process.env.DATABASE_URL as string

async function sql<R = any>(text: string): Promise<R[]> {
  const c = new Client({ connectionString: url() })
  await c.connect()
  try {
    return (await c.query(text)).rows
  } finally {
    await c.end()
  }
}

describe('runMigrations', () => {
  let dir: string
  const put = (name: string, body: string) => writeFile(path.join(dir, name), body)
  const versions = async () =>
    (await sql<{ version: string }>('SELECT version FROM schema_migrations ORDER BY version')).map(
      (r) => r.version,
    )

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'migr-'))
    await sql('DROP TABLE IF EXISTS schema_migrations, mig_a, mig_b, mig_c')
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
    await sql('DROP TABLE IF EXISTS schema_migrations, mig_a, mig_b, mig_c')
  })

  it('依序套用並記錄，第二次不做事', async () => {
    await put('0002_b.sql', 'CREATE TABLE mig_b (id int REFERENCES mig_a(id));')
    await put('0001_a.sql', 'CREATE TABLE mig_a (id int PRIMARY KEY);')
    await put('notes.txt', 'ignored')
    expect(await runMigrations(url(), dir)).toEqual(['0001_a.sql', '0002_b.sql'])
    expect(await versions()).toEqual(['0001_a.sql', '0002_b.sql'])
    expect(await runMigrations(url(), dir)).toEqual([])
  })

  it('失敗的檔案只回滾自己，並在錯誤訊息指出檔名', async () => {
    await put('0001_a.sql', 'CREATE TABLE mig_a (id int);')
    await put('0002_bad.sql', 'CREATE TABLE mig_b (id int); SELECT nope FROM nowhere;')
    await put('0003_c.sql', 'CREATE TABLE mig_c (id int);')
    await expect(runMigrations(url(), dir)).rejects.toThrow('0002_bad.sql')
    expect(await versions()).toEqual(['0001_a.sql'])
    const t = await sql<{ n: string }>(
      "SELECT table_name AS n FROM information_schema.tables WHERE table_name IN ('mig_a','mig_b','mig_c')",
    )
    expect(t.map((r) => r.n)).toEqual(['mig_a'])
  })

  it('並行執行時每個檔案只套用一次', async () => {
    await put('0001_a.sql', 'CREATE TABLE mig_a (id int);')
    await put('0002_b.sql', 'CREATE TABLE mig_b (id int);')
    const runs = await Promise.all([runMigrations(url(), dir), runMigrations(url(), dir)])
    expect(runs.flat().sort()).toEqual(['0001_a.sql', '0002_b.sql'])
    expect(await versions()).toEqual(['0001_a.sql', '0002_b.sql'])
  })
})
