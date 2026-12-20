import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import type { BrowserContext, Page } from '@playwright/test'

// 量測覆蓋率用：testing/coverage/run.mjs 設定 BLACKBOX_JS_COVERAGE（輸出資料夾）時才啟用，平常什麼都不做。
// 收集瀏覽器執行前端程式的 V8 覆蓋率，交給 testing/coverage 換算。
// 只有 Chromium 有這項功能，所以手機版 Safari（WebKit）那組不收集；同樣的學生端測試在手機版 Chrome 那組也會跑。

const DIR = process.env.BLACKBOX_JS_COVERAGE
const BUNDLE = /\/assets\/[^/?#]+\.js(?:[?#]|$)/
let seq = 0

export interface CoverageTracker {
  /** 等這個分頁開始收集（要在載入網頁之前） */
  ready(page: Page): Promise<void>
  /** 關閉 context 之前呼叫：停止收集並寫檔 */
  flush(): Promise<void>
}

const NOOP: CoverageTracker = { ready: async () => {}, flush: async () => {} }

export function trackCoverage(ctx: BrowserContext): CoverageTracker {
  if (!DIR || ctx.browser()?.browserType().name() !== 'chromium') return NOOP
  const started = new Map<Page, Promise<boolean>>()
  const start = (page: Page) => {
    started.set(
      page,
      page.coverage.startJSCoverage({ resetOnNavigation: false }).then(
        () => true,
        () => false,
      ),
    )
  }
  // 測試自己開的第二個分頁也要收集
  ctx.on('page', start)
  return {
    ready: async (page) => {
      await started.get(page)
    },
    flush: async () => {
      for (const [page, ok] of started) {
        if (!(await ok) || page.isClosed()) continue
        const entries = await page.coverage.stopJSCoverage()
        write(entries.filter((e) => BUNDLE.test(e.url)))
      }
    },
  }
}

function write(entries: { url: string; source?: string; functions: unknown[] }[]): void {
  if (!DIR || entries.length === 0) return
  mkdirSync(join(DIR, 'sources'), { recursive: true })
  // 每個分頁都會收到同一份前端程式，程式碼只存一份
  const out = entries.map((e) => {
    const source = e.source ?? ''
    const sha = createHash('sha1').update(source).digest('hex')
    const file = join(DIR, 'sources', `${sha}.js`)
    if (!existsSync(file)) writeFileSync(file, source)
    return { url: e.url, sha, functions: e.functions }
  })
  writeFileSync(join(DIR, `${process.pid}-${String(seq++).padStart(4, '0')}.json.gz`), gzipSync(JSON.stringify(out)))
}
