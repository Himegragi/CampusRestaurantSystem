// 把各套件收集到的 V8 原始覆蓋率，換算成 sources.mjs 列出的每個項目「執行了幾次」。
//
// V8 的覆蓋率是「實際執行的程式碼」上一段段的範圍與執行次數（範圍彼此巢狀，最內層的次數就是該位置的次數）。
// 實際執行的程式碼有三種：
//   identity：Node 直接執行 .ts（去掉型別時只換成空白，位置和原始碼相同）——無框架測試程序
//   mapped  ：編譯或打包過的程式，用 source map 對回原始碼——Docker 裡的後端（tsc）、瀏覽器的前端（Vite）、白箱（Vitest）
// 對每個項目，取它的探測範圍內第一個對得到的位置，查那個位置的執行次數。
import { createHash } from 'node:crypto'
import { TraceMap, decodedMappings } from '@jridgewell/trace-mapping'

const sha1 = (s) => createHash('sha1').update(s).digest('hex')

function lineStartsOf(code) {
  const out = [0]
  for (let i = 0; i < code.length; i++) if (code.charCodeAt(i) === 10) out.push(i + 1)
  return out
}

/**
 * source map 有時把位置標在程式碼前面的空白或註解上（例如 esbuild 把 `if (x) return y` 的 return 標在前一個空格），
 * 而 V8 的範圍從程式碼本身開始；往後跳過空白與註解，對到真正的程式碼。
 */
function skipTrivia(code, off) {
  for (;;) {
    const c = code.charCodeAt(off)
    if (c === 32 || c === 9 || c === 10 || c === 13) off++
    else if (c === 47 && code.charCodeAt(off + 1) === 42) {
      const end = code.indexOf('*/', off + 2)
      if (end < 0) return off
      off = end + 2
    } else if (c === 47 && code.charCodeAt(off + 1) === 47) {
      const end = code.indexOf('\n', off + 2)
      if (end < 0) return off
      off = end + 1
    } else return off
  }
}

/** V8 的巢狀範圍 → 不重疊的區段，查詢某個位置的次數用二分搜尋 */
export function buildSegments(functions) {
  const ranges = []
  for (const fn of functions) for (const r of fn.ranges) ranges.push(r)
  ranges.sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset)
  const starts = []
  const counts = []
  const push = (pos, count) => {
    if (starts.length > 0 && starts[starts.length - 1] === pos) counts[counts.length - 1] = count
    else {
      starts.push(pos)
      counts.push(count)
    }
  }
  const stack = []
  const popUntil = (pos) => {
    while (stack.length > 0 && stack[stack.length - 1].endOffset <= pos) {
      const top = stack.pop()
      push(top.endOffset, stack.length > 0 ? stack[stack.length - 1].count : -1)
    }
  }
  for (const r of ranges) {
    popUntil(r.startOffset)
    push(r.startOffset, r.count)
    stack.push(r)
  }
  popUntil(Infinity)
  return {
    countAt(off) {
      let lo = 0
      let hi = starts.length - 1
      let found = -1
      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        if (starts[mid] <= off) {
          found = mid
          lo = mid + 1
        } else hi = mid - 1
      }
      return found < 0 ? 0 : Math.max(0, counts[found])
    },
  }
}

/** 每個檔案的探測點：敘述、函式、分支各條路徑共用同一個列表 */
export function buildProbes(file) {
  const probes = []
  const add = (...spans) => probes.push(spans) - 1
  const stmt = file.statements.map((s) => add(s))
  const fn = file.functions.map((f) => add(f.span, f.alt))
  const arms = file.branches.map((b) =>
    b.arms.map((a) => (a.implicitElse ? { implicitElse: true, ifProbe: add(a.ifSpan), thenProbe: add(a.thenSpan) } : { probe: add(a.span) })),
  )
  return { probes, stmt, fn, arms }
}

class IdentityScript {
  constructor(rel) {
    this.key = `identity:${rel}`
    this.rel = rel
    this.shift = 0
  }
  rels() {
    return [this.rel]
  }
  offsets(_rel, spans) {
    return [spans[0].start]
  }
}

class MappedScript {
  /**
   * @param code      實際執行的程式碼（已去掉前面的包裝）
   * @param shift     包裝的長度：V8 的位置 = code 內的位置 + shift
   * @param map       source map（JSON）
   * @param resolve   source map 的 sources 項目 → 儲存庫相對路徑（不是受測程式回傳 null）
   * @param files     rel → analyzeFile 的結果
   */
  constructor(key, code, shift, map, resolve, files) {
    this.key = key
    this.shift = shift
    const genStarts = lineStartsOf(code)
    const tm = new TraceMap(map)
    const decoded = decodedMappings(tm)
    const rels = (map.sources ?? []).map((s) => (s == null ? null : resolve(s)))
    const lists = new Map()
    for (let line = 0; line < decoded.length; line++) {
      for (const seg of decoded[line]) {
        if (seg.length < 4) continue
        const rel = rels[seg[1]]
        const file = rel && files.get(rel)
        if (!file) continue
        const ls = file.lineStarts
        if (seg[2] >= ls.length) continue
        const orig = ls[seg[2]] + seg[3]
        const gen = skipTrivia(code, genStarts[line] + seg[0])
        let l = lists.get(rel)
        if (!l) lists.set(rel, (l = []))
        l.push([orig, gen])
      }
    }
    this.index = new Map()
    for (const [rel, l] of lists) {
      l.sort((a, b) => a[0] - b[0] || a[1] - b[1])
      this.index.set(rel, { orig: Int32Array.from(l, (x) => x[0]), gen: Int32Array.from(l, (x) => x[1]) })
    }
  }
  rels() {
    return [...this.index.keys()]
  }
  /** 探測範圍內第一個對得到的原始位置 → 它在執行程式碼中的所有位置；第一個範圍對不到時試下一個 */
  offsets(rel, spans) {
    const ix = this.index.get(rel)
    if (!ix) return []
    for (const sp of spans) {
      let lo = 0
      let hi = ix.orig.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (ix.orig[mid] < sp.start) lo = mid + 1
        else hi = mid
      }
      if (lo >= ix.orig.length || ix.orig[lo] >= sp.end) continue
      const at = ix.orig[lo]
      const out = []
      for (let i = lo; i < ix.orig.length && ix.orig[i] === at; i++) out.push(ix.gen[i])
      return out
    }
    return []
  }
}

/** 一個套件的累計結果 */
export class SuiteCoverage {
  constructor(files) {
    this.files = files // rel → 分析結果（含 probes）
    this.counts = new Map() // rel → Float64Array（每個探測點的總執行次數）
    this.loaded = new Set() // 有執行過任何程式碼的檔案
    this.missing = new Set() // 檔案有出現在執行的程式碼裡，但對不到位置的項目「檔案:行」（診斷用）
    this.records = 0
    this.warnings = []
    this.offsetCache = new Map() // script.key → rel → 每個探測點的位置
  }

  countsOf(rel) {
    let c = this.counts.get(rel)
    if (!c) this.counts.set(rel, (c = new Float64Array(this.files.get(rel).probe.probes.length)))
    return c
  }

  offsetsFor(script, rel) {
    let byRel = this.offsetCache.get(script.key)
    if (!byRel) this.offsetCache.set(script.key, (byRel = new Map()))
    let offs = byRel.get(rel)
    if (!offs) {
      offs = this.files.get(rel).probe.probes.map((spans) => script.offsets(rel, spans))
      byRel.set(rel, offs)
      const file = this.files.get(rel)
      offs.forEach((o, i) => {
        if (o.length > 0) return
        const start = file.probe.probes[i][0].start
        let line = 0
        while (line + 1 < file.lineStarts.length && file.lineStarts[line + 1] <= start) line++
        this.missing.add(`${rel}:${line + 1}`)
      })
    }
    return offs
  }

  add(script, functions) {
    this.records++
    const seg = buildSegments(functions)
    for (const rel of script.rels()) {
      if (!this.files.has(rel)) continue
      const offs = this.offsetsFor(script, rel)
      const counts = this.countsOf(rel)
      let any = false
      for (let i = 0; i < offs.length; i++) {
        let best = 0
        for (const o of offs[i]) best = Math.max(best, seg.countAt(o + script.shift))
        counts[i] += best
        if (best > 0) any = true
      }
      if (any) this.loaded.add(rel)
    }
  }

  addIdentity(rel, functions) {
    if (!this.files.has(rel)) return
    this.add(new IdentityScript(rel), functions)
  }

  /** 同樣的程式碼只建一次索引 */
  static scriptCache = new Map()
  mapped(code, shift, map, resolve, keyHint = '') {
    const key = `${keyHint}:${sha1(code)}`
    let s = SuiteCoverage.scriptCache.get(key)
    if (!s) SuiteCoverage.scriptCache.set(key, (s = new MappedScript(key, code, shift, map, resolve, this.files)))
    return s
  }

  /** 每個項目是否執行過（0／1） */
  result(rel) {
    const f = this.files.get(rel)
    const c = this.counts.get(rel)
    const hit = (p) => (c ? c[p] > 0 : false)
    const stmt = f.probe.stmt.map((p) => (hit(p) ? 1 : 0))
    const fn = f.probe.fn.map((p) => (hit(p) ? 1 : 0))
    const arms = f.probe.arms.map((b) =>
      b.map((a) => {
        if (!c) return 0
        if (a.implicitElse) return c[a.ifProbe] - c[a.thenProbe] > 0 ? 1 : 0
        return c[a.probe] > 0 ? 1 : 0
      }),
    )
    const lineHit = new Map(f.lines.map((l) => [l, 0]))
    f.statements.forEach((s, i) => {
      if (stmt[i]) lineHit.set(s.line, 1)
    })
    return { stmt, fn, arms, lines: f.lines.map((l) => lineHit.get(l)) }
  }
}
