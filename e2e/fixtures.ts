import { test as base, expect, chromium } from '@playwright/test'
import type { Browser, BrowserContext, Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { BASE_URL, DESKTOP_VIEWPORT, EVIDENCE_DIR } from './environment'

export const SHOT_DIR = join(EVIDENCE_DIR, 'screenshots')

interface Fixtures {
  /** 情境代號，用在截圖檔名，例如 s2-order-flow */
  scenario: string
  engine: string
  /** 開一個學生用的手機 context（引擎與寬度由目前的 project 決定） */
  student: () => Promise<Page>
  /** 開一個商家／管理用的桌面 Chromium context（1024x768） */
  desk: () => Promise<Page>
  /** 全頁截圖：<scenario>-<engine>-<nn>-<step>.png */
  shot: (page: Page, step: string) => Promise<void>
  /** 在 results.json 記一筆備註 */
  note: (text: string) => void
  /** 在 results.json 記一筆量測值（毫秒） */
  timing: (name: string, ms: number) => void
}

interface WorkerFixtures {
  deskBrowser: Browser
}

export const test = base.extend<Fixtures, WorkerFixtures>({
  scenario: ['unset', { option: true }],
  engine: async ({}, use, testInfo) => {
    await use(testInfo.project.name)
  },
  deskBrowser: [
    async ({}, use) => {
      const b = await chromium.launch()
      await use(b)
      await b.close()
    },
    { scope: 'worker' },
  ],
  student: async ({ browser }, use, testInfo) => {
    const contexts: BrowserContext[] = []
    const dialogs: string[] = []
    const o = testInfo.project.use
    await use(async () => {
      const ctx = await browser.newContext({
        baseURL: BASE_URL,
        ignoreHTTPSErrors: true,
        viewport: o.viewport ?? { width: 360, height: 800 },
        userAgent: o.userAgent,
        deviceScaleFactor: o.deviceScaleFactor,
        isMobile: o.isMobile,
        hasTouch: o.hasTouch,
        locale: 'zh-TW',
        timezoneId: 'Asia/Taipei',
      })
      contexts.push(ctx)
      const page = await ctx.newPage()
      page.on('dialog', (d) => {
        dialogs.push(d.message())
        void d.dismiss()
      })
      return page
    })
    await Promise.all(contexts.map((c) => c.close()))
    expect(dialogs, 'NFR-001：學生端不應跳出任何 alert/confirm/prompt').toEqual([])
  },
  desk: async ({ deskBrowser }, use) => {
    const contexts: BrowserContext[] = []
    const dialogs: string[] = []
    await use(async () => {
      const ctx = await deskBrowser.newContext({
        baseURL: BASE_URL,
        ignoreHTTPSErrors: true,
        viewport: DESKTOP_VIEWPORT,
        locale: 'zh-TW',
        timezoneId: 'Asia/Taipei',
      })
      contexts.push(ctx)
      const page = await ctx.newPage()
      page.on('dialog', (d) => {
        dialogs.push(d.message())
        void d.dismiss()
      })
      return page
    })
    await Promise.all(contexts.map((c) => c.close()))
    expect(dialogs, 'NFR-001：商家／管理端不應跳出任何 alert/confirm/prompt').toEqual([])
  },
  shot: async ({ scenario, engine }, use) => {
    mkdirSync(SHOT_DIR, { recursive: true })
    let n = 0
    await use(async (page, step) => {
      n += 1
      const nn = String(n).padStart(2, '0')
      await page.screenshot({ path: join(SHOT_DIR, `${scenario}-${engine}-${nn}-${step}.png`), fullPage: true })
    })
  },
  note: async ({}, use, testInfo) => {
    await use((text) => testInfo.annotations.push({ type: 'note', description: text }))
  },
  timing: async ({}, use, testInfo) => {
    await use((name, ms) => testInfo.annotations.push({ type: 'timing', description: JSON.stringify({ name, ms }) }))
  },
})

export { expect }
