import swc from 'unplugin-swc'
import { defineConfig } from 'vitest/config'

// 使用 SWC 轉譯，確保 Nest 裝飾器 metadata 在測試中可用
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30000,
  },
  plugins: [swc.vite({ module: { type: 'es6' } })],
})
