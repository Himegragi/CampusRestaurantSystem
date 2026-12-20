// 換算三套測試的覆蓋率，並算出「有框架（白箱 ∪ 黑箱）」與「無框架」的差異。
import path from 'node:path'
import { SuiteCoverage, buildProbes } from './evaluate.mjs'
import { loadBrowser, loadProcess, loadServer, loadWhitebox } from './load.mjs'
import { analyzeFile, listProductFiles } from './sources.mjs'

export const SUITES = [
  { id: 'wb', name: '白箱', tool: 'Vitest' },
  { id: 'bb', name: '黑箱', tool: 'Playwright' },
  { id: 'nf', name: '無框架', tool: '無' },
]
/** 衍生的組合：fw = 有框架合計，all = 三套合計 */
export const COLUMNS = [
  { id: 'wb', name: '白箱', tool: 'Vitest' },
  { id: 'bb', name: '黑箱', tool: 'Playwright' },
  { id: 'fw', name: '有框架合計', tool: '白箱 ∪ 黑箱', strong: true },
  { id: 'nf', name: '無框架', tool: '無', strong: true },
  { id: 'all', name: '三套合計', tool: '' },
]

export const METRICS = [
  { id: 'stmt', name: '敘述' },
  { id: 'branch', name: '分支' },
  { id: 'fn', name: '函式' },
  { id: 'line', name: '行' },
]

export const AREAS = [
  { id: 'server', name: '後端', dir: 'server/src' },
  { id: 'web', name: '前端', dir: 'web/src' },
]

function or(a, b) {
  if (!a) return b ?? null
  if (!b) return a
  return {
    stmt: a.stmt.map((x, i) => x | b.stmt[i]),
    fn: a.fn.map((x, i) => x | b.fn[i]),
    arms: a.arms.map((arms, i) => arms.map((x, j) => x | b.arms[i][j])),
    lines: a.lines.map((x, i) => x | b.lines[i]),
  }
}

/** 某個結果在某個指標的 0／1 陣列 */
export function bits(r, metric) {
  if (!r) return null
  if (metric === 'stmt') return r.stmt
  if (metric === 'fn') return r.fn
  if (metric === 'line') return r.lines
  return r.arms.flat()
}

export function analyze(rawDir, measured) {
  const files = new Map()
  for (const f of listProductFiles()) {
    const a = analyzeFile(f)
    a.probe = buildProbes(a)
    files.set(a.rel, a)
  }
  const suites = {}
  if (measured.has('wb')) {
    const s = new SuiteCoverage(files)
    loadWhitebox(path.join(rawDir, 'whitebox'), s)
    suites.wb = s
  }
  if (measured.has('bb')) {
    const s = new SuiteCoverage(files)
    loadServer(path.join(rawDir, 'blackbox', 'server'), s)
    loadBrowser(path.join(rawDir, 'blackbox', 'browser'), path.join(rawDir, 'blackbox', 'server', 'public'), s)
    suites.bb = s
  }
  if (measured.has('nf')) {
    const s = new SuiteCoverage(files)
    loadServer(path.join(rawDir, 'noframework', 'server'), s)
    loadProcess(path.join(rawDir, 'noframework', 'process'), s)
    suites.nf = s
  }

  const perFile = []
  for (const f of files.values()) {
    const r = {}
    for (const id of Object.keys(suites)) r[id] = suites[id].result(f.rel)
    r.fw = or(r.wb, r.bb)
    r.all = or(r.fw, r.nf)
    perFile.push({ file: f, r })
  }
  return { files, suites, perFile, measured }
}

/** 檔案在某個指標的項目數（和套件無關，三套的分母相同） */
export function itemCount(file, metric) {
  if (metric === 'stmt') return file.statements.length
  if (metric === 'fn') return file.functions.length
  if (metric === 'line') return file.lines.length
  return file.branches.reduce((n, b) => n + b.arms.length, 0)
}

/** 執行到／總數；這個組合沒有量測時 hit 為 null */
export function tally(perFile, col, metric, filter = () => true) {
  let hit = 0
  let total = 0
  let measured = false
  for (const pf of perFile) {
    if (!filter(pf.file)) continue
    total += itemCount(pf.file, metric)
    const b = bits(pf.r[col], metric)
    if (b) {
      measured = true
      for (const x of b) hit += x
    }
  }
  return { hit: measured ? hit : null, total }
}

/** 兩個組合逐項比較 */
export function venn(perFile, a, b, metric, filter = () => true) {
  const out = { both: 0, onlyA: 0, onlyB: 0, none: 0 }
  for (const pf of perFile) {
    if (!filter(pf.file)) continue
    const x = bits(pf.r[a], metric)
    const y = bits(pf.r[b], metric)
    if (!x || !y) continue
    for (let i = 0; i < x.length; i++) {
      if (x[i] && y[i]) out.both++
      else if (x[i]) out.onlyA++
      else if (y[i]) out.onlyB++
      else out.none++
    }
  }
  return out
}
