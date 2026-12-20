// 量測白箱、黑箱、無框架三套測試的程式碼覆蓋率，並比較「有測試框架」與「沒有測試框架」的差異。
// 用法：在 testing/coverage/ 執行 node run.mjs [選項]（node run.mjs --help 看選項）
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { analyze, AREAS, METRICS, tally } from './lib/analyze.mjs'
import { Compose, prepareComposeFiles } from './lib/docker.mjs'
import { HERE, RESULTS_DIR, ROOT, TESTING, WORK, gitCommit, gitDirty, stamp, withDockerPath } from './lib/env.mjs'
import { writeReports } from './lib/report.mjs'

const HELP = `用法：node run.mjs [選項]
  （不加選項）      依序執行白箱、黑箱、無框架三套測試並收集覆蓋率，產生比較報告（約 4～10 分鐘）
  --only 套件       只量測這幾套，以逗號分隔：whitebox,blackbox,noframework（其他套在報告標為「未量測」）
  --analyze 資料夾  不執行測試，用某次結果資料夾裡的原始資料重新產生報告
  --keep            結束後不關閉系統、不刪除自動建立的 .env
報告寫在 testing/coverage/results/<時間>_<commit>/report.md 與 report.html`

const SUITE_IDS = { whitebox: 'wb', blackbox: 'bb', noframework: 'nf' }

function parseArgs(argv) {
  const o = { only: new Set(Object.values(SUITE_IDS)), analyze: null, keep: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--keep') o.keep = true
    else if (a === '--help' || a === '-h') o.help = true
    else if (a === '--analyze') o.analyze = path.resolve(argv[++i] ?? '')
    else if (a === '--only') {
      const names = (argv[++i] ?? '').split(',').filter(Boolean)
      const bad = names.filter((n) => !SUITE_IDS[n])
      if (names.length === 0 || bad.length > 0) throw new Error(`--only 只接受 whitebox、blackbox、noframework：${bad.join('、')}\n${HELP}`)
      o.only = new Set(names.map((n) => SUITE_IDS[n]))
    } else throw new Error(`不認得的選項：${a}\n${HELP}`)
  }
  return o
}

const step = (text) => console.log(`\n=== ${text} ===\n`)

function runNode(args, { cwd, env = {} }) {
  const r = spawnSync(process.execPath, args, { cwd, env: withDockerPath({ ...process.env, ...env }), stdio: 'inherit' })
  if (r.error) throw r.error
  return r.status ?? 1
}

/** 套件自己的測試報告：執行期間在 results/ 新增的資料夾 */
function newestResult(suiteDir, since) {
  const dir = path.join(suiteDir, 'results')
  if (!existsSync(dir)) return null
  const found = readdirSync(dir)
    .map((name) => ({ name, t: statSync(path.join(dir, name)).mtimeMs }))
    .filter((x) => x.t >= since)
    .sort((a, b) => b.t - a.t)[0]
  return found ? path.relative(ROOT, path.join(dir, found.name, 'report.md')).split(path.sep).join('/') : null
}

function requireInstalled(dir, hint) {
  if (!existsSync(path.join(dir, 'node_modules'))) throw new Error(`${path.relative(ROOT, dir)} 還沒安裝套件，請先在該資料夾執行 npm ci（${hint}）`)
}

/** 沒有 .env 時從 .env.example 建立，並產生隨機的 LOGIN_CODE_SECRET；回傳是否新建 */
function ensureEnv() {
  const file = path.join(ROOT, '.env')
  if (existsSync(file)) return false
  const text = readFileSync(path.join(ROOT, '.env.example'), 'utf8').replace(/^LOGIN_CODE_SECRET=.*$/m, `LOGIN_CODE_SECRET=${randomBytes(32).toString('hex')}`)
  writeFileSync(file, text)
  return true
}

function runWhitebox(raw) {
  const dir = path.join(TESTING, 'whitebox')
  requireInstalled(dir, '白箱')
  // provider 放在 node_modules 底下，Vitest 才會直接用 Node 載入，不經過前端的轉譯（見 lib/vitest-provider.mjs）
  const provider = path.join(WORK, 'node_modules', 'raw-v8-provider', 'index.mjs')
  mkdirSync(path.dirname(provider), { recursive: true })
  copyFileSync(path.join(HERE, 'lib', 'vitest-provider.mjs'), provider)
  const out = path.join(raw, 'whitebox')
  const posix = (p) => p.split(path.sep).join('/')
  return runNode(
    [
      path.join(dir, 'node_modules', 'vitest', 'vitest.mjs'),
      'run',
      '--coverage.enabled=true',
      '--coverage.provider=custom',
      `--coverage.customProviderModule=${posix(provider)}`,
      `--coverage.reportsDirectory=${posix(out)}`,
    ],
    { cwd: dir },
  )
}

async function runDockerSuite(id, raw, compose, composeEnv) {
  compose.down()
  compose.up()
  let exitCode
  if (id === 'bb') {
    const dir = path.join(TESTING, 'blackbox')
    requireInstalled(dir, '黑箱')
    const cli = path.join(dir, 'node_modules', '@playwright', 'test', 'cli.js')
    if (runNode([cli, 'install', 'chromium', 'webkit'], { cwd: dir }) !== 0) throw new Error('Playwright 瀏覽器安裝失敗')
    exitCode = runNode([cli, 'test'], { cwd: dir, env: { ...composeEnv, BLACKBOX_JS_COVERAGE: path.join(raw, 'blackbox', 'browser') } })
  } else {
    const dir = path.join(TESTING, 'noframework')
    const out = path.join(raw, 'noframework', 'process')
    mkdirSync(out, { recursive: true })
    exitCode = runNode(['run.mjs', '--no-rebuild'], { cwd: dir, env: { ...composeEnv, NODE_V8_COVERAGE: out } })
  }
  console.log('\n取出伺服器的覆蓋率…')
  await compose.flushServer()
  compose.copyOut(path.join(raw, id === 'bb' ? 'blackbox' : 'noframework', 'server'))
  return exitCode
}

function printSummary(model) {
  const pctText = (t) => (t.hit == null ? '未量測' : t.total ? `${((t.hit / t.total) * 100).toFixed(1)}%` : '—')
  for (const a of [...AREAS, { id: null, name: '全部' }]) {
    const filter = a.id ? (f) => f.area === a.id : () => true
    const row = (col) => METRICS.map((m) => `${m.name} ${pctText(tally(model.perFile, col, m.id, filter)).padStart(6)}`).join('  ')
    console.log(`${a.name}｜有框架合計：${row('fw')}`)
    console.log(`${' '.repeat(a.name.length * 2)}｜無框架    ：${row('nf')}`)
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    console.log(HELP)
    return 0
  }
  requireInstalled(HERE, '覆蓋率工具')

  if (opts.analyze) {
    const meta = JSON.parse(readFileSync(path.join(opts.analyze, 'meta.json'), 'utf8'))
    const measured = new Set(Object.keys(meta.runs).filter((id) => meta.runs[id].collected))
    const model = analyze(path.join(opts.analyze, 'raw'), measured)
    writeReports(opts.analyze, model, meta)
    printSummary(model)
    console.log(`報告：${path.join(opts.analyze, 'report.md')}`)
    return 0
  }

  const startedAt = new Date()
  const commit = gitCommit()
  const outDir = path.join(RESULTS_DIR, `${stamp(startedAt)}_${commit}`)
  const raw = path.join(outDir, 'raw')
  mkdirSync(raw, { recursive: true })
  const runs = {}
  const failures = []

  const timed = async (id, label, fn) => {
    step(label)
    const t0 = Date.now()
    try {
      const exitCode = await fn()
      runs[id] = { exitCode, collected: true, durationMs: Date.now() - t0 }
    } catch (e) {
      runs[id] = { exitCode: null, collected: false, error: e.message, durationMs: Date.now() - t0 }
      failures.push(`${label}：${e.message}`)
      console.error(e.message)
    }
    const suiteDir = path.join(TESTING, { wb: 'whitebox', bb: 'blackbox', nf: 'noframework' }[id])
    runs[id].report = newestResult(suiteDir, t0)
  }

  if (opts.only.has('wb')) await timed('wb', '白箱（Vitest）', () => runWhitebox(raw))

  const docker = ['bb', 'nf'].filter((id) => opts.only.has(id))
  if (docker.length > 0) {
    const createdEnv = ensureEnv()
    const composeEnv = prepareComposeFiles()
    const compose = new Compose(composeEnv)
    try {
      for (const id of docker) {
        await timed(id, id === 'bb' ? '黑箱（Playwright）' : '無框架', () => runDockerSuite(id, raw, compose, composeEnv))
      }
    } finally {
      if (!opts.keep) {
        try {
          compose.down()
        } catch (e) {
          console.error(e.message)
        }
        if (createdEnv) rmSync(path.join(ROOT, '.env'), { force: true })
      }
    }
  }

  step('換算覆蓋率')
  const meta = {
    startedAt: startedAt.toISOString(),
    commit,
    dirty: gitDirty(),
    node: process.version,
    durationMs: Date.now() - startedAt.getTime(),
    runs,
  }
  writeFileSync(path.join(outDir, 'meta.json'), JSON.stringify(meta, null, 2))
  const measured = new Set(Object.keys(runs).filter((id) => runs[id].collected))
  const model = analyze(raw, measured)
  writeReports(outDir, model, meta)

  console.log('')
  printSummary(model)
  for (const [id, r] of Object.entries(runs)) {
    const name = { wb: '白箱', bb: '黑箱', nf: '無框架' }[id]
    if (r.exitCode !== 0) console.log(`注意：${name}${r.collected ? `的測試沒有全部通過（exit code ${r.exitCode}）` : `沒有量測到：${r.error}`}`)
  }
  console.log(`\n報告：${path.join(outDir, 'report.md')}`)
  console.log(`逐行檢視：${path.join(outDir, 'report.html')}`)
  return failures.length > 0 || Object.values(runs).some((r) => r.exitCode !== 0) ? 1 : 0
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(e.stack ?? e.message)
    process.exit(1)
  },
)
