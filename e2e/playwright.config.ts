import { defineConfig, devices } from '@playwright/test'

import { BASE_URL, DESKTOP_VIEWPORT } from './environment'

// NFR-004 的三個執行環境：
//   desktop-chromium：商家與管理端，1024x768（Chrome 與 Edge 都是 Chromium 引擎）
//   mobile-chromium ：學生端，Pixel 5 設定檔、寬度 360（手機版 Chrome 的引擎）
//   mobile-webkit   ：學生端，iPhone 12 設定檔、寬度 360（手機版 Safari 的引擎）
// 情境 2～5 同時需要學生（手機）與商家（桌面）：測試本身用 fixtures 另開桌面 Chromium context。
export default defineConfig({
  testDir: './tests',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 150_000,
  expect: { timeout: 10_000 },
  globalSetup: './global-setup.ts',
  reporter: [['list'], ['./reporter.ts']],
  use: {
    baseURL: BASE_URL,
    ignoreHTTPSErrors: true,
    locale: 'zh-TW',
    timezoneId: 'Asia/Taipei',
    trace: 'off',
  },
  projects: [
    {
      name: 'desktop-chromium',
      testMatch: /scenario-1-.*\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: DESKTOP_VIEWPORT },
    },
    {
      name: 'mobile-chromium',
      testMatch: /scenario-[2-5]-.*\.spec\.ts/,
      use: { ...devices['Pixel 5'], viewport: { width: 360, height: 800 } },
    },
    {
      name: 'mobile-webkit',
      testMatch: /scenario-[2-5]-.*\.spec\.ts/,
      use: { ...devices['iPhone 12'], viewport: { width: 360, height: 780 } },
    },
  ],
})
