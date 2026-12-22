import swc from 'unplugin-swc'
import { defineConfig } from 'vitest/config'

// 使用 SWC 轉譯，確保 Nest 裝飾器 metadata 在測試中可用
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30000,
    globalSetup: ['test/global-setup.ts'],
    // 測試檔共用同一個資料庫，依序執行避免互相干擾
    fileParallelism: false,
  },
  plugins: [swc.vite({ module: { type: 'es6' } })],
})
