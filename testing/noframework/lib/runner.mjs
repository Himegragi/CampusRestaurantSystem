// 自己寫的測試執行器：登記測試、同時執行、逾時、收集結果。
// 不用 node:test、Vitest、Jest、Playwright 等任何測試框架。

const registry = []
let currentFile = '(unknown)'

export function setCurrentFile(file) {
  currentFile = file
}

/**
 * 登記一個測試。
 *   test('名稱', ['TC-001-01'], async (t) => { ... })
 *   test('名稱', ['TC-N01-02'], async (t) => { ... }, { serial: true, timeout: 60_000 })
 * t 提供 note(tc, 文字)、limit(tc, 文字)、db（資料庫通道）。
 * serial：等其他測試都跑完後才單獨執行（會改資料庫結構或全域狀態的測試）。
 */
export function test(title, tcs, fn, opts = {}) {
  if (!Array.isArray(tcs) || tcs.length === 0) throw new Error(`測試「${title}」沒有標案例編號`)
  for (const id of tcs) if (!/^TC-(\d{3}-\d{2}|N\d{2}-\d{2}|DR-\d{2})$/.test(id)) throw new Error(`測試「${title}」的案例編號格式錯誤：${id}`)
  if (registry.some((t) => t.title === title)) throw new Error(`測試名稱重複：${title}`)
  registry.push({ title, tcs, fn, file: currentFile, timeout: opts.timeout ?? 120_000, serial: opts.serial === true })
}

export const registered = () => [...registry]

/**
 * 執行測試：一般測試最多 jobs 個同時跑，serial 測試最後一個一個跑。
 * makeContext(test) 回傳給測試用的 t（含 dispose()）；每完成一個呼叫 onResult(result)。
 */
export async function runTests(tests, { jobs, makeContext, onResult }) {
  const results = []
  const runOne = async (tc) => {
    const ctx = makeContext(tc)
    const started = Date.now()
    let timer
    let error = null
    try {
      await Promise.race([
        Promise.resolve().then(() => tc.fn(ctx)),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(`逾時：超過 ${tc.timeout / 1000} 秒`)), tc.timeout)
        }),
      ])
    } catch (e) {
      error = e
    } finally {
      clearTimeout(timer)
      try {
        await ctx.dispose()
      } catch (e) {
        error ??= e
      }
    }
    const r = { test: tc, ok: error === null, error, ms: Date.now() - started, notes: ctx.notes, limits: ctx.limits }
    results.push(r)
    onResult(r)
  }

  const parallel = tests.filter((t) => !t.serial)
  const serial = tests.filter((t) => t.serial)
  let next = 0
  const worker = async () => {
    while (next < parallel.length) await runOne(parallel[next++])
  }
  await Promise.all(Array.from({ length: Math.min(jobs, parallel.length) }, worker))
  for (const tc of serial) await runOne(tc)
  return results
}
