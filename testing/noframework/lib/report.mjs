// 把測試結果彙整成每個 STS 案例的判定，寫成 report.md 與 results.json
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { inspect } from 'node:util'

export const PASS = '通過'
export const PARTIAL = '通過（部分條件未驗證）'
export const FAIL = '失敗'
export const NOT_RUN = '未執行'
export const OUT = '不在範圍'

export function formatError(e) {
  const text = e instanceof Error ? (e.stack ?? e.message) : inspect(e)
  const lines = text.split(/\r?\n/)
  return (lines.length > 30 ? [...lines.slice(0, 30), '…'] : lines).join('\n')
}

/** 每個案例的判定 */
export function judge(cases, results, { limits, outOfScope }) {
  return cases.map((c) => {
    const mine = results.filter((r) => r.test.tcs.includes(c.id))
    const dyn = (key) => mine.flatMap((r) => r[key].filter((x) => x.tc === c.id).map((x) => x.text))
    const caseLimits = [...(limits[c.id] ?? []), ...new Set(dyn('limits'))]
    let status
    if (mine.length === 0) status = outOfScope[c.id] ? OUT : NOT_RUN
    else if (mine.some((r) => !r.ok)) status = FAIL
    else status = caseLimits.length > 0 ? PARTIAL : PASS
    return {
      ...c,
      status,
      tests: mine.map((r) => r.test.title),
      failed: mine.filter((r) => !r.ok).map((r) => r.test.title),
      limits: mine.length === 0 ? [] : caseLimits,
      outOfScope: mine.length === 0 ? (outOfScope[c.id] ?? null) : null,
      notes: [...new Set(dyn('notes'))],
    }
  })
}

export function countBy(judged) {
  const n = (s) => judged.filter((c) => c.status === s).length
  return { pass: n(PASS), partial: n(PARTIAL), fail: n(FAIL), notRun: n(NOT_RUN), out: n(OUT) }
}

export const summaryLine = (k) =>
  `通過 ${k.pass}｜部分 ${k.partial}｜失敗 ${k.fail}｜未執行 ${k.notRun}｜不在範圍 ${k.out}`

const esc = (s) => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')

export function writeReport(dir, { meta, judged, results }) {
  mkdirSync(dir, { recursive: true })
  const k = countBy(judged)
  const passed = results.filter((r) => r.ok).length
  const md = []
  md.push('# 無框架系統測試報告', '')
  md.push('| 項目 | 內容 |', '| --- | --- |')
  md.push(`| 時間 | ${meta.startedAt} |`)
  md.push(`| Commit | ${meta.commit} |`)
  md.push(`| 系統 | ${meta.baseUrl} |`)
  md.push(`| Node.js | ${meta.node} |`)
  md.push(`| 測試 | 通過 ${passed}／失敗 ${results.length - passed}／共 ${results.length}，耗時 ${(meta.durationMs / 1000).toFixed(1)} 秒 |`)
  if (meta.grep) md.push(`| 篩選 | 只跑含「${esc(meta.grep)}」的測試 |`)
  md.push('', `## 案例判定（${summaryLine(k)}）`, '')
  md.push('| 案例 | 需求 | 名稱 | 結果 | 測試數 |', '| --- | --- | --- | --- | --- |')
  for (const c of judged) md.push(`| ${c.id} | ${c.req} | ${esc(c.title)} | ${c.status} | ${c.tests.length} |`)

  const failedTests = results.filter((r) => !r.ok)
  if (failedTests.length > 0) {
    md.push('', '## 失敗的測試', '')
    for (const r of failedTests) {
      md.push(`### ${r.test.title}`, '', `${r.test.tcs.join('、')}（${r.test.file}）`, '', '```', formatError(r.error), '```', '')
    }
  }
  const limited = judged.filter((c) => c.limits.length > 0)
  if (limited.length > 0) {
    md.push('', '## 未驗證的條件', '')
    for (const c of limited) for (const l of c.limits) md.push(`- **${c.id}**：${l}`)
  }
  const out = judged.filter((c) => c.outOfScope)
  if (out.length > 0) {
    md.push('', '## 不在範圍', '')
    for (const c of out) md.push(`- **${c.id}**：${c.outOfScope}`)
  }
  const noted = judged.filter((c) => c.notes.length > 0)
  if (noted.length > 0) {
    md.push('', '## 觀察與量測', '')
    for (const c of noted) for (const n of c.notes) md.push(`- **${c.id}**：${n}`)
  }
  md.push('', '## 全部測試', '', '| 結果 | 秒 | 案例 | 檔案 | 名稱 |', '| --- | --- | --- | --- | --- |')
  for (const r of [...results].sort((a, b) => a.test.file.localeCompare(b.test.file))) {
    md.push(`| ${r.ok ? '通過' : '失敗'} | ${(r.ms / 1000).toFixed(1)} | ${r.test.tcs.join(' ')} | ${r.test.file} | ${esc(r.test.title)} |`)
  }
  writeFileSync(join(dir, 'report.md'), `${md.join('\n')}\n`)

  const json = {
    meta,
    summary: { ...k, tests: results.length, testsPassed: passed },
    cases: judged.map(({ id, req, title, layers, priority, status, tests, failed, limits, outOfScope, notes }) => ({
      id, req, title, layers, priority, status, tests, failed, limits, outOfScope, notes,
    })),
    tests: results.map((r) => ({
      title: r.test.title,
      file: r.test.file,
      tcs: r.test.tcs,
      ok: r.ok,
      ms: r.ms,
      error: r.ok ? null : formatError(r.error),
    })),
  }
  writeFileSync(join(dir, 'results.json'), `${JSON.stringify(json, null, 2)}\n`)
}
