import { test as base, expect, chromium } from '@playwright/test'
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { trackCoverage } from './coverage'
import type { CoverageTracker } from './coverage'
import { BASE_URL } from './env'
import type { Api } from './http'
import { Sys } from './sys'

interface PageOptions {
  /** 以這條 API 連線的 cookie 登入；不給就是未登入 */
  as?: Api
  /** 瀏覽器時區（預設 Asia/Taipei） */
  timezoneId?: string
  /** 桌面分頁的視窗大小（預設 1024x768，NFR-004 的最小寬度） */
  viewport?: { width: number; height: number }
}

interface Fixtures {
  sys: Sys
  /** 學生用的手機分頁（引擎與寬度由目前的 project 決定） */
  mobile: (opts?: PageOptions) => Promise<Page>
  /** 商家與管理端用的桌面 Chromium 分頁，預設 1024x768 */
  desk: (opts?: PageOptions) => Promise<Page>
}

interface WorkerFixtures {
  deskBrowser: Browser
}

async function guarded(ctx: BrowserContext, dialogs: string[], cov: CoverageTracker): Promise<Page> {
  const page = await ctx.newPage()
  await cov.ready(page)
  // NFR-001：使用者輸入的內容不應被當成程式執行，所以任何 alert/confirm/prompt 都算失敗
  page.on('dialog', (d) => {
    dialogs.push(d.message())
    void d.dismiss()
  })
  return page
}

export const test = base.extend<Fixtures, WorkerFixtures>({
  sys: async ({}, use, testInfo) => {
    const sys = new Sys(testInfo)
    await use(sys)
    await sys.dispose()
  },
  deskBrowser: [
    async ({}, use) => {
      const b = await chromium.launch()
      await use(b)
      await b.close()
    },
    { scope: 'worker' },
  ],
  mobile: async ({ browser }, use, testInfo) => {
    const contexts: BrowserContext[] = []
    const covs: CoverageTracker[] = []
    const dialogs: string[] = []
    const o = testInfo.project.use
    await use(async (opts = {}) => {
      const ctx = await browser.newContext({
        baseURL: BASE_URL,
        ignoreHTTPSErrors: true,
        viewport: o.viewport ?? { width: 360, height: 800 },
        userAgent: o.userAgent,
        deviceScaleFactor: o.deviceScaleFactor,
        isMobile: o.isMobile,
        hasTouch: o.hasTouch,
        locale: 'zh-TW',
        timezoneId: opts.timezoneId ?? 'Asia/Taipei',
        storageState: opts.as ? await opts.as.ctx.storageState() : undefined,
      })
      contexts.push(ctx)
      const cov = trackCoverage(ctx)
      covs.push(cov)
      return guarded(ctx, dialogs, cov)
    })
    await Promise.all(covs.map((c) => c.flush()))
    await Promise.all(contexts.map((c) => c.close()))
    expect(dialogs, 'NFR-001：學生端不應跳出任何 alert/confirm/prompt').toEqual([])
  },
  desk: async ({ deskBrowser }, use) => {
    const contexts: BrowserContext[] = []
    const covs: CoverageTracker[] = []
    const dialogs: string[] = []
    await use(async (opts = {}) => {
      const ctx = await deskBrowser.newContext({
        baseURL: BASE_URL,
        ignoreHTTPSErrors: true,
        viewport: opts.viewport ?? { width: 1024, height: 768 },
        locale: 'zh-TW',
        timezoneId: opts.timezoneId ?? 'Asia/Taipei',
        storageState: opts.as ? await opts.as.ctx.storageState() : undefined,
      })
      contexts.push(ctx)
      const cov = trackCoverage(ctx)
      covs.push(cov)
      return guarded(ctx, dialogs, cov)
    })
    await Promise.all(covs.map((c) => c.flush()))
    await Promise.all(contexts.map((c) => c.close()))
    expect(dialogs, 'NFR-001：商家與管理端不應跳出任何 alert/confirm/prompt').toEqual([])
  },
})

export { expect }

/** TC 標籤：test('…', tc('TC-001-01', 'TC-001-02'), async …) */
export const tc = (...ids: string[]) => ({ tag: ids.map((id) => `@${id}`) })
