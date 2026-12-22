import { describe, expect, it } from 'vitest'
import { selectTestDatabaseUrl } from './test-database-url'

describe('測試資料庫選擇', () => {
  it('忽略繼承的 DATABASE_URL，預設由測試啟動內嵌資料庫', () => {
    expect(selectTestDatabaseUrl({ DATABASE_URL: 'postgres://localhost/campus' })).toBeUndefined()
  })

  it('只採用明確指定的測試資料庫，並將安全網址傳給測試', () => {
    expect(selectTestDatabaseUrl({
      DATABASE_URL: 'postgres://localhost/campus',
      TEST_DATABASE_URL: 'postgres://localhost/campus_test?sslmode=disable',
    })).toBe('postgres://localhost/campus_test?sslmode=disable')
    expect(new URL(process.env.DATABASE_URL!).pathname).toMatch(/_test$/)
  })

  it('mutation testing 不可使用外部資料庫', () => {
    expect(() => selectTestDatabaseUrl({
      STRYKER_MUTATOR_WORKER: '0',
      TEST_DATABASE_URL: 'postgres://localhost/campus_test',
    })).toThrow('mutation testing')
    expect(selectTestDatabaseUrl({ STRYKER_MUTATOR_WORKER: '0' })).toBeUndefined()
  })

  it.each([
    '',
    'not-a-url',
    'https://localhost/campus_test',
    'postgres://localhost/campus',
    'postgres://localhost/campus_test?host=%2Ftmp&db=campus',
    'postgres://localhost/campus_test?database=campus',
  ])('拒絕不安全的外部資料庫設定 %j', (url) => {
    expect(() => selectTestDatabaseUrl({ TEST_DATABASE_URL: url })).toThrow('TEST_DATABASE_URL')
  })
})
