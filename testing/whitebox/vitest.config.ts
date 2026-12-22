import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import swc from 'unplugin-swc'
import { defineConfig } from 'vitest/config'

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url))

// 受測程式在 ../../server/src、../../web/src，它們 import 的套件一律從本資料夾的 node_modules 解析，
// 不依賴 server/、web/ 是否裝過套件，也避免同一套件載入兩份（Nest 的相依注入會失效）
const dedupe = [
  '@nestjs/common',
  '@nestjs/core',
  '@nestjs/platform-express',
  'pg',
  'reflect-metadata',
  'rxjs',
  'react',
  'react-dom',
]

export default defineConfig({
  resolve: {
    dedupe,
    alias: {
      '@server': at('../../server/src'),
      '@web': at('../../web/src'),
    },
  },
  test: {
    reporters: ['default', './reporter.ts'],
    projects: [
      {
        extends: true,
        // SWC 才能輸出 Nest 需要的裝飾器 metadata（設定取自本資料夾的 tsconfig.json）
        plugins: [swc.vite({ tsconfigFile: at('./tsconfig.json'), module: { type: 'es6' } })],
        test: {
          name: 'server',
          include: ['tests/server/**/*.test.ts'],
          environment: 'node',
          // 每個測試檔一個行程、一個資料庫，可以並行
          pool: 'forks',
          globalSetup: ['./support/server/global-setup.ts'],
          testTimeout: 60_000,
          hookTimeout: 120_000,
          env: {
            LOGIN_CODE_SECRET: 'whitebox-secret-whitebox-secret-0123456789abcdef',
            // 測試以 RecordingEmailSender 取代寄信；這個位址連不上，確保不會真的寄出
            MAILPIT_URL: 'http://127.0.0.1:9',
            MAIL_FROM: 'no-reply@whitebox.test',
          },
        },
      },
      {
        extends: true,
        plugins: [react()],
        test: {
          name: 'web',
          include: ['tests/web/**/*.test.{ts,tsx}'],
          environment: 'jsdom',
          setupFiles: ['./support/web/setup.ts'],
          testTimeout: 30_000,
        },
      },
    ],
  },
})
