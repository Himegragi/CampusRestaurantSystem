import { randomUUID } from 'node:crypto'
import { test, expect } from '../fixtures'
import type { Page } from '@playwright/test'
import {
  addToCart,
  loginUI,
  merchantOrders,
  openCart,
  productsOf,
  provisionMerchant,
  seedMenu,
  uniq,
} from '../helpers'

test.use({ scenario: 's4-double-submit' })

const isOrdersPost = (url: string, method: string) => new URL(url).pathname === '/orders' && method === 'POST'

function countPosts(page: Page) {
  const seen = { posts: 0, queries: 0 }
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (isOrdersPost(r.url(), r.method())) seen.posts += 1
    if (u.pathname.startsWith('/orders/by-submission/') && r.method() === 'GET') seen.queries += 1
  })
  return seen
}

// 需求 §7-4：同一次送單連點兩下，只成立一張訂單；另外驗證回應遺失後重新整理、以及伺服器端的同識別重送。
test('S4 同一次送單重複點擊或回應遺失，只成立一張訂單', async ({ student, desk, shot, note }) => {
  const m = await provisionMerchant('s4')
  const merchant = await desk()
  await loginUI(merchant, m.email)
  const [food] = await seedMenu(merchant.context().request, [{ name: '蛋炒飯', unitPrice: 70, available: 20 }])
  await merchant.goto('/#/merchant')
  await expect(merchant.getByText('目前沒有符合條件的訂單')).toBeVisible()
  const api = merchant.context().request

  const expectState = async (orders: number, available: number, label: string) => {
    expect((await merchantOrders(api)).length, `${label}：訂單數`).toBe(orders)
    expect((await productsOf(api))[0].available, `${label}：可用量`).toBe(available)
  }
  const prepare = async (tag: string) => {
    const p = await student()
    await loginUI(p, `s-s4${tag}-${uniq()}@campus.local`)
    await addToCart(p, m.name, '蛋炒飯')
    await openCart(p)
    return p
  }
  const submit = (p: Page) => p.getByRole('button', { name: '送出訂單', exact: true })

  // A：dblclick
  const a = await prepare('a')
  const seenA = countPosts(a)
  await shot(a, 'a-cart-before-dblclick')
  await submit(a).dblclick()
  await expect(a).toHaveURL(/#\/student\/orders\/\d+/)
  await expect(a.getByTestId('order-status')).toHaveText('待商家確認')
  await expectState(1, 19, 'A dblclick')
  await shot(a, 'a-dblclick-one-order')

  // B：兩個 click() 以 Promise.all 同時送出（第二個點擊若遇到已停用或已離開的按鈕，視為被擋下）
  const b = await prepare('b')
  const seenB = countPosts(b)
  // force：不等待可操作性檢查，兩個點擊都盡快送出；較晚的那個若遇到已離開頁面的按鈕，丟出的錯誤可以忽略
  const quickClick = () => submit(b).click({ force: true, timeout: 3000 }).catch(() => undefined)
  await Promise.all([quickClick(), quickClick()])
  await expect(b).toHaveURL(/#\/student\/orders\/\d+/)
  await expectState(2, 18, 'B two clicks')
  await shot(b, 'b-two-clicks-one-order')

  // C：第一個 POST 已到伺服器，但回應被丟掉；重新整理後只查詢、不重送
  const c = await prepare('c')
  let dropped = false
  await c.route(
    (u) => u.pathname === '/orders',
    async (route) => {
      if (route.request().method() === 'POST' && !dropped) {
        dropped = true
        await route.fetch() // 請求確實送達伺服器並處理完
        await route.abort('connectionreset') // 但頁面收不到回應
      } else {
        await route.continue()
      }
    },
  )
  await submit(c).click()
  await expect(c.getByText('連線中斷，結果未確認').first()).toBeVisible()
  await expect(c.getByRole('heading', { name: '結果待確認' })).toBeVisible()
  expect(dropped).toBe(true)
  await expectState(3, 17, 'C 回應遺失後（伺服器已建立訂單）')
  await shot(c, 'c-response-dropped')
  await c.unroute((u) => u.pathname === '/orders')
  const seenC = countPosts(c)
  await c.reload()
  await expect(c).toHaveURL(/#\/student\/orders\/\d+/)
  await expect(c.getByTestId('order-status')).toHaveText('待商家確認')
  expect(seenC.posts, '重新整理後不可再 POST /orders').toBe(0)
  expect(seenC.queries, '重新整理後只查詢 GET /orders/by-submission/:key').toBeGreaterThanOrEqual(1)
  await expectState(3, 17, 'C 重新整理後')
  await shot(c, 'c-reload-finds-order')

  // D：伺服器端——同一個 Idempotency-Key 同時送兩次，回同一張訂單
  const key = randomUUID()
  const body = {
    merchantId: m.merchantId,
    lines: [{ productId: food.id, quantity: 1, note: '', expectedName: '蛋炒飯', expectedUnitPrice: 70 }],
  }
  const post = () => a.context().request.post('/orders', { data: body, headers: { 'Idempotency-Key': key } })
  const [r1, r2] = await Promise.all([post(), post()])
  expect([r1.status(), r2.status()].sort()).toEqual([200, 201])
  const o1 = (await r1.json()) as { id: number }
  const o2 = (await r2.json()) as { id: number }
  expect(o1.id).toBe(o2.id)
  await expectState(4, 16, 'D 同識別同時送兩次')

  // 商家看板最後恰好 4 張待商家確認訂單（輪詢出現，沒有多出來的）
  await expect(merchant.getByRole('row').filter({ hasText: '待商家確認' })).toHaveCount(4, { timeout: 15_000 })
  await shot(merchant, 'merchant-four-orders')

  note(`A dblclick：POST /orders 送出 ${seenA.posts} 次；B 兩次 click：${seenB.posts} 次；兩者都只成立 1 張訂單、可用量各只扣 1`)
  note('C：POST 已到伺服器但回應被中斷 → 畫面顯示「連線中斷，結果未確認」且購物車鎖定；重新整理後 0 次 POST、只 GET /orders/by-submission/:key，找到同一張訂單')
  note('D：同一 Idempotency-Key 並行送兩次 → 201 與 200，同一張訂單；最終 4 次送單（A、B、C、D）共 4 張訂單、可用量 20 → 16')
})
