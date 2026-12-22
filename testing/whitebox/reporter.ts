import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Reporter, SerializedError, TestModule, TestRunEndReason } from 'vitest/node'
import { CASES } from './support/cases'

// 依 STS §4.1 的通過準則彙整：一個案例對應的每個測試都通過才算通過，任一個失敗就失敗。
// 測試名稱（含 describe）裡出現的 TC 編號就是它對應的案例；一個測試可以對應多個案例。
// 測試執行中以 annotate('TC-xxx-yy 說明', 'limit' | 'note') 補充無法驗證的條件或量測值。

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..', '..')
const RESULTS_DIR = join(HERE, 'results')
const TC_ID = /TC-(?:\d{3}-\d{2}|N\d{2}-\d{2}|DR-\d{2})/g

const PASS = '通過'
const PARTIAL = '通過（部分條件未驗證）'
const FAIL = '失敗'
const NOTRUN = '未執行'
type Verdict = typeof PASS | typeof PARTIAL | typeof FAIL | typeof NOTRUN

interface TestRow {
  name: string
  layer: string
  file: string
  status: string
  durationMs: number
  error?: string
}

interface CaseRow {
  id: string
  req: string
  title: string
  stsLayers: string
  status: Verdict
  tests: TestRow[]
  limits: string[]
  notes: string[]
}

/** 測試檔位置決定層級（STS §1.2） */
function layerOf(file: string): string {
  if (file.startsWith('tests/server/unit/')) return 'U'
  if (file.startsWith('tests/server/integration/')) return 'I'
  if (file.startsWith('tests/web/')) return 'C'
  return '?'
}

function git(args: string[]): string {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

const pad = (n: number) => String(n).padStart(2, '0')
const stamp = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
const short = (s: string | undefined) =>
  s
    ?.replace(/\u001b\[[0-9;]*m/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(' ／ ')
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')

export default class WhiteboxReporter implements Reporter {
  private startedAt = new Date()

  onInit(): void {
    this.startedAt = new Date()
  }

  onTestRunEnd(modules: ReadonlyArray<TestModule>, errors: ReadonlyArray<SerializedError>, reason: TestRunEndReason): void {
    const byCase = new Map<string, CaseRow>()
    for (const c of CASES) {
      byCase.set(c.id, {
        id: c.id,
        req: c.req,
        title: c.title,
        stsLayers: c.layers,
        status: NOTRUN,
        tests: [],
        limits: [...(c.limits ?? [])],
        notes: [],
      })
    }
    const untagged: TestRow[] = []
    let total = 0

    for (const m of modules) {
      const file = relative(HERE, m.moduleId).replace(/\\/g, '/')
      for (const t of m.children.allTests()) {
        total++
        const r = t.result()
        const row: TestRow = {
          name: t.fullName,
          layer: layerOf(file),
          file,
          status: r.state,
          durationMs: t.diagnostic()?.duration ?? 0,
          error: short(r.errors?.[0]?.message),
        }
        const ids = [...new Set(t.fullName.match(TC_ID) ?? [])].filter((id) => byCase.has(id))
        if (ids.length === 0) untagged.push(row)
        for (const id of ids) {
          const c = byCase.get(id) as CaseRow
          c.tests.push(row)
          for (const a of t.annotations()) {
            if (a.type !== 'limit' && a.type !== 'note') continue
            const [target, ...rest] = a.message.split(' ')
            if (target !== id) continue
            const list = a.type === 'limit' ? c.limits : c.notes
            const text = rest.join(' ')
            if (!list.includes(text)) list.push(text)
          }
        }
      }
    }

    for (const c of byCase.values()) {
      const ran = c.tests.filter((t) => t.status === 'passed' || t.status === 'failed')
      const skipped = c.tests.filter((t) => t.status !== 'passed' && t.status !== 'failed')
      if (c.tests.some((t) => t.status === 'failed')) c.status = FAIL
      else if (ran.length === 0) c.status = NOTRUN
      else if (skipped.length > 0 || c.limits.length > 0) c.status = PARTIAL
      else c.status = PASS
      for (const s of skipped) c.notes.push(`略過「${s.name}」`)
    }

    const cases = [...byCase.values()]
    const count = (v: Verdict) => cases.filter((c) => c.status === v).length
    const summary = { [PASS]: count(PASS), [PARTIAL]: count(PARTIAL), [FAIL]: count(FAIL), [NOTRUN]: count(NOTRUN) }
    const overall =
      total === 0
        ? '無法判定（沒有任何測試執行）'
        : summary[FAIL] > 0 || errors.length > 0 || reason === 'failed'
          ? '不通過'
          : summary[NOTRUN] > 0 || reason === 'interrupted'
            ? '未完成（有案例沒有執行）'
            : '通過'

    const commit = git(['rev-parse', 'HEAD'])
    const dirty = git(['status', '--porcelain', '--', 'server', 'web', 'compose.yaml', 'deploy']) !== ''
    const dir = join(RESULTS_DIR, `${stamp(this.startedAt)}_${commit.slice(0, 7) || 'nogit'}`)
    mkdirSync(dir, { recursive: true })
    const run = {
      startedAt: this.startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      commit,
      systemDirty: dirty,
      argv: process.argv.slice(2),
      vitestReason: reason,
      unhandledErrors: errors.map((e) => short(e.message) ?? String(e)),
      overall,
      summary,
      totalTests: total,
    }
    writeFileSync(join(dir, 'results.json'), JSON.stringify({ ...run, cases, untagged }, null, 2))
    writeFileSync(join(dir, 'report.md'), markdown(run, cases, untagged))

    console.log('')
    console.log(`白箱測試結果：${overall}`)
    console.log(`  ${PASS} ${summary[PASS]}｜${PARTIAL} ${summary[PARTIAL]}｜${FAIL} ${summary[FAIL]}｜${NOTRUN} ${summary[NOTRUN]}（共 ${cases.length} 個案例、${total} 個測試）`)
    console.log(`  報告：${relative(ROOT, join(dir, 'report.md')).replace(/\\/g, '/')}`)
  }
}

function layersOf(c: CaseRow): string {
  const n: Record<string, number> = {}
  for (const t of c.tests) n[t.layer] = (n[t.layer] ?? 0) + 1
  return ['U', 'I', 'C', '?']
    .filter((l) => n[l])
    .map((l) => `${l} ${n[l]}`)
    .join('、')
}

function markdown(
  run: { startedAt: string; finishedAt: string; commit: string; systemDirty: boolean; argv: string[]; unhandledErrors: string[]; overall: string; summary: Record<string, number>; totalTests: number },
  cases: CaseRow[],
  untagged: TestRow[],
): string {
  const L: string[] = []
  L.push('# 白箱測試結果')
  L.push('')
  L.push(`**整體結果：${run.overall}**`)
  L.push('')
  L.push('| 項目 | 內容 |')
  L.push('| --- | --- |')
  L.push(`| 受測 commit | \`${run.commit || '（不是 git 工作目錄）'}\`${run.systemDirty ? '（server、web、deploy 或 compose.yaml 有未提交的修改）' : ''} |`)
  L.push(`| 開始／結束 | ${run.startedAt}／${run.finishedAt} |`)
  L.push(`| 測試數 | ${run.totalTests} |`)
  L.push(`| 指令參數 | \`${run.argv.join(' ') || '（無）'}\` |`)
  if (run.unhandledErrors.length > 0) L.push(`| 未處理的錯誤 | ${cell(run.unhandledErrors.join('；'))} |`)
  L.push('')
  L.push('| 結果 | 案例數 |')
  L.push('| --- | ---: |')
  for (const [k, v] of Object.entries(run.summary)) L.push(`| ${k} | ${v} |`)
  L.push('')
  L.push('判定方式：案例對應的每個測試都通過才算通過；任一個失敗就失敗。全部通過但有白箱無法驗證的條件（需要執行中的系統與真實瀏覽器）時，標為「通過（部分條件未驗證）」，原因列在下方，由黑箱測試補上。')
  L.push('')
  L.push('層級：U 單元（直接呼叫函式）、I 整合（完整後端 + 真實 PostgreSQL）、C 元件（jsdom 畫面，API 以假回應取代）。')
  L.push('')
  L.push('## 各案例')
  L.push('')
  L.push('| 案例 | 需求 | 標題 | STS 層級 | 白箱測試 | 結果 | 通過／測試數 |')
  L.push('| --- | --- | --- | --- | --- | --- | ---: |')
  for (const c of cases) {
    const passed = c.tests.filter((t) => t.status === 'passed').length
    L.push(`| ${c.id} | ${c.req} | ${cell(c.title)} | ${c.stsLayers} | ${layersOf(c) || '—'} | ${c.status} | ${passed}／${c.tests.length} |`)
  }

  const failed = cases.filter((c) => c.status === FAIL)
  if (failed.length > 0) {
    L.push('')
    L.push('## 失敗')
    for (const c of failed) {
      L.push('')
      L.push(`### ${c.id} ${c.title}`)
      L.push('')
      for (const t of c.tests.filter((x) => x.status === 'failed')) {
        L.push(`- 「${cell(t.name)}」（${t.file}）`)
        if (t.error) L.push(`  - ${t.error}`)
      }
    }
  }

  const withNotes = cases.filter((c) => c.status !== NOTRUN && (c.limits.length > 0 || c.notes.length > 0))
  if (withNotes.length > 0) {
    L.push('')
    L.push('## 未驗證的條件與備註')
    L.push('')
    L.push('| 案例 | 說明 |')
    L.push('| --- | --- |')
    for (const c of withNotes) {
      for (const l of c.limits) L.push(`| ${c.id} | 白箱無法驗證：${cell(l)} |`)
      for (const n of c.notes) L.push(`| ${c.id} | ${cell(n)} |`)
    }
  }

  const notRun = cases.filter((c) => c.status === NOTRUN)
  if (notRun.length > 0) {
    L.push('')
    L.push('## 未執行')
    L.push('')
    for (const c of notRun) L.push(`- ${c.id} ${c.title}${c.tests.length === 0 ? '（這次執行沒有選到對應的測試）' : ''}`)
  }

  if (untagged.length > 0) {
    L.push('')
    L.push('## 沒有對應案例的測試')
    L.push('')
    for (const t of untagged) L.push(`- ${cell(t.name)}（${t.file}）：${t.status}`)
  }

  L.push('')
  L.push('## 測試明細')
  for (const c of cases) {
    if (c.tests.length === 0) continue
    L.push('')
    L.push(`### ${c.id}`)
    L.push('')
    L.push('| 測試 | 層級 | 結果 | 秒 |')
    L.push('| --- | --- | --- | ---: |')
    for (const t of c.tests) L.push(`| ${cell(t.name)} | ${t.layer} | ${t.status} | ${(t.durationMs / 1000).toFixed(2)} |`)
  }
  L.push('')
  return L.join('\n')
}
