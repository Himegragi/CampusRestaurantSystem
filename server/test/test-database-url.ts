export function selectTestDatabaseUrl(env: Record<string, string | undefined>): string | undefined {
  const candidate = env.TEST_DATABASE_URL
  if (candidate === undefined) return undefined
  if (env.STRYKER_MUTATOR_WORKER !== undefined) {
    // 並行的測試行程會共用同一個資料庫，互相干擾造成的失敗會被算成「抓到」，使分數虛高
    throw new Error('執行 mutation testing 時不能設定 TEST_DATABASE_URL')
  }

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
