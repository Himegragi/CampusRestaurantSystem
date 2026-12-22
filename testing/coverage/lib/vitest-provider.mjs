// 白箱測試用的 Vitest 自訂 coverage provider。
//
// 不換算、不產生報告：只把 V8 的原始覆蓋率，連同 V8 實際執行的程式碼（含 Vitest 的包裝與 inline source map）
// 存成 JSON，交給 analyze.mjs 用和黑箱、無框架相同的方法計算。由 run.mjs 以命令列參數啟用，
// 不需要修改白箱的設定檔：
//   vitest run --coverage.enabled --coverage.provider=custom
//              --coverage.customProviderModule=<本檔的副本> --coverage.reportsDirectory=<輸出資料夾>
//
// 測試檔在子程序（worker）執行，globalSetup 在主程序執行，兩邊都要收集。
//
// run.mjs 會把本檔複製到 .work/node_modules/ 底下再交給 Vitest：不在 node_modules 的檔案，前端（jsdom）的
// project 會用瀏覽器的方式轉譯，而且不允許讀取白箱資料夾以外的檔案；在 node_modules 底下則直接用 Node 載入。
// Node 內建模組用 process.getBuiltinModule 取得，不論用哪種方式載入都能用。
const { mkdirSync, rmSync, writeFileSync } = process.getBuiltinModule('node:fs')
const { Session } = process.getBuiltinModule('node:inspector/promises')
const { join } = process.getBuiltinModule('node:path')

/** 只留受測程式（server/src、web/src），不含套件與測試本身 */
const WANTED = /[\\/](server|web)[\\/]src[\\/]/
const SKIP = /node_modules|\.test\.[cm]?[jt]sx?$/

// Vitest 在子程序裡每次呼叫都可能載入新的模組實例，所以連線放在 globalThis
const KEY = Symbol.for('campus.coverage.raw-v8.session')

async function start() {
  if (globalThis[KEY]) return
  const session = new Session()
  session.connect()
  globalThis[KEY] = session
  await session.post('Profiler.enable')
  await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true })
}

/** 取出目前的覆蓋率（V8 取出後計數歸零，所以多次取出的結果相加即可） */
async function take() {
  const session = globalThis[KEY]
  if (!session) return []
  const { result } = await session.post('Profiler.takePreciseCoverage')
  const wanted = result.filter((r) => WANTED.test(r.url) && !SKIP.test(r.url))
  if (wanted.length === 0) return []
  await session.post('Debugger.enable')
  try {
    const out = []
    for (const r of wanted) {
      const { scriptSource } = await session.post('Debugger.getScriptSource', { scriptId: r.scriptId })
      out.push({ url: r.url, source: scriptSource, functions: r.functions })
    }
    return out
  } finally {
    await session.post('Debugger.disable')
  }
}

class RawV8Provider {
  name = 'raw-v8'
  seq = 0

  async initialize(ctx) {
    this.options = ctx.config.coverage
    this.dir = this.options.reportsDirectory
    // 主程序：globalSetup（例如 migration）也算白箱測試執行到的程式
    await start()
  }

  resolveOptions() {
    return this.options
  }

  clean() {
    rmSync(this.dir, { recursive: true, force: true })
    mkdirSync(this.dir, { recursive: true })
  }

  onAfterSuiteRun({ coverage, projectName, testFiles }) {
    if (!Array.isArray(coverage) || coverage.length === 0) return
    mkdirSync(this.dir, { recursive: true })
    const file = join(this.dir, `worker-${String(this.seq++).padStart(4, '0')}.json`)
    writeFileSync(file, JSON.stringify({ projectName, testFiles, scripts: coverage }))
  }

  async generateCoverage() {
    const scripts = await take()
    mkdirSync(this.dir, { recursive: true })
    writeFileSync(join(this.dir, 'main.json'), JSON.stringify({ projectName: 'main', testFiles: [], scripts }))
    return {}
  }

  reportCoverage() {}
}

export default {
  startCoverage: () => start(),
  takeCoverage: () => take(),
  stopCoverage: () => {},
  getProvider: () => new RawV8Provider(),
}
