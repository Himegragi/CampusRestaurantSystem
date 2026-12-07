import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const backend = 'http://localhost:3000'

export default defineConfig({
  plugins: [react()],
  server: {
    // 開發時 API 路徑（沒有前綴）轉給後端；畫面路由用 hash，不會和這些路徑衝突
    proxy: Object.fromEntries(
      ['/auth', '/admin', '/merchant', '/merchants', '/orders', '/health'].map((p) => [
        p,
        { target: backend, changeOrigin: false },
      ]),
    ),
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test-setup.ts'],
  },
})
