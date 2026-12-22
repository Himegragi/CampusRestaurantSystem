import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { EVIDENCE_DIR } from './helpers'

interface Entry {
  scenario: string
  engine: string
  status: 'pass' | 'fail'
  durationMs: number
  timings: Array<{ name: string; ms: number }>
  notes: string[]
  error?: string
  finishedAt: string
}

/** 把每個測試的結果寫成 mvp/acceptance/2026-12-07/results.json（同一情境＋引擎只留最新一筆） */
export default class ResultsReporter implements Reporter {
  private entries: Entry[] = []

  onTestEnd(test: TestCase, result: TestResult): void {
    const timings: Entry['timings'] = []
    const notes: string[] = []
    for (const a of test.annotations) {
      if (a.type === 'timing' && a.description) timings.push(JSON.parse(a.description) as { name: string; ms: number })
      else if (a.type === 'note' && a.description) notes.push(a.description)
    }
    this.entries.push({
      scenario: test.title,
      engine: test.parent.project()?.name ?? 'unknown',
      status: result.status === 'passed' ? 'pass' : 'fail',
      durationMs: result.duration,
      timings,
      notes,
      error: result.status === 'passed' ? undefined : (result.error?.message ?? result.status).split('\n').slice(0, 8).join('\n'),
      finishedAt: new Date().toISOString(),
    })
  }

  onEnd(_result: FullResult): void {
    if (this.entries.length === 0) return
    mkdirSync(EVIDENCE_DIR, { recursive: true })
    const file = join(EVIDENCE_DIR, 'results.json')
    let old: Entry[] = []
    if (existsSync(file)) {
      try {
        old = (JSON.parse(readFileSync(file, 'utf8')) as { results: Entry[] }).results
      } catch {
        old = []
      }
    }
    const keyOf = (e: Entry) => `${e.scenario}|${e.engine}`
    const fresh = new Set(this.entries.map(keyOf))
    const results = [...old.filter((e) => !fresh.has(keyOf(e))), ...this.entries].sort((a, b) =>
      keyOf(a).localeCompare(keyOf(b)),
    )
    const out = {
      generatedAt: new Date().toISOString(),
      baseURL: 'https://localhost',
      summary: { total: results.length, passed: results.filter((r) => r.status === 'pass').length },
      results,
    }
    writeFileSync(file, JSON.stringify(out, null, 2) + '\n')
  }
}
