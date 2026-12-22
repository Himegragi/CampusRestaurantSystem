// 無框架系統測試的入口。只用 Node.js 內建模組，不需要 npm install。
// 用法：在 testing/noframework/ 執行 node run.mjs [選項]（node run.mjs --help 看選項）
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// 直接匯入 server/src 的 .ts 時，Node 會提醒 server/package.json 沒寫 type；與測試無關，不顯示
process.removeAllListeners('warning')
process.on('warning', (w) => {
  if (w.code !== 'MODULE_TYPELESS_PACKAGE_JSON' && w.name !== 'ExperimentalWarning') console.warn(w)
})
// 測試失敗時可能留下還沒 await 的請求；記下來，不讓整個程序結束
process.on('unhandledRejection', (e) => console.error(`（未處理的非同步錯誤，不影響判定）${e?.message ?? e}`))

const { BASE_URL, HERE, MAILPIT_URL, RESULTS_DIR, ROOT, sleep } = await import('./lib/env.mjs')
const { DbAgent, compose, seedAdmin } = await import('./lib/docker.mjs')
const { Api } = await import('./lib/http.mjs')
const { mailpitReady } = await import('./lib/mail.mjs')
const { loginFirstAdmin } = await import('./lib/sys.mjs')
const { registered, runTests, setCurrentFile } = await import('./lib/runner.mjs')
const { countBy, formatError, judge, summaryLine, writeReport, NOT_RUN } = await import('./lib/report.mjs')
const { CASES, LIMITS, OUT_OF_SCOPE } = await import('./cases.mjs')

const HELP = `用法：node run.mjs [選項]
  （不加選項）  從乾淨狀態重建系統（docker compose down -v、up --build），執行全部測試，測完關閉系統
  --keep        測完不關閉系統、不刪除自動建立的 .env
  --no-rebuild  不重建系統，直接測目前執行中的系統（測完也不關閉）
  --grep 文字   只跑名稱、案例編號或檔名含有這段文字的測試
  --jobs N      同時執行的測試數（預設 6）
  --list        只列出測試，不執行
報告寫在 testing/noframework/results/<時間>_<commit>/report.md`

function parseArgs(argv) {
  const o = { keep: false, noRebuild: false, grep: null, jobs: 6, list: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--keep') o.keep = true
    else if (a === '--no-rebuild') o.noRebuild = true
    else if (a === '--list') o.list = true
    else if (a === '--help' || a === '-h') o.help = true
    else if (a === '--grep') o.grep = argv[++i]
    else if (a === '--jobs') o.jobs = Math.max(1, Number(argv[++i]) || 1)
    else throw new Error(`不認得的選項：${a}\n${HELP}`)
  }
  return o
}

function gitCommit() {
  try {
    return execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim()
  } catch {
    return 'nogit'
  }
}

const stamp = (d) => {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/** 沒有 .env 時從 .env.example 建立，並產生隨機的 LOGIN_CODE_SECRET；回傳是否新建 */
function ensureEnv() {
  const file = join(ROOT, '.env')
  if (existsSync(file)) return false
  const secret = randomBytes(32).toString('hex')
  const text = readFileSync(join(ROOT, '.env.example'), 'utf8').replace(/^LOGIN_CODE_SECRET=.*$/m, `LOGIN_CODE_SECRET=${secret}`)
  writeFileSync(file, text)
  return true
}

const HOW_TO_START = [
  '系統沒有在執行。請在 testing/noframework/ 執行 node run.mjs（會建立 .env、重建系統並執行測試），',
  '或先在專案根目錄 docker compose up --build -d --wait，再執行 node run.mjs --no-rebuild。',
].join('\n')

async function preflight() {
  const deadline = Date.now() + 60_000
  let last = ''
  for (;;) {
    try {
      const h = await new Api().get('/health')
      if (h.status === 200 && h.body?.status === 'ok' && h.body?.db === 'ok') break
      last = `${h.status} ${h.text}`
    } catch (e) {
      last = e.message
    }
    if (Date.now() >= deadline) throw new Error(`無法連到 ${BASE_URL}/health（${last}）。\n${HOW_TO_START}`)
    await sleep(1000)
  }
  try {
    await mailpitReady()
  } catch (e) {
    throw new Error(`無法連到 Mailpit ${MAILPIT_URL}（${e.message}）。\n${HOW_TO_START}`)
  }
}

function makeContext(tc, agent) {
  const held = []
  const ctx = {
    title: tc.title,
    notes: [],
    limits: [],
    /** 記下觀察或量測值，列在報告的「觀察與量測」 */
    note: (id, text) => ctx.notes.push({ tc: id, text }),
    /** 記下這次沒有驗證到的條件，該案例報告為「部分條件未驗證」 */
    limit: (id, text) => ctx.limits.push({ tc: id, text }),
    db: {
      query: (sql, params) => agent.query(sql, params),
      rows: (sql, params) => agent.rows(sql, params),
      one: (sql, params) => agent.one(sql, params),
      value: (sql, params) => agent.value(sql, params),
      begin: async () => {
        const h = await agent.begin()
        held.push(h)
        return h
      },
      blockedBy: (pid) => agent.blockedBy(pid),
      waitBlocked: (pid, n, timeoutMs) => agent.waitBlocked(pid, n, timeoutMs),
      appDbTimezone: () => agent.appDbTimezone(),
    },
    dispose: async () => {
      for (const h of held) await h.close()
    },
  }
  return ctx
}

function printResult(r) {
  const mark = r.ok ? '✔' : '✘'
  console.log(`${mark} ${(r.ms / 1000).toFixed(1).padStart(5)}s  ${r.test.tcs.join(' ')}  ${r.test.title}`)
  if (!r.ok) console.log(formatError(r.error).replace(/^/gm, '      '))
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    console.log(HELP)
    return 0
  }

  const testDir = join(HERE, 'tests')
  for (const f of readdirSync(testDir).filter((x) => x.endsWith('.mjs')).sort()) {
    setCurrentFile(`tests/${f}`)
    await import(pathToFileURL(join(testDir, f)).href)
  }
  const known = new Set(CASES.map((c) => c.id))
  let tests = registered()
  for (const t of tests) for (const id of t.tcs) if (!known.has(id)) throw new Error(`測試「${t.title}」標了 STS 沒有的案例 ${id}`)
  if (opts.grep) tests = tests.filter((t) => t.title.includes(opts.grep) || t.file.includes(opts.grep) || t.tcs.some((id) => id.includes(opts.grep)))

  if (opts.list) {
    for (const t of tests) console.log(`${t.file}  ${t.tcs.join(' ')}  ${t.title}${t.serial ? '（最後單獨執行）' : ''}`)
    console.log(`共 ${tests.length} 個測試`)
    return 0
  }
  if (tests.length === 0) throw new Error('沒有符合條件的測試')

  const startedAt = new Date()
  let createdEnv = false
  let agent = null
  try {
    if (!opts.noRebuild) {
      createdEnv = ensureEnv()
      compose(['down', '-v'], { inherit: true })
      compose(['up', '--build', '-d', '--wait'], { inherit: true })
    }
    await preflight()
    seedAdmin()
    agent = await DbAgent.start()
    await loginFirstAdmin()

    console.log(`\n執行 ${tests.length} 個測試（同時 ${opts.jobs} 個）…\n`)
    const results = await runTests(tests, { jobs: opts.jobs, makeContext: (tc) => makeContext(tc, agent), onResult: printResult })

    const judged = judge(CASES, results, { limits: LIMITS, outOfScope: OUT_OF_SCOPE })
    const meta = {
      startedAt: startedAt.toISOString(),
      commit: gitCommit(),
      baseUrl: BASE_URL,
      node: process.version,
      durationMs: Date.now() - startedAt.getTime(),
      grep: opts.grep,
    }
    const dir = join(RESULTS_DIR, `${stamp(startedAt)}_${meta.commit}`)
    writeReport(dir, { meta, judged, results })

    const k = countBy(judged)
    const failed = results.filter((r) => !r.ok).length
    console.log(`\n測試：通過 ${results.length - failed}／失敗 ${failed}／共 ${results.length}`)
    console.log(`案例：${summaryLine(k)}`)
    console.log(`報告：${join(dir, 'report.md')}`)
    if (!opts.grep && k.notRun > 0) {
      console.log(`有 ${k.notRun} 個案例沒有任何測試：${judged.filter((c) => c.status === NOT_RUN).map((c) => c.id).join('、')}`)
    }
    return failed > 0 || (!opts.grep && k.notRun > 0) ? 1 : 0
  } finally {
    await agent?.stop()
    if (!opts.keep && !opts.noRebuild) {
      try {
        compose(['down', '-v'], { inherit: true })
      } catch (e) {
        console.error(e.message)
      }
      if (createdEnv) rmSync(join(ROOT, '.env'), { force: true })
    }
  }
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(formatError(e))
    process.exit(1)
  },
)
