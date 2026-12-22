import type { FullConfig, FullResult, Reporter, Suite, TestCase, TestResult } from '@playwright/test/reporter'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { CASES } from './lib/cases'
import { BASE_URL, HERE, RESULTS_DIR, ROOT, SLOW } from './lib/env'

// 依 STS §4.1 的通過準則彙整：一個案例對應的每個測試（每個瀏覽器環境各算一個）都通過才算通過，
// 任一個失敗就失敗；有測試被略過就不算通過，標為「未完整執行」。另外標出黑箱無法驗證的條件。

const PASS = '通過'
const PARTIAL = '通過（部分條件未驗證）'
const FAIL = '失敗'
const SKIPPED = '未完整執行'
const NOTRUN = '未執行'
type Verdict = typeof PASS | typeof PARTIAL | typeof FAIL | typeof SKIPPED | typeof NOTRUN

interface TestRow {
  title: string
  project: string
  file: string
  status: string
  durationMs: number
  error?: string
  skipReason?: string
}

interface CaseRow {
  id: string
  req: string
  title: string
  status: Verdict
  tests: TestRow[]
  limits: string[]
  notes: string[]
}

const BAD = new Set(['failed', 'timedOut', 'interrupted'])

function git(args: string[]): string {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

const pad = (n: number) => String(n).padStart(2, '0')
function stamp(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

const firstLine = (s: string | undefined): string | undefined =>
  s
    ?.replace(/\u001b\[[0-9;]*m/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '')
    .slice(0, 3)
    .join(' ／ ')

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')

export default class BlackboxReporter implements Reporter {
  private suite?: Suite
  private startedAt = new Date()
  private results = new Map<TestCase, TestResult>()

  printsToStdio(): boolean {
    return false
  }

  onBegin(_config: FullConfig, suite: Suite): void {
    this.suite = suite
    this.startedAt = new Date()
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    this.results.set(test, result)
  }

  onEnd(result: FullResult): void {
    const all = this.suite?.allTests() ?? []
    const byCase = new Map<string, CaseRow>()
    for (const c of CASES) {
      byCase.set(c.id, { id: c.id, req: c.req, title: c.title, status: NOTRUN, tests: [], limits: [...(c.limits ?? [])], notes: [] })
    }
    const untagged: TestRow[] = []

    for (const t of all) {
      const r = this.results.get(t)
      const annotations = [...t.annotations, ...(r?.annotations ?? [])]
      const row: TestRow = {
        title: t.title,
        project: t.parent.project()?.name ?? '',
        file: relative(HERE, t.location.file).replace(/\\/g, '/'),
        status: r?.status ?? 'notRun',
        durationMs: r?.duration ?? 0,
        error: firstLine(r?.error?.message),
        skipReason: annotations.find((a) => a.type === 'skip')?.description,
      }
      const ids = t.tags.map((tag) => tag.replace(/^@/, '')).filter((id) => byCase.has(id))
      if (ids.length === 0) untagged.push(row)
      for (const id of ids) {
        const c = byCase.get(id) as CaseRow
        c.tests.push(row)
        for (const a of annotations) {
          if (a.type !== 'blackbox-limit' && a.type !== 'note') continue
          const d = a.description ?? ''
          const [target, ...rest] = d.split(' ')
          const text = rest.join(' ')
          if (target !== id) continue
          const list = a.type === 'blackbox-limit' ? c.limits : c.notes
          // 同一測試在多個瀏覽器環境執行時，備註標出環境
          const entry = a.type === 'note' && row.project !== 'api' ? `${text}（${row.project}）` : text
          if (!list.includes(entry)) list.push(entry)
        }
      }
    }

    for (const c of byCase.values()) {
      const ran = c.tests.filter((t) => t.status !== 'skipped' && t.status !== 'notRun')
      const skipped = c.tests.filter((t) => t.status === 'skipped' || t.status === 'notRun')
      if (c.tests.some((t) => BAD.has(t.status))) c.status = FAIL
      else if (ran.length === 0) c.status = NOTRUN
      else if (skipped.length > 0) c.status = SKIPPED
      else if (c.limits.length > 0) c.status = PARTIAL
      else c.status = PASS
      for (const s of skipped) {
        const why = s.skipReason ?? (s.status === 'notRun' ? '沒有執行' : '略過')
        const text = `略過「${s.title}」（${s.project}）：${why}`
        if (!c.notes.includes(text)) c.notes.push(text)
      }
    }

    const cases = [...byCase.values()]
    const count = (v: Verdict) => cases.filter((c) => c.status === v).length
    const summary = { [PASS]: count(PASS), [PARTIAL]: count(PARTIAL), [FAIL]: count(FAIL), [SKIPPED]: count(SKIPPED), [NOTRUN]: count(NOTRUN) }
    const anyRan = [...this.results.values()].some((r) => r.status !== 'skipped')
    const overall = !anyRan
      ? '無法判定（沒有任何測試執行，請檢查系統是否啟動）'
      : summary[FAIL] > 0
        ? '不通過'
        : summary[NOTRUN] > 0
          ? '未完成（有案例沒有執行）'
          : summary[SKIPPED] > 0
            ? '未完成（有測試被略過，依 STS §4.1 不算通過）'
            : '通過'

    const finishedAt = new Date()
    const commit = git(['rev-parse', 'HEAD'])
    const dirty = git(['status', '--porcelain', '--', 'server', 'web', 'deploy', 'compose.yaml']) !== ''
    const dir = join(RESULTS_DIR, `${stamp(this.startedAt)}_${commit.slice(0, 7) || 'nogit'}`)
    mkdirSync(dir, { recursive: true })

    const json = {
      startedAt: this.startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      commit,
      systemDirty: dirty,
      baseUrl: BASE_URL,
      slow: SLOW,
      argv: process.argv.slice(2),
      playwrightStatus: result.status,
      overall,
      summary,
      cases,
      untagged,
    }
    writeFileSync(join(dir, 'results.json'), JSON.stringify(json, null, 2))
    writeFileSync(join(dir, 'report.md'), this.markdown(json, cases))

    const rel = relative(ROOT, join(dir, 'report.md')).replace(/\\/g, '/')
    console.log('')
    console.log(`黑箱測試結果：${overall}`)
    console.log(`  ${PASS} ${summary[PASS]}｜${PARTIAL} ${summary[PARTIAL]}｜${FAIL} ${summary[FAIL]}｜${SKIPPED} ${summary[SKIPPED]}｜${NOTRUN} ${summary[NOTRUN]}（共 ${cases.length} 個案例）`)
    console.log(`  報告：${rel}`)
  }

  private markdown(
    run: { startedAt: string; finishedAt: string; commit: string; systemDirty: boolean; baseUrl: string; slow: boolean; argv: string[]; overall: string; summary: Record<string, number> },
    cases: CaseRow[],
  ): string {
    const L: string[] = []
    L.push('# 黑箱系統測試結果')
    L.push('')
    L.push(`**整體結果：${run.overall}**`)
    L.push('')
    L.push('| 項目 | 內容 |')
    L.push('| --- | --- |')
    L.push(`| 受測 commit | \`${run.commit || '（不是 git 工作目錄）'}\`${run.systemDirty ? '（server、web、deploy 或 compose.yaml 有未提交的修改）' : ''} |`)
    L.push(`| 系統網址 | ${run.baseUrl} |`)
    L.push(`| 開始／結束 | ${run.startedAt}／${run.finishedAt} |`)
    L.push(`| 長時間測試（驗證碼逾期） | ${run.slow ? '有執行' : '略過（加 -Slow 或 BLACKBOX_SLOW=1 執行）'} |`)
    L.push(`| 指令參數 | \`${run.argv.join(' ') || '（無）'}\` |`)
    L.push('')
    L.push('| 結果 | 案例數 |')
    L.push('| --- | ---: |')
    for (const [k, v] of Object.entries(run.summary)) L.push(`| ${k} | ${v} |`)
    L.push('')
    L.push('判定方式：案例對應的每個測試在每個執行環境都通過才算通過；任一個失敗就失敗。有測試被略過（例如沒加 -Slow）時標為「未完整執行」，不算通過；全部通過但有黑箱無法驗證的條件，標為「通過（部分條件未驗證）」。原因都列在下方。')
    L.push('')
    L.push('## 各案例')
    L.push('')
    L.push('| 案例 | 需求 | 標題 | 結果 | 通過／測試數 |')
    L.push('| --- | --- | --- | --- | ---: |')
    for (const c of cases) {
      const passed = c.tests.filter((t) => t.status === 'passed').length
      L.push(`| ${c.id} | ${c.req} | ${cell(c.title)} | ${c.status} | ${passed}／${c.tests.length} |`)
    }

    const failed = cases.filter((c) => c.status === FAIL)
    if (failed.length > 0) {
      L.push('')
      L.push('## 失敗')
      for (const c of failed) {
        L.push('')
        L.push(`### ${c.id} ${c.title}`)
        L.push('')
        for (const t of c.tests.filter((x) => BAD.has(x.status))) {
          L.push(`- 「${t.title}」（${t.project}，${t.file}）：${t.status}`)
          if (t.error) L.push(`  - ${t.error}`)
        }
      }
    }

    const partial = cases.filter((c) => c.status === PARTIAL || (c.status !== NOTRUN && (c.limits.length > 0 || c.notes.length > 0)))
    if (partial.length > 0) {
      L.push('')
      L.push('## 未驗證的條件與備註')
      L.push('')
      L.push('| 案例 | 說明 |')
      L.push('| --- | --- |')
      for (const c of partial) {
        for (const l of c.limits) L.push(`| ${c.id} | 黑箱無法驗證：${cell(l)} |`)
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

    L.push('')
    L.push('## 測試明細')
    for (const c of cases) {
      if (c.tests.length === 0) continue
      L.push('')
      L.push(`### ${c.id}`)
      L.push('')
      L.push('| 測試 | 環境 | 結果 | 秒 |')
      L.push('| --- | --- | --- | ---: |')
      for (const t of c.tests) L.push(`| ${cell(t.title)} | ${t.project} | ${t.status} | ${(t.durationMs / 1000).toFixed(1)} |`)
    }
    L.push('')
    return L.join('\n')
  }
}
