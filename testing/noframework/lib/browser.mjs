// 在 Node 直接執行前端不碰 React 的模組（送單、購物車、API client、格式、檢查函式）。
// 沒有瀏覽器與 DOM：只補上它們用到的三樣東西——localStorage、window 事件、fetch。
// fetch 換成「模擬的瀏覽器」：把相對路徑轉送到執行中的系統，可以指定讓某個請求斷線、逾時或回應遺失。
import { registerHooks } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ROOT } from './env.mjs'

// web/src 用 Vite 的寫法匯入（'./storage' 不寫副檔名）；Node 找不到時補上 .ts
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.\.?\//.test(specifier) && !/\.[a-z]+$/i.test(specifier) && context.parentURL?.includes('/web/src/')) {
      try {
        return nextResolve(`${specifier}.ts`, context)
      } catch {
        // 交給預設的解析，讓錯誤訊息保持原樣
      }
    }
    return nextResolve(specifier, context)
  },
})

const store = new Map()
const localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => void store.set(k, String(v)),
  removeItem: (k) => void store.delete(k),
  clear: () => store.clear(),
}

export const browser = {
  /** 送出請求用的連線（帶登入者的 Session cookie） */
  api: null,
  /** 前端模組送出的每個請求：{ method, path, headers, body } */
  requests: [],
  /** 故障規則：{ method, path（字串前綴或正規表示式）, kind: 'offline' | 'hang' | 'drop-response' }，各用一次 */
  faults: [],
  reloads: 0,
  /** 換一個「新開的瀏覽器」：清空 localStorage 與紀錄 */
  reset(api) {
    store.clear()
    this.api = api
    this.requests = []
    this.faults = []
    this.reloads = 0
  },
  fault(method, path, kind) {
    this.faults.push({ method, path, kind })
  },
  posts(path) {
    return this.requests.filter((r) => r.method === 'POST' && r.path === path)
  },
}

globalThis.window = {
  localStorage,
  dispatchEvent: () => true,
  location: { reload: () => void browser.reloads++ },
}

function takeFault(method, path) {
  const i = browser.faults.findIndex(
    (f) => f.method === method && (typeof f.path === 'string' ? path.startsWith(f.path) : f.path.test(path)),
  )
  return i < 0 ? null : browser.faults.splice(i, 1)[0].kind
}

globalThis.fetch = async (input, init = {}) => {
  const path = String(input)
  if (!path.startsWith('/')) throw new TypeError(`前端模組送出了非相對路徑的請求：${path}`)
  const method = (init.method ?? 'GET').toUpperCase()
  const headers = { ...(init.headers ?? {}) }
  browser.requests.push({ method, path, headers, body: init.body === undefined ? undefined : JSON.parse(init.body) })
  const kind = takeFault(method, path)
  if (kind === 'offline') throw new TypeError('fetch failed')
  if (kind === 'hang') {
    return new Promise((_, reject) => {
      const abort = () => reject(new DOMException('This operation was aborted', 'AbortError'))
      if (init.signal?.aborted) abort()
      else init.signal?.addEventListener('abort', abort, { once: true })
    })
  }
  if (!browser.api) throw new Error('模擬的瀏覽器沒有設定連線（browser.reset）')
  const r = await browser.api.call(method, path, { headers, rawBody: init.body })
  // 伺服器已經處理完，但回應在回來的路上遺失
  if (kind === 'drop-response') throw new TypeError('fetch failed')
  const h = new Headers()
  for (const [k, v] of Object.entries(r.headers)) if (k !== 'set-cookie') h.set(k, Array.isArray(v) ? v.join(', ') : String(v))
  return new Response([101, 204, 205, 304].includes(r.status) ? null : r.text, { status: r.status, headers: h })
}

const load = (p) => import(pathToFileURL(join(ROOT, 'web', 'src', ...p.split('/'))).href)

/** 匯入前端模組（每個模組只載入一次，之間的匯入共用同一份） */
export async function loadWeb() {
  const [submit, cart, storage, client, format, adminValidation, merchantValidation] = await Promise.all([
    load('student/submit.ts'),
    load('student/cart.ts'),
    load('student/storage.ts'),
    load('api/client.ts'),
    load('ui/format.ts'),
    load('admin/validation.ts'),
    load('merchant/validation.ts'),
  ])
  return { submit, cart, storage, client, format, adminValidation, merchantValidation }
}
