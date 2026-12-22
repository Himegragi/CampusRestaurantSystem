import { defineConfig, devices } from '@playwright/test'
import { BASE_URL } from './lib/env'

// 四個 project：
//   api             ：只打 HTTP API，不開瀏覽器
//   desktop-chromium：商家與管理端畫面，1024x768（NFR-004 的最小寬度；Chrome 與 Edge 都是 Chromium）
//   mobile-chromium ：學生端畫面，Pixel 5 設定檔、寬 360（手機版 Chrome 的引擎）
//   mobile-webkit   ：學生端畫面，iPhone 12 設定檔、寬 360（手機版 Safari 的引擎）
// 每個測試自己建立帳號、商家與商品，彼此不共用資料，所以可以並行。
export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  workers: Number(process.env.BLACKBOX_WORKERS ?? 4),
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  globalSetup: './global-setup.ts',
  reporter: [['list'], ['./reporter.ts']],
  use: {
    baseURL: BASE_URL,
    ignoreHTTPSErrors: true,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'api', testDir: './tests/api' },
    {
      name: 'desktop-chromium',
      testDir: './tests/ui',
      testMatch: /\.desk\.spec\.ts$/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1024, height: 768 } },
    },
    {
      name: 'mobile-chromium',
      testDir: './tests/ui',
      testMatch: /\.mobile\.spec\.ts$/,
      use: { ...devices['Pixel 5'], viewport: { width: 360, height: 800 } },
    },
    {
      name: 'mobile-webkit',
      testDir: './tests/ui',
      testMatch: /\.mobile\.spec\.ts$/,
      use: { ...devices['iPhone 12'], viewport: { width: 360, height: 780 } },
    },
  ],
})
