export function selectTestDatabaseUrl(env: Record<string, string | undefined>): string | undefined {
  const candidate = env.TEST_DATABASE_URL
  if (candidate === undefined) return undefined

  const invalid = () => new Error('TEST_DATABASE_URL 必須是指向名稱以 _test 結尾的 PostgreSQL 資料庫網址')
  let url: URL
  let database: string
  try {
    url = new URL(candidate)
    database = decodeURI(url.pathname.slice(1))
  } catch {
    throw invalid()
  }
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !url.hostname ||
    !database.endsWith('_test') ||
    /[/\x00]/.test(database) ||
    Buffer.byteLength(database) > 63 ||
    url.searchParams.has('host') ||
    url.searchParams.has('database')
  ) throw invalid()

  return url.href
}
