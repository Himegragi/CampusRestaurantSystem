import { expect, request as pwRequest } from '@playwright/test'
import type { APIRequestContext, Locator, Page, Route } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BASE_URL, HERE, MAILPIT_URL } from './environment'

export const AUTH_DIR = join(HERE, '.auth')
export const ADMIN_STATE = join(AUTH_DIR, 'admin.json')
export const RUN_INFO = join(AUTH_DIR, 'run.json')

export interface RunInfo {
  /** 第一位管理員（FIRST_ADMIN_EMAIL），登入狀態存在 ADMIN_STATE，供 API 準備資料用 */
  firstAdminEmail: string
  /** 情境 1 以真實畫面登入的管理員（每次執行新建，所以不會碰到 60 秒重寄限制） */
  uiAdminEmail: string
  stamp: string
}

export const runInfo = (): RunInfo => JSON.parse(readFileSync(RUN_INFO, 'utf8')) as RunInfo

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** 每次呼叫都不同的短字串，用在信箱與商家名稱 */
export function uniq(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
}

/** 從 Mailpit 取得寄給 email 的最新驗證碼（Snippet 內有 6 位數字） */
export async function mailCode(email: string, timeoutMs = 15_000): Promise<string> {
  const deadline = Date.now() + timeoutMs
  let last = ''
  while (Date.now() < deadline) {
    const res = await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)
    if (res.ok) {
      const body = (await res.json()) as { messages?: Array<{ Created: string; Snippet: string }> }
      const msgs = [...(body.messages ?? [])].sort((a, b) => b.Created.localeCompare(a.Created))
      if (msgs.length > 0) {
        const m = /\b(\d{6})\b/.exec(msgs[0].Snippet)
        if (m) return m[1]
        last = msgs[0].Snippet
      }
    }
    await sleep(300)
  }
  throw new Error(`Mailpit 沒有收到寄給 ${email} 的驗證碼信${last ? `（最新信件內容：${last}）` : ''}`)
}

/** 透過真實登入畫面登入（NFR-006：每一步都等畫面出現） */
export async function loginUI(page: Page, email: string): Promise<void> {
  await page.goto('/#/login')
  await page.getByLabel('電子郵件').fill(email)
  await page.getByRole('button', { name: '寄送驗證碼' }).click()
  await expect(page.getByText('驗證碼已寄出，請到信箱查看')).toBeVisible()
  const code = await mailCode(email)
  await page.getByLabel('驗證碼', { exact: true }).fill(code)
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await expect(page).toHaveURL(/#\/(student|merchant|admin)/)
}

/** 以 API 登入（只用在準備資料的管理員；驗證碼同樣取自 Mailpit） */
export async function loginAPI(api: APIRequestContext, email: string): Promise<void> {
  const r = await api.post('/auth/code', { data: { email } })
  // 429：驗證碼已寄出、尚在等待，改用信箱裡最新的那封
  if (r.status() !== 202 && r.status() !== 429) throw new Error(`POST /auth/code 回 ${r.status()}：${await r.text()}`)
  const code = await mailCode(email)
  const l = await api.post('/auth/login', { data: { email, code } })
  if (!l.ok()) throw new Error(`POST /auth/login 回 ${l.status()}：${await l.text()}（若剛剛才登入過同一信箱，請等 60 秒或重建環境）`)
}

export async function adminApi(): Promise<APIRequestContext> {
  return pwRequest.newContext({ baseURL: BASE_URL, ignoreHTTPSErrors: true, storageState: ADMIN_STATE })
}

export interface Provisioned {
  merchantId: number
  name: string
  email: string
}

/** 管理員（API）建立商家與商家帳號，供情境 2～5 準備；情境 1 則是用畫面做 */
export async function provisionMerchant(tag: string): Promise<Provisioned> {
  const id = uniq()
  const name = `E2E${tag}-${id}`.slice(0, 30)
  const email = `m-${tag}-${id}@campus.local`
  const admin = await adminApi()
  try {
    const m = await admin.post('/admin/merchants', {
      data: { name, location: '測試樓 1F', pickupInstructions: '到櫃台報取餐碼' },
    })
    expect(m.status(), await m.text()).toBe(201)
    const { merchantId } = (await m.json()) as { merchantId: number }
    const a = await admin.post('/admin/accounts', { data: { email, role: 'MERCHANT', merchantId } })
    expect(a.status(), await a.text()).toBe(201)
    return { merchantId, name, email }
  } finally {
    await admin.dispose()
  }
}

export interface ProductRow {
  id: number
  name: string
  unitPrice: number
  available: number
  listed: boolean
}

/** 商家（已登入的 request）新增商品並開啟接單 */
export async function seedMenu(
  api: APIRequestContext,
  products: Array<{ name: string; unitPrice: number; available: number }>,
  accepting = true,
): Promise<ProductRow[]> {
  const out: ProductRow[] = []
  for (const p of products) {
    const r = await api.post('/merchant/products', { data: { ...p, listed: true } })
    expect(r.status(), await r.text()).toBe(201)
    out.push((await r.json()) as ProductRow)
  }
  if (accepting) {
    const r = await api.patch('/merchant/accepting', { data: { accepting: true } })
    expect(r.ok(), await r.text()).toBeTruthy()
  }
  return out
}

export interface MerchantOrder {
  id: number
  status: string
  items: Array<{ name: string; quantity: number; note?: string }>
  [k: string]: unknown
}

export const ALL_STATUSES = [
  'PENDING_ACCEPTANCE',
  'PREPARING',
  'READY_FOR_PICKUP',
  'COMPLETED',
  'CANCELLED',
  'UNCOLLECTED',
]

/** 商家 API：該商家全部狀態的訂單 */
export async function merchantOrders(api: APIRequestContext): Promise<MerchantOrder[]> {
  const q = ALL_STATUSES.map((s) => `status=${s}`).join('&')
  const r = await api.get(`/merchant/orders?${q}`)
  expect(r.ok(), await r.text()).toBeTruthy()
  return (await r.json()) as MerchantOrder[]
}

export async function productsOf(api: APIRequestContext): Promise<ProductRow[]> {
  const r = await api.get('/merchant/products')
  expect(r.ok(), await r.text()).toBeTruthy()
  return (await r.json()) as ProductRow[]
}

// ---- 學生畫面 ----

/** 從商家列表進入商家菜單，加入購物車；成功才回來 */
export async function addToCart(page: Page, merchantName: string, productName: string, qty = 1): Promise<void> {
  await page.goto('/#/student')
  await page.getByRole('link', { name: merchantName }).click()
  await expect(page.getByRole('heading', { name: merchantName })).toBeVisible()
  if (qty !== 1) await page.getByLabel(`${productName} 數量`).fill(String(qty))
  await page.getByRole('button', { name: `加入購物車：${productName}` }).click()
  await expect(page.getByText(`已加入購物車：${productName}`)).toBeVisible()
}

export async function openCart(page: Page): Promise<void> {
  await page.getByRole('link', { name: '前往購物車', exact: true }).click()
  await expect(page.getByRole('heading', { name: '購物車', exact: true })).toBeVisible()
}

/** 目前頁面沒有橫向捲動（NFR-004） */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
  expect(o.sw, `scrollWidth ${o.sw} > clientWidth ${o.cw}`).toBeLessThanOrEqual(o.cw)
}

// ---- 商家畫面 ----

export const orderRow = (page: Page, id: number) =>
  page.getByRole('row').filter({ has: page.getByRole('cell', { name: `#${id}`, exact: true }) })

export const productRow = (page: Page, name: string) => page.getByRole('row').filter({ hasText: name })

/** 商家頁的可用文字（拿掉時間、金額、編號後），用來確認取餐碼沒有出現（FR-019） */
export async function merchantVisibleText(page: Page): Promise<string> {
  const text = await page.locator('main, body').first().innerText()
  return text
    .replace(/\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/g, '')
    .replace(/\d{2}:\d{2}/g, '')
    .replace(/NT\$\s*[\d,]+/g, '')
    .replace(/#\d+/g, '')
    .replace(/× \d+/g, '')
}

/** NFR-006：攔住操作請求，確認處理中可見且成功狀態尚未出現。 */
export async function expectLoadingThenResult(
  page: Page,
  match: (url: URL, method: string) => boolean,
  action: () => Promise<void>,
  result: Locator | RegExp,
): Promise<void> {
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  let held = false
  // 移除攔截前要等處理中的請求都放行，否則 Playwright 會先接手，continue() 就會失敗
  const inFlight = new Set<Promise<void>>()
  const forward = async (route: Route) => {
    const req = route.request()
    if (match(new URL(req.url()), req.method())) {
      held = true
      await gate
    }
    await route.continue()
  }
  const handler = (route: Route): Promise<void> => {
    const p = forward(route).finally(() => inFlight.delete(p))
    inFlight.add(p)
    return p
  }
  await page.route('**/*', handler)
  try {
    await action()
    await expect.poll(() => held).toBe(true)
    await expect(page.getByText('處理中…').first()).toBeVisible()
    if (result instanceof RegExp) expect(page.url(), '回應前不得導向成功頁').not.toMatch(result)
    else expect(await result.isVisible(), '回應前不得顯示成功結果').toBe(false)
  } finally {
    release()
    await Promise.allSettled([...inFlight])
    await page.unroute('**/*', handler)
  }
  if (result instanceof RegExp) await expect(page).toHaveURL(result)
  else await expect(result).toBeVisible()
}

/** 在回應事件送達的當下記錄時間（量測 FR-023 的 t0），不受後續測試步驟延遲影響 */
export function watchResponse(page: Page, match: (url: URL, method: string) => boolean) {
  return new Promise<{ t: number; res: import('@playwright/test').Response }>((resolve) => {
    const h = (res: import('@playwright/test').Response) => {
      if (match(new URL(res.url()), res.request().method())) {
        page.off('response', h)
        resolve({ t: Date.now(), res })
      }
    }
    page.on('response', h)
  })
}
