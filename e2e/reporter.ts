import type { FullConfig, FullResult, Reporter, Suite, TestCase, TestError, TestResult } from '@playwright/test/reporter'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, matchesGlob } from 'node:path'
import { BASE_URL, EVIDENCE_DIR, ROOT } from './environment'

// 需求 §7：桌面執行 S1，兩個手機環境各執行 S2～S5。
const expectedByProject = new Map([
  ['desktop-chromium', 1],
  ['mobile-chromium', 4],
  ['mobile-webkit', 4],
])

function revision(): { commit: string | null; dirty: boolean | null } {
  for (const [command, prefix] of [['git', []], ['wsl.exe', ['-e', 'git']]] as const) {
    try {
      const git = (...args: string[]) => execFileSync(command, [...prefix, ...args], {
        cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      }).trim()
      return { commit: git('rev-parse', 'HEAD'), dirty: git('status', '--porcelain', '--untracked-files=normal') !== '' }
    } catch {
      // Windows 未安裝 Git 時改用 WSL。
    }
  }
  return { commit: null, dirty: null }
}

interface Entry {
  scenario: string
  engine: string
  status: 'pass' | 'fail'
  durationMs: number
  timings: Array<{ name: string; ms: number }>
  notes: string[]
  error?: string
  finishedAt: string
  outcome: TestResult['status']
}

/** 每次執行各自保存測試結果與執行範圍。 */
export default class AcceptanceReporter implements Reporter {
  private readonly source = revision()
  private readonly started = new Set<string>()
  private readonly entries = new Map<string, Entry>()
  private readonly errors: string[] = []
  private projects: string[] = []
  private discovered = 0
  private hasRepeats = false

  onBegin(config: FullConfig, suite: Suite): void {
    // 全域設定失敗時尚未探索測試，先從 Playwright 的參數保留所選環境。
    const patterns = process.argv.slice(2).flatMap((arg, i, args) =>
      arg === '--project' ? [args[i + 1]] : arg.startsWith('--project=') ? [arg.slice(10)] : [],
    )
    this.projects = config.projects.map((p) => p.name).filter((name) =>
      patterns.length === 0 || patterns.some((pattern) => matchesGlob(name.toLowerCase(), pattern.toLowerCase())),
    )
    const tests = suite.allTests()
    this.discovered = tests.length
    this.hasRepeats = tests.some((test) => test.repeatEachIndex > 0)
  }

  onError(error: TestError): void {
    this.errors.push(error.message ?? error.value ?? '執行錯誤')
  }

  onTestBegin(test: TestCase): void {
    this.started.add(test.id)
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    if (!this.started.has(test.id)) return
    const timings: Entry['timings'] = []
    const notes: string[] = []
    for (const a of test.annotations) {
      if (a.type === 'timing' && a.description) timings.push(JSON.parse(a.description) as { name: string; ms: number })
      else if (a.type === 'note' && a.description) notes.push(a.description)
    }
    this.entries.set(test.id, {
      scenario: test.title,
      engine: test.parent.project()?.name ?? 'unknown',
      status: result.status === 'passed' ? 'pass' : 'fail',
      durationMs: result.duration,
      outcome: result.status,
      timings,
      notes,
      error: result.status === 'passed' ? undefined : (result.error?.message ?? result.status).split('\n').slice(0, 8).join('\n'),
      finishedAt: new Date().toISOString(),
    })
  }

  onEnd(result: FullResult): void {
    if (process.argv.includes('--list')) return
    const results = [...this.entries.values()]
    const executed = results.filter((entry) => entry.outcome !== 'skipped' && entry.outcome !== 'interrupted')
    const expected = [...expectedByProject.values()].reduce((total, count) => total + count, 0)
    const complete = this.errors.length === 0 && !this.hasRepeats && this.discovered === expected &&
      executed.length === expected && [...expectedByProject].every(([name, count]) =>
        this.projects.includes(name) && executed.filter((entry) => entry.engine === name).length === count,
      )
    const status = result.status === 'passed'
      ? executed.length === 0 ? 'no-tests' : results.some((entry) => entry.status === 'fail') ? 'failed' : 'passed'
      : result.status
    const out = {
      generatedAt: new Date().toISOString(),
      baseURL: BASE_URL,
      ...this.source,
      selectedProjects: this.projects,
      expected,
      discovered: this.discovered,
      executed: executed.length,
      complete,
      status,
      errors: this.errors,
      summary: { total: results.length, passed: results.filter((entry) => entry.status === 'pass').length },
      results,
    }
    mkdirSync(EVIDENCE_DIR, { recursive: true })
    const file = join(EVIDENCE_DIR, 'results.json')
    writeFileSync(file, JSON.stringify(out, null, 2) + '\n')
    console.log(`驗收結果：${file}`)
  }
}
