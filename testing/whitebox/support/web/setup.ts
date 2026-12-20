import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'

// Node 25 起內建 Web Storage：沒有 --localstorage-file 時 globalThis.localStorage 是 undefined，
// 而且蓋過 jsdom 提供的版本。改用 jsdom 視窗的 localStorage / sessionStorage。
const dom = (globalThis as { jsdom?: { window: Window } }).jsdom
if (dom) {
  for (const key of ['localStorage', 'sessionStorage'] as const) {
    Object.defineProperty(globalThis, key, { configurable: true, get: () => dom.window[key] })
  }
}

// 每個測試從乾淨的瀏覽器狀態開始：沒有 localStorage、hash 在根、真實計時器、原本的 fetch
beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
