import { expect } from '@playwright/test'
import type { Page, Request, Route } from '@playwright/test'
import { waitCode, mailCount } from './mail'

export type Match = (url: URL, method: string) => boolean

export const isApi = (path: string | RegExp, method?: string): Match => (url, m) =>
  (method === undefined || m === method) && (typeof path === 'string' ? url.pathname === path : path.test(url.pathname))

/**
 * 攔住符合條件的請求，直到呼叫 release() 才送到伺服器。
 * 用來確認「伺服器回應前」畫面顯示什麼（NFR-006）。
 */
export async function hold(page: Page, match: Match) {
  let open!: () => void
  const gate = new Promise<void>((r) => (open = r))
  let seen!: (r: Request) => void
  const first = new Promise<Request>((r) => (seen = r))
  let count = 0
  const handler = async (route: Route) => {
    const req = route.request()
    if (!match(new URL(req.url()), req.method())) return route.fallback()
    count++
    seen(req)
    await gate
    try {
      await route.continue()
    } catch {
      // 用戶端已放棄這個請求（逾時）
    }
  }
  await page.route('**/*', handler)
  return {
    /** 第一個被攔住的請求 */
    first,
    get count() {
      return count
    },
    release: () => open(),
    dispose: async () => {
      open()
      await page.unroute('**/*', handler)
    },
  }
}

/** 記錄符合條件的請求（時間與請求本身） */
export function record(page: Page, match: Match) {
  const list: Array<{ t: number; req: Request }> = []
  page.on('request', (req) => {
    if (match(new URL(req.url()), req.method())) list.push({ t: Date.now(), req })
  })
  return list
}

/** 頁面沒有橫向捲動（NFR-004） */
export async function expectNoHorizontalOverflow(page: Page, label = ''): Promise<void> {
  const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
  expect(o.sw, `${label} scrollWidth ${o.sw} > clientWidth ${o.cw}`).toBeLessThanOrEqual(o.cw)
}

/** 在真實登入畫面登入 */
export async function uiLogin(page: Page, email: string): Promise<void> {
  await page.goto('/#/login')
  await page.getByLabel('電子郵件').fill(email)
  const before = await mailCount(email)
  await page.getByRole('button', { name: '寄送驗證碼' }).click()
  await expect(page.getByText('驗證碼已寄出，請到信箱查看')).toBeVisible()
  const code = await waitCode(email, before)
  await page.getByLabel('驗證碼', { exact: true }).fill(code)
  await page.getByRole('button', { name: '登入', exact: true }).click()
}

// ---- 學生畫面 ----

/** 前往 hash 路由；已經在同一頁時重新載入，確保畫面重新向伺服器查詢 */
async function visit(page: Page, hashPath: string): Promise<void> {
  if (new URL(page.url() === 'about:blank' ? 'http://x/' : page.url()).hash === `#${hashPath}`) await page.reload()
  else await page.goto(`/#${hashPath}`)
}

export async function openMenu(page: Page, merchantId: number, merchantName: string): Promise<void> {
  await visit(page, `/student/merchants/${merchantId}`)
  await expect(page.getByRole('heading', { name: merchantName })).toBeVisible()
}

export async function addToCart(page: Page, productName: string, qty = 1): Promise<void> {
  if (qty !== 1) await page.getByLabel(`${productName} 數量`).fill(String(qty))
  await page.getByRole('button', { name: `加入購物車：${productName}` }).click()
  await expect(page.getByText(`已加入購物車：${productName}`)).toBeVisible()
}

export async function openCart(page: Page): Promise<void> {
  await visit(page, '/student/cart')
  await expect(page.getByRole('heading', { name: '購物車', exact: true })).toBeVisible()
}

/** 等學生頁面導到訂單詳情，回傳訂單編號 */
export async function waitOrderPage(page: Page): Promise<number> {
  await expect(page).toHaveURL(/#\/student\/orders\/\d+/)
  return Number(/orders\/(\d+)/.exec(page.url())?.[1])
}

// ---- 商家畫面 ----

export const orderRow = (page: Page, id: number) =>
  page.getByRole('row').filter({ has: page.getByRole('cell', { name: `#${id}`, exact: true }) })

/** 商家頁的文字（去掉時間、金額、編號、數量），用來確認取餐碼沒有出現 */
export async function merchantVisibleText(page: Page): Promise<string> {
  const text = await page.locator('body').innerText()
  return text
    .replace(/\d{4}\/\d{2}\/\d{2}\s+\d{2}:\d{2}/g, '')
    .replace(/\d{2}:\d{2}/g, '')
    .replace(/NT\$\s*[\d,]+/g, '')
    .replace(/#\d+/g, '')
    .replace(/× \d+/g, '')
    .replace(/\S+@\S+/g, '')
}
