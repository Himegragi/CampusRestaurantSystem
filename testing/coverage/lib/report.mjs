// 產生 report.md（表格）、report.html（逐行標示哪一套執行到）、summary.json
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { AREAS, COLUMNS, METRICS, SUITES, bits, itemCount, tally, venn } from './analyze.mjs'

const pct = (t) => (t.hit == null ? '未量測' : t.total === 0 ? '—' : `${((t.hit / t.total) * 100).toFixed(1)}%`)
const pctNum = (t) => (t.hit == null || t.total === 0 ? null : (t.hit / t.total) * 100)
const cell = (t) => (t.hit == null ? '未量測' : `${pct(t)}（${t.hit}／${t.total}）`)
const diff = (a, b) => {
  const x = pctNum(a)
  const y = pctNum(b)
  if (x == null || y == null) return '—'
  const d = x - y
  return `${d > 0 ? '+' : ''}${d.toFixed(1)}`
}
const inArea = (area) => (f) => f.area === area
const ALL = () => true

/** 本機時間，例如 2026-12-20 14:48 */
function fmtTime(iso) {
  const d = new Date(iso)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function fmtDuration(ms) {
  const s = Math.round(ms / 1000)
  return s >= 60 ? `${Math.floor(s / 60)} 分 ${s % 60} 秒` : `${s} 秒`
}

/** 每個指標「只有有框架」「只有無框架」「都沒有」的函式名稱 */
function functionLists(model) {
  const onlyFw = []
  const onlyNf = []
  const none = []
  for (const pf of model.perFile) {
    const { fw, nf, all } = pf.r
    pf.file.functions.forEach((fn, i) => {
      const item = { rel: pf.file.rel, name: fn.name, line: fn.line }
      if (fw && nf) {
        if (fw.fn[i] && !nf.fn[i]) onlyFw.push(item)
        else if (!fw.fn[i] && nf.fn[i]) onlyNf.push(item)
      }
      if (all && !all.fn[i]) none.push(item)
    })
  }
  return { onlyFw, onlyNf, none }
}

function groupByFile(items) {
  const m = new Map()
  for (const it of items) {
    if (!m.has(it.rel)) m.set(it.rel, [])
    m.get(it.rel).push(it)
  }
  return [...m].map(([rel, list]) => `- \`${rel}\`：${list.map((x) => `\`${x.name}\`（${x.line}）`).join('、')}`)
}

function modulesOf(model) {
  const mods = new Map()
  for (const pf of model.perFile) {
    if (itemCount(pf.file, 'stmt') === 0) continue
    mods.set(pf.file.module, pf.file.area)
  }
  return [...mods.keys()].sort()
}

export function renderMarkdown(model, meta) {
  const L = []
  const cols = COLUMNS
  const both = model.measured.has('nf') && (model.measured.has('wb') || model.measured.has('bb'))

  L.push('# 覆蓋率比較：有測試框架與沒有測試框架', '')
  L.push('| 項目 | 內容 |', '| --- | --- |')
  L.push(`| 受測版本 | commit ${meta.commit}${meta.dirty ? '（server/src 或 web/src 有未提交的修改）' : ''} |`)
  L.push(`| 量測時間 | ${fmtTime(meta.startedAt)}，三套測試共 ${fmtDuration(meta.durationMs)} |`)
  const counted = [...model.files.values()].filter((f) => itemCount(f, 'stmt') > 0)
  L.push(
    `| 受測程式 | ${AREAS.map((a) => `${a.dir} ${counted.filter((f) => f.area === a.id).length} 個檔案`).join('、')}（不含開發時寫的測試；只有型別的檔案不計） |`,
  )
  for (const s of SUITES) {
    const run = meta.runs[s.id]
    const text = !run ? '未量測' : run.exitCode === 0 ? '測試全部通過' : `**測試沒有全部通過**（exit code ${run.exitCode}），覆蓋率仍照實際執行的結果計算`
    L.push(`| ${s.name}（${s.tool}） | ${text}${run?.report ? `；測試報告 \`${run.report}\`` : ''} |`)
  }
  L.push('')
  L.push('「有框架合計」是白箱與黑箱任一套執行到就算；四種指標的分母三套相同（見文末「量測方法」）。')
  L.push('「執行到」只代表測試期間這段程式跑過，不代表它的結果有被檢查。', '')

  // 整體
  L.push('## 整體', '')
  for (const scope of [...AREAS.map((a) => ({ name: `${a.name}（${a.dir}）`, filter: inArea(a.id) })), { name: '全部', filter: ALL }]) {
    L.push(`### ${scope.name}`, '')
    L.push(`| 套件 | 測試框架 | ${METRICS.map((m) => m.name).join(' | ')} |`)
    L.push(`| --- | --- | ${METRICS.map(() => '---:').join(' | ')} |`)
    for (const c of cols) {
      const name = c.strong ? `**${c.name}**` : c.name
      L.push(`| ${name} | ${c.tool} | ${METRICS.map((m) => cell(tally(model.perFile, c.id, m.id, scope.filter))).join(' | ')} |`)
    }
    L.push('')
  }

  if (both) {
    L.push('## 有框架與無框架的差異', '')
    L.push('同一個項目逐一比較：兩邊都執行到、只有一邊執行到、兩邊都沒有。', '')
    L.push('| 範圍 | 指標 | 兩者都執行到 | 只有有框架 | 只有無框架 | 兩者都沒有 |', '| --- | --- | ---: | ---: | ---: | ---: |')
    for (const a of [...AREAS, { id: null, name: '全部' }]) {
      for (const m of METRICS) {
        const v = venn(model.perFile, 'fw', 'nf', m.id, a.id ? inArea(a.id) : ALL)
        L.push(`| ${a.name} | ${m.name} | ${v.both} | ${v.onlyA} | ${v.onlyB} | ${v.none} |`)
      }
    }
    L.push('')
  }

  // 各模組
  const mods = modulesOf(model)
  for (const m of [METRICS[0], METRICS[1]]) {
    L.push(`## 各模組（${m.name}覆蓋率）`, '')
    L.push(`| 模組 | ${m.name}數 | ${cols.slice(0, 4).map((c) => c.name).join(' | ')} | 差（有框架 − 無框架） |`)
    L.push(`| --- | ---: | ${cols.slice(0, 4).map(() => '---:').join(' | ')} | ---: |`)
    for (const mod of mods) {
      const filter = (f) => f.module === mod
      const t = Object.fromEntries(cols.map((c) => [c.id, tally(model.perFile, c.id, m.id, filter)]))
      if (t.fw.total === 0) continue
      L.push(`| \`${mod}\` | ${t.fw.total} | ${cols.slice(0, 4).map((c) => pct(t[c.id])).join(' | ')} | ${diff(t.fw, t.nf)} |`)
    }
    L.push('')
  }

  // 各檔案
  L.push('## 各檔案', '')
  L.push('依「差」由大到小；差為正代表有框架執行到較多。', '')
  L.push('| 檔案 | 敘述數 | 有框架 | 無框架 | 差 | 分支數 | 有框架 | 無框架 | 差 |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
  const rows = model.perFile
    .filter((pf) => itemCount(pf.file, 'stmt') > 0)
    .map((pf) => {
      const one = (col, metric) => {
        const b = bits(pf.r[col], metric)
        return { hit: b ? b.reduce((x, y) => x + y, 0) : null, total: itemCount(pf.file, metric) }
      }
      const s = { fw: one('fw', 'stmt'), nf: one('nf', 'stmt') }
      const b = { fw: one('fw', 'branch'), nf: one('nf', 'branch') }
      return { pf, s, b, d: (pctNum(s.fw) ?? 0) - (pctNum(s.nf) ?? 0) }
    })
    .sort((x, y) => y.d - x.d || x.pf.file.rel.localeCompare(y.pf.file.rel))
  for (const { pf, s, b } of rows) {
    L.push(`| \`${pf.file.rel}\` | ${s.fw.total} | ${pct(s.fw)} | ${pct(s.nf)} | ${diff(s.fw, s.nf)} | ${b.fw.total} | ${pct(b.fw)} | ${pct(b.nf)} | ${diff(b.fw, b.nf)} |`)
  }
  L.push('')

  // 函式清單
  const fl = functionLists(model)
  if (both) {
    L.push(`## 只有有框架執行到的函式（${fl.onlyFw.length} 個）`, '', '括號內是行號。', '')
    L.push(...(fl.onlyFw.length ? groupByFile(fl.onlyFw) : ['（沒有）']), '')
    L.push(`## 只有無框架執行到的函式（${fl.onlyNf.length} 個）`, '')
    L.push(...(fl.onlyNf.length ? groupByFile(fl.onlyNf) : ['（沒有）']), '')
  }
  L.push(`## 三套都沒有執行到的函式（${fl.none.length} 個）`, '')
  L.push(...(fl.none.length ? groupByFile(fl.none) : ['（沒有）']), '')

  // 方法與診斷
  L.push('## 量測方法', '')
  L.push('詳細說明見 [testing/coverage/README.md](../../README.md)。摘要：', '')
  L.push('1. **項目清單（分母）**：用 TypeScript 編譯器解析 `server/src`、`web/src` 的原始碼，列出敘述、分支（if／else、`? :`、`&&`／`||`／`??` 的每個運算元、switch 的每個 case）、函式與行。三套測試共用這份清單。')
  L.push('2. **執行次數（分子）**：三套都用 V8 引擎的區塊覆蓋率，經 source map 對回原始碼的位置。')
  L.push('', '| 套件 | 資料來源 |', '| --- | --- |')
  L.push('| 白箱 | Vitest 執行的後端與前端程式（自訂 coverage provider 取得 V8 原始資料與 inline source map），含 globalSetup |')
  L.push('| 黑箱 | Docker 裡的後端（`NODE_V8_COVERAGE`，tsc 的 source map）＋ Chromium 執行的前端（Playwright，Vite 的 source map）；WebKit 無法收集 |')
  L.push('| 無框架 | Docker 裡的後端（同上）＋ 測試程序直接匯入執行的 `.ts`（`NODE_V8_COVERAGE`，位置與原始碼相同） |')
  L.push('')
  L.push('**診斷**', '')
  L.push('| 套件 | 讀入的覆蓋率紀錄 | 執行過的檔案 | 對不到位置的項目 | 警告 |', '| --- | ---: | ---: | ---: | --- |')
  for (const s of SUITES) {
    const c = model.suites[s.id]
    if (!c) {
      L.push(`| ${s.name} | 未量測 | | | |`)
      continue
    }
    const miss = [...c.missing]
    const missText = miss.length === 0 ? '0' : `${miss.length}：${miss.slice(0, 12).map((x) => `\`${x}\``).join('、')}${miss.length > 12 ? '…' : ''}`
    L.push(`| ${s.name} | ${c.records} | ${c.loaded.size} | ${missText} | ${c.warnings.length ? c.warnings.slice(0, 5).join('<br>') : '無'} |`)
  }
  L.push('')
  L.push('「對不到位置的項目」：檔案出現在執行的程式碼裡，但某些項目在 source map 找不到對應位置，例如被打包工具移除的未使用程式（這些項目一律算沒有執行到）。')
  L.push('')
  return L.join('\n')
}

export function summaryJson(model, meta) {
  const out = { meta, overall: {}, areas: {} }
  for (const c of COLUMNS) {
    out.overall[c.id] = Object.fromEntries(METRICS.map((m) => [m.id, tally(model.perFile, c.id, m.id)]))
  }
  for (const a of AREAS) {
    out.areas[a.id] = Object.fromEntries(
      COLUMNS.map((c) => [c.id, Object.fromEntries(METRICS.map((m) => [m.id, tally(model.perFile, c.id, m.id, inArea(a.id))]))]),
    )
  }
  return out
}

/** 逐行檢視：每行標示三套是否執行到，底色表示有框架與無框架的比較 */
export function renderHtml(model, meta) {
  const files = model.perFile
    .filter((pf) => itemCount(pf.file, 'stmt') > 0)
    .map((pf) => {
      const f = pf.file
      const lineInfo = {}
      f.lines.forEach((line, i) => {
        const v = {}
        for (const id of ['wb', 'bb', 'nf', 'fw']) {
          if (pf.r[id]) v[id] = pf.r[id].lines[i]
        }
        lineInfo[line] = v
      })
      // 分支：列出每行開始的分支各條路徑
      const branchInfo = {}
      f.branches.forEach((b, i) => {
        const arms = b.arms.map((_, j) => ({
          wb: pf.r.wb?.arms[i][j],
          bb: pf.r.bb?.arms[i][j],
          nf: pf.r.nf?.arms[i][j],
        }))
        ;(branchInfo[b.line] ??= []).push({ type: b.type, arms })
      })
      const fns = f.functions.map((fn, i) => ({ name: fn.name, line: fn.line, wb: pf.r.wb?.fn[i], bb: pf.r.bb?.fn[i], nf: pf.r.nf?.fn[i] }))
      const stat = (col, metric) => {
        const b = bits(pf.r[col], metric)
        return b ? [b.reduce((x, y) => x + y, 0), itemCount(f, metric)] : null
      }
      return {
        rel: f.rel,
        module: f.module,
        text: f.text,
        lineInfo,
        branchInfo,
        fns,
        stats: Object.fromEntries(['wb', 'bb', 'fw', 'nf'].map((c) => [c, { stmt: stat(c, 'stmt'), branch: stat(c, 'branch'), fn: stat(c, 'fn') }])),
      }
    })
  const data = JSON.stringify({ meta: { ...meta, startedLocal: fmtTime(meta.startedAt) }, files }).replace(/</g, '\\u003c')
  // 用函式替換，原始碼裡的「$&」等字樣才不會被當成替換樣式
  return HTML_TEMPLATE.replace('__DATA__', () => data)
}

export function writeReports(dir, model, meta) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'report.md'), renderMarkdown(model, meta))
  writeFileSync(path.join(dir, 'report.html'), renderHtml(model, meta))
  writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(summaryJson(model, meta), null, 2))
}

const HTML_TEMPLATE = `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>覆蓋率逐行檢視：有框架與無框架</title>
<style>
  :root { --both:#e6f4ea; --fw:#e3ecfb; --nf:#fdf0dc; --none:#fbe4e4; --line:#d8dbe0; --muted:#6b7280; }
  * { box-sizing: border-box; }
  body { margin:0; font:14px/1.5 system-ui, "Noto Sans TC", "Microsoft JhengHei", sans-serif; color:#1f2328; display:flex; height:100vh; }
  aside { width:430px; border-right:1px solid var(--line); overflow:auto; flex:none; }
  main { flex:1; overflow:auto; }
  header { padding:12px 16px; border-bottom:1px solid var(--line); position:sticky; top:0; background:#fff; z-index:1; }
  h1 { font-size:16px; margin:0 0 4px; }
  .legend span { display:inline-block; padding:0 6px; margin-right:6px; border-radius:3px; font-size:12px; }
  table.files { width:100%; border-collapse:collapse; font-size:12px; }
  table.files th, table.files td { padding:4px 6px; border-bottom:1px solid #eef0f3; text-align:right; white-space:nowrap; }
  table.files th:first-child, table.files td:first-child { text-align:left; white-space:normal; word-break:break-all; }
  table.files tr.mod td { background:#f6f8fa; font-weight:600; text-align:left; }
  table.files tr.file { cursor:pointer; }
  table.files tr.file:hover, table.files tr.sel { background:#eef4ff; }
  .neg { color:#b45309; } .pos { color:#1d4ed8; }
  pre { margin:0; font:12.5px/1.45 ui-monospace, Consolas, monospace; }
  .row { display:flex; }
  .row .no { width:44px; text-align:right; padding-right:8px; color:var(--muted); flex:none; user-select:none; }
  .row .marks { width:64px; flex:none; font-size:13px; letter-spacing:1px; user-select:none; }
  .row .code { white-space:pre; padding-right:16px; flex:1; }
  .both { background:var(--both); } .fwonly { background:var(--fw); } .nfonly { background:var(--nf); } .none { background:var(--none); }
  .br { color:#b45309; font-size:11px; margin-left:12px; user-select:none; }
  .fnlist { padding:8px 16px; border-bottom:1px solid var(--line); font-size:12px; }
  .fnlist span { display:inline-block; margin:2px 8px 2px 0; }
  .muted { color:var(--muted); }
</style>
</head>
<body>
<aside>
  <header>
    <h1>覆蓋率逐行檢視</h1>
    <div class="muted" id="meta"></div>
  </header>
  <table class="files"><thead><tr><th>檔案</th><th>敘述：有框架</th><th>無框架</th><th>差</th></tr></thead><tbody id="list"></tbody></table>
</aside>
<main>
  <header>
    <div id="title" class="muted">從左邊選一個檔案</div>
    <div class="legend">
      <span class="both">兩者都執行到</span><span class="fwonly">只有有框架</span><span class="nfonly">只有無框架</span><span class="none">都沒有</span>
      <span class="muted">每行左邊三格依序是 白箱／黑箱／無框架：● 執行到、○ 沒有、空白 不是敘述開始的行</span>
    </div>
  </header>
  <div id="fns"></div>
  <pre id="src"></pre>
</main>
<script>
const DATA = __DATA__;
const $ = (id) => document.getElementById(id);
const pct = (s) => s ? (s[1] ? (s[0] / s[1] * 100) : null) : null;
const fmt = (v) => v == null ? '—' : v.toFixed(1) + '%';
$('meta').textContent = 'commit ' + DATA.meta.commit + '，' + DATA.meta.startedLocal;
let lastMod = null;
const list = $('list');
DATA.files.forEach((f, i) => {
  if (f.module !== lastMod) {
    lastMod = f.module;
    const tr = document.createElement('tr'); tr.className = 'mod';
    const td = document.createElement('td'); td.colSpan = 4; td.textContent = f.module; tr.appendChild(td); list.appendChild(tr);
  }
  const fw = pct(f.stats.fw.stmt), nf = pct(f.stats.nf.stmt);
  const d = fw != null && nf != null ? fw - nf : null;
  const tr = document.createElement('tr'); tr.className = 'file'; tr.dataset.i = i;
  const name = document.createElement('td'); name.textContent = f.rel.split('/').pop(); tr.appendChild(name);
  for (const [v, cls] of [[fmt(fw), ''], [fmt(nf), ''], [d == null ? '—' : (d > 0 ? '+' : '') + d.toFixed(1), d > 0 ? 'pos' : d < 0 ? 'neg' : '']]) {
    const td = document.createElement('td'); td.textContent = v; if (cls) td.className = cls; tr.appendChild(td);
  }
  tr.onclick = () => show(i);
  list.appendChild(tr);
});
const dot = (v) => v === undefined ? '·' : v ? '●' : '○';
function show(i) {
  document.querySelectorAll('tr.sel').forEach((t) => t.classList.remove('sel'));
  document.querySelector('tr.file[data-i="' + i + '"]').classList.add('sel');
  const f = DATA.files[i];
  const s = f.stats;
  const part = (k, label) => label + ' ' + ['wb', 'bb', 'fw', 'nf'].map((c) => ({ wb: '白箱', bb: '黑箱', fw: '有框架', nf: '無框架' })[c] + ' ' + fmt(pct(s[c][k]))).join('、');
  $('title').textContent = f.rel + '｜' + part('stmt', '敘述') + '｜' + part('branch', '分支');
  const fns = $('fns'); fns.innerHTML = '';
  const box = document.createElement('div'); box.className = 'fnlist';
  const head = document.createElement('div'); head.className = 'muted'; head.textContent = '函式（白箱／黑箱／無框架）'; box.appendChild(head);
  for (const fn of f.fns) {
    const sp = document.createElement('span');
    sp.textContent = dot(fn.wb) + dot(fn.bb) + dot(fn.nf) + ' ' + fn.name + '（' + fn.line + '）';
    box.appendChild(sp);
  }
  fns.appendChild(box);
  const src = $('src'); src.innerHTML = '';
  const frag = document.createDocumentFragment();
  f.text.split(/\\r?\\n/).forEach((text, k) => {
    const n = k + 1;
    const info = f.lineInfo[n];
    const row = document.createElement('div'); row.className = 'row';
    if (info && info.fw !== undefined && info.nf !== undefined) {
      row.classList.add(info.fw && info.nf ? 'both' : info.fw ? 'fwonly' : info.nf ? 'nfonly' : 'none');
    }
    const no = document.createElement('span'); no.className = 'no'; no.textContent = n; row.appendChild(no);
    const marks = document.createElement('span'); marks.className = 'marks';
    marks.textContent = info ? dot(info.wb) + dot(info.bb) + dot(info.nf) : '';
    row.appendChild(marks);
    const code = document.createElement('span'); code.className = 'code'; code.textContent = text;
    const br = f.branchInfo[n];
    if (br) {
      const missing = [];
      for (const b of br) b.arms.forEach((a, j) => {
        const who = [a.wb ? '' : '白', a.bb ? '' : '黑', a.nf ? '' : '無'].filter(Boolean).join('');
        if (who) missing.push(({ if: 'if', cond: '? :', logical: '邏輯', switch: 'case' })[b.type] + ' 第 ' + (j + 1) + ' 條：' + who + ' 沒走到');
      });
      if (missing.length) { const m = document.createElement('span'); m.className = 'br'; m.textContent = '⑂ ' + missing.join('；'); code.appendChild(m); }
    }
    row.appendChild(code);
    frag.appendChild(row);
  });
  src.appendChild(frag);
}
</script>
</body>
</html>
`
