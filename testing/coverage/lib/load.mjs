// 讀取各套件收集到的原始資料，交給 SuiteCoverage 換算。資料夾結構（run.mjs 產生）：
//   raw/whitebox/                 Vitest 自訂 provider 的輸出（worker-*.json、main.json）
//   raw/<套件>/server/v8/         Docker 裡 node 程序的 NODE_V8_COVERAGE 輸出
//   raw/<套件>/server/dist/       容器裡實際執行的後端程式與 source map
//   raw/<套件>/server/public/     容器裡的前端靜態檔與 source map
//   raw/blackbox/browser/         Playwright 收集的瀏覽器覆蓋率（*.json.gz、sources/）
//   raw/noframework/process/      無框架測試程序本身的 NODE_V8_COVERAGE 輸出
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { repoRel, urlToPath } from './env.mjs'

const textCache = new Map()
function readText(p) {
  let t = textCache.get(p)
  if (t === undefined) textCache.set(p, (t = readFileSync(p, 'utf8')))
  return t
}
const jsonFiles = (dir, ext = '.json') => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(ext)).sort() : [])

/** Vitest 執行模組時在第一行前面加的包裝（見 vite-node 的 runModule） */
const VITEST_WRAPPER = /^'use strict';async \([^)]*\)=>\{\{/
const INLINE_MAP = /\/\/# sourceMappingURL=data:application\/json(?:;charset=utf-8)?;base64,([A-Za-z0-9+/=]+)\s*$/m

function inlineMap(code) {
  let last = null
  const re = new RegExp(INLINE_MAP.source, 'gm')
  for (let m = re.exec(code); m; m = re.exec(code)) last = m[1]
  return last ? JSON.parse(Buffer.from(last, 'base64').toString('utf8')) : null
}

/** 檢查 V8 看到的程式長度和讀到的程式碼相同；suffix 是執行時附加在結尾、不影響位置的文字 */
function checkLength(suite, label, functions, length, suffix = '') {
  const top = functions[0]?.ranges?.[0]
  if (top && top.startOffset === 0 && top.endOffset !== length && top.endOffset !== length + suffix.length) {
    suite.warnings.push(`${label}：V8 的程式長度 ${top.endOffset} 和讀到的程式碼 ${length} 不同，這個檔案的結果可能不準`)
  }
}

export function loadWhitebox(dir, suite) {
  for (const f of jsonFiles(dir)) {
    const { scripts } = JSON.parse(readFileSync(path.join(dir, f), 'utf8'))
    for (const s of scripts) {
      const abs = urlToPath(s.url)
      const rel = repoRel(abs)
      if (!rel || !suite.files.has(rel)) continue
      const m = VITEST_WRAPPER.exec(s.source)
      const shift = m ? m[0].length : 0
      const code = s.source.slice(shift)
      const map = inlineMap(code)
      if (!map) {
        suite.warnings.push(`${rel}：白箱執行的程式沒有 source map，略過`)
        continue
      }
      const base = path.dirname(abs)
      const resolve = (src) => repoRel(path.resolve(base, map.sourceRoot ?? '', src))
      suite.add(suite.mapped(code, shift, map, resolve, 'vitest'), s.functions)
    }
  }
}

export function loadServer(dir, suite) {
  const PREFIX = 'file:///app/dist/'
  const checked = new Set()
  for (const f of jsonFiles(path.join(dir, 'v8'))) {
    const { result } = JSON.parse(readFileSync(path.join(dir, 'v8', f), 'utf8'))
    for (const r of result) {
      if (!r.url.startsWith(PREFIX) || !r.url.endsWith('.js')) continue
      const p = r.url.slice(PREFIX.length)
      const js = path.join(dir, 'dist', ...p.split('/'))
      if (!existsSync(js) || !existsSync(`${js}.map`)) {
        suite.warnings.push(`/app/dist/${p}：找不到程式或 source map，略過`)
        continue
      }
      const code = readText(js)
      if (!checked.has(js)) {
        checked.add(js)
        checkLength(suite, `/app/dist/${p}`, r.functions, code.length)
      }
      const map = JSON.parse(readText(`${js}.map`))
      const genDir = path.posix.dirname(`/app/dist/${p}`)
      const resolve = (src) => {
        const a = path.posix.resolve(genDir, map.sourceRoot ?? '', src)
        return a.startsWith('/app/src/') ? `server/src/${a.slice('/app/src/'.length)}` : null
      }
      suite.add(suite.mapped(code, 0, map, resolve, 'tsc'), r.functions)
    }
  }
}

export function loadBrowser(dir, publicDir, suite) {
  for (const f of jsonFiles(dir, '.json.gz')) {
    const entries = JSON.parse(gunzipSync(readFileSync(path.join(dir, f))).toString('utf8'))
    for (const e of entries) {
      const code = readText(path.join(dir, 'sources', `${e.sha}.js`))
      const mapName = /\/\/# sourceMappingURL=(\S+)\s*$/.exec(code)?.[1]
      const scriptDir = path.posix.dirname(new URL(e.url).pathname)
      const mapPath = mapName ? path.join(publicDir, ...path.posix.join(scriptDir, mapName).split('/').filter(Boolean)) : null
      if (!mapPath || !existsSync(mapPath)) {
        suite.warnings.push(`${e.url}：找不到 source map，略過`)
        continue
      }
      const map = JSON.parse(readText(mapPath))
      // 前端在映像的 /web 建置，輸出到 /web/dist，source map 的路徑相對於那裡
      const resolve = (src) => {
        const a = path.posix.resolve(`/web/dist${scriptDir}`, map.sourceRoot ?? '', src)
        return a.startsWith('/web/src/') ? `web/src/${a.slice('/web/src/'.length)}` : null
      }
      suite.add(suite.mapped(code, 0, map, resolve, 'vite'), e.functions)
    }
  }
}

export function loadProcess(dir, suite) {
  const checked = new Set()
  for (const f of jsonFiles(dir)) {
    const { result } = JSON.parse(readFileSync(path.join(dir, f), 'utf8'))
    for (const r of result) {
      if (!r.url.startsWith('file:')) continue
      const rel = repoRel(fileURLToPath(r.url))
      if (!rel || !suite.files.has(rel)) continue
      if (!checked.has(rel)) {
        checked.add(rel)
        // Node 執行 .ts 時把型別換成等長的空白，並在結尾加上 sourceURL 註解，前面的位置和原始碼相同
        checkLength(suite, rel, r.functions, suite.files.get(rel).text.length, `\n\n//# sourceURL=${r.url}`)
      }
      suite.addIdentity(rel, r.functions)
    }
  }
}
