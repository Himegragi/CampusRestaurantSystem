import type { Page } from '@playwright/test'
import { newEmail, sleep } from '../../lib/env'
import { expect, tc, test } from '../../lib/fixtures'
import { waitCode } from '../../lib/mail'
import { line, merchantOrders, mustAct, order, stockOf, studentOrder } from '../../lib/orders'
import type { StudentOrder } from '../../lib/model'
import {
  addToCart,
  expectNoHorizontalOverflow,
  hold,
  isApi,
  openCart,
  openMenu,
  orderRow,
  record,
  waitOrderPage,
} from '../../lib/ui'

const submitButton = (page: Page) => page.getByRole('button', { name: '送出訂單', exact: true })
const cartLine = (page: Page, name: string) => page.getByRole('listitem', { name })
const LOADING = '處理中…'
/** /orders 的路由比對（route 與 unroute 必須用同一個函式） */
const ORDERS = (u: URL) => u.pathname === '/orders'

// ---------------- 帳號 ----------------

test('學生在登入畫面寄碼、輸入驗證碼後進入學生首頁；伺服器回應前只顯示處理中', tc('TC-001-01', 'TC-N06-01'), async ({ mobile }) => {
  const page = await mobile()
  const email = newEmail('uilogin')
  await page.goto('/#/login')
  await page.getByLabel('電子郵件').fill(email)
  await page.getByRole('button', { name: '寄送驗證碼' }).click()
  await expect(page.getByText('驗證碼已寄出，請到信箱查看')).toBeVisible()
  await page.getByLabel('驗證碼', { exact: true }).fill(await waitCode(email))
  const h = await hold(page, isApi('/auth/login', 'POST'))
  await page.getByRole('button', { name: '登入', exact: true }).click()
  await h.first
  await expect(page.getByText(LOADING)).toBeVisible()
  await expect(page).toHaveURL(/#\/login/)
  h.release()
  await expect(page).toHaveURL(/#\/student/)
  await expect(page.getByRole('heading', { name: '商家', exact: true })).toBeVisible()
  await h.dispose()
})

test('登入畫面收到 429 時依 Retry-After 倒數，倒數期間不能重寄，歸零後可以', tc('TC-001-03'), async ({ mobile, sys }) => {
  const email = newEmail('uicool')
  expect((await (await sys.anon()).post('/auth/code', { email })).status).toBe(202)
  const page = await mobile()
  await page.clock.install()
  await page.goto('/#/login')
  await page.getByLabel('電子郵件').fill(email)
  const resp = page.waitForResponse((r) => new URL(r.url()).pathname === '/auth/code')
  await page.getByRole('button', { name: '寄送驗證碼' }).click()
  const r = await resp
  expect(r.status()).toBe(429)
  const retryAfter = Number(r.headers()['retry-after'])
  expect(retryAfter).toBeGreaterThan(30)
  const resend = page.getByRole('button', { name: '重新寄送驗證碼' })
  await expect(resend).toBeDisabled()
  const countdown = page.getByText(/\d+ 秒後可重寄/)
  await expect(countdown).toBeVisible()
  const shown = Number(/(\d+) 秒後可重寄/.exec(await countdown.innerText())?.[1])
  expect(shown).toBeLessThanOrEqual(retryAfter)
  expect(shown).toBeGreaterThan(retryAfter - 5)
  await page.clock.runFor((retryAfter + 1) * 1000)
  await expect(resend).toBeEnabled()
  await expect(countdown).toBeHidden()
})

test('未登入開啟學生、商家、管理頁面一律導向登入頁', tc('TC-002-01'), async ({ mobile }) => {
  const page = await mobile()
  for (const path of ['/#/student', '/#/student/cart', '/#/student/orders', '/#/merchant', '/#/admin/accounts']) {
    await page.goto(path)
    await expect(page, path).toHaveURL(/#\/login$/)
    await expect(page.getByRole('heading', { name: '登入' })).toBeVisible()
  }
})

test('使用中 Session 失效：訂單頁下一次輪詢、購物車按送出都導回登入頁並說明，沒有成立訂單', tc('TC-002-01'), async ({ mobile, sys }) => {
  const m = await sys.merchant({ products: [{ name: '滷肉飯', unitPrice: 60, available: 10 }] })
  const notice = '登入已失效，請重新登入'
  // 用 API 登出同一個 Session，讓瀏覽器手上的 cookie 失效
  const viewer = await sys.student()
  const orders = await mobile({ as: viewer })
  await orders.goto('/#/student/orders')
  await expect(orders.getByRole('heading', { name: '我的訂單' })).toBeVisible()
  expect((await viewer.post('/auth/logout')).status).toBe(204)
  await expect(orders).toHaveURL(/#\/login$/, { timeout: 10_000 })
  await expect(orders.getByRole('alert')).toHaveText(notice)

  const buyer = await sys.student()
  const page = await mobile({ as: buyer })
  await openMenu(page, m.id, m.name)
  await addToCart(page, '滷肉飯', 2)
  await openCart(page)
  expect((await buyer.post('/auth/logout')).status).toBe(204)
  await submitButton(page).click()
  await expect(page).toHaveURL(/#\/login$/)
  await expect(page.getByRole('alert')).toHaveText(notice)
  expect(await merchantOrders(m.api)).toEqual([])
  expect((await stockOf(m.api))[m.p('滷肉飯').id]).toBe(10)
})

// ---------------- 菜單與購物車 ----------------

test('加入其他商家的商品前要確認：取消則保留原購物車，確認後清空再加入', tc('TC-011-01'), async ({ mobile, sys }) => {
  const A = await sys.merchant({ products: [{ name: 'A 飯', unitPrice: 80, available: 10 }] })
  const B = await sys.merchant({ products: [{ name: 'B 麵', unitPrice: 70, available: 10 }] })
  const page = await mobile({ as: await sys.student() })
  await openMenu(page, A.id, A.name)
  await addToCart(page, 'A 飯', 2)
  await openMenu(page, B.id, B.name)
  const dialog = page.getByRole('alertdialog', { name: '更換商家' })
  await page.getByRole('button', { name: '加入購物車：B 麵' }).click()
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '取消' }).click()
  await expect(dialog).toBeHidden()
  await openCart(page)
  await expect(cartLine(page, 'A 飯')).toBeVisible()
  await expect(cartLine(page, 'B 麵')).toHaveCount(0)
  await expect(page.getByTestId('cart-total')).toHaveText('NT$ 160')

  await openMenu(page, B.id, B.name)
  await page.getByRole('button', { name: '加入購物車：B 麵' }).click()
  await dialog.getByRole('button', { name: '清空並加入' }).click()
  await expect(page.getByText('已加入購物車：B 麵')).toBeVisible()
  await openCart(page)
  await expect(cartLine(page, 'B 麵')).toBeVisible()
  await expect(cartLine(page, 'A 飯')).toHaveCount(0)
  await expect(page.getByText(`商家：${B.name}`)).toBeVisible()
})

test('商家暫停接單時仍可加入購物車：購物車只存在本機，沒有任何寫入請求', tc('TC-011-01'), async ({ mobile, sys }) => {
  const m = await sys.merchant({ accepting: false, products: [{ name: '排骨飯', unitPrice: 90, available: 10 }] })
  const page = await mobile({ as: await sys.student() })
  const writes = record(page, (_u, method) => method !== 'GET')
  await openMenu(page, m.id, m.name)
  await expect(page.getByRole('alert').filter({ hasText: '商家目前不接單' })).toBeVisible()
  await addToCart(page, '排骨飯', 2)
  await openCart(page)
  await page.reload()
  await expect(cartLine(page, '排骨飯')).toBeVisible()
  await expect(page.getByTestId('cart-total')).toHaveText('NT$ 180')
  expect(writes.map((w) => `${w.req.method()} ${w.req.url()}`)).toEqual([])
  expect((await stockOf(m.api))[m.p('排骨飯').id]).toBe(10)
})

test('購物車：數量 0、21、1.5 與備註 101 字被拒且不改購物車；加入購物車不呼叫伺服器寫入，也不扣可用量', tc('TC-011-02'), async ({ mobile, sys }) => {
  const m = await sys.merchant({ products: [{ name: '鍋貼', unitPrice: 6, available: 100 }] })
  const page = await mobile({ as: await sys.student() })
  const writes = record(page, (_u, method) => method !== 'GET')
  await openMenu(page, m.id, m.name)
  for (const q of ['0', '21', '1.5']) {
    await page.getByLabel('鍋貼 數量').fill(q)
    await page.getByRole('button', { name: '加入購物車：鍋貼' }).click()
    await expect(page.getByRole('alert').filter({ hasText: '數量必須是 1～20 的整數' }), `菜單數量 ${q}`).toBeVisible()
  }
  await addToCart(page, '鍋貼', 2)
  expect(writes.map((w) => `${w.req.method()} ${w.req.url()}`), '加入購物車不應送出寫入請求').toEqual([])
  expect((await stockOf(m.api))[m.p('鍋貼').id], '加入購物車不扣可用量').toBe(100)

  await openCart(page)
  const qty = page.getByLabel('鍋貼 數量')
  for (const q of ['0', '21', '1.5']) {
    await qty.fill(q)
    await expect(page.getByRole('alert').filter({ hasText: '數量必須是 1～20 的整數' }), `購物車數量 ${q}`).toBeVisible()
    await expect(page.getByTestId('cart-total')).toHaveText('NT$ 12')
  }
  await qty.fill('20')
  await expect(page.getByTestId('cart-total')).toHaveText('NT$ 120')
  const note100 = '🥟'.repeat(50) + '好'.repeat(50)
  const note = page.getByLabel('鍋貼 備註')
  await note.fill(note100)
  await expect(page.getByText('備註不可超過 100 字')).toHaveCount(0)
  await note.fill(note100 + '多')
  await expect(page.getByRole('alert').filter({ hasText: '備註不可超過 100 字' })).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('鍋貼 數量')).toHaveValue('20')
  await expect(page.getByLabel('鍋貼 備註')).toHaveValue(note100)
  expect(writes, '修改購物車不應送出寫入請求').toEqual([])
})

test('合計等於各筆小計之和，與伺服器成立的訂單合計相同', tc('TC-012-01'), async ({ mobile, sys }) => {
  const m = await sys.merchant({
    products: [
      { name: '雞腿飯', unitPrice: 95, available: 10 },
      { name: '紅茶', unitPrice: 20, available: 10 },
      { name: '滷蛋', unitPrice: 15, available: 10 },
    ],
  })
  const page = await mobile({ as: await sys.student() })
  await openMenu(page, m.id, m.name)
  await addToCart(page, '雞腿飯', 2)
  await addToCart(page, '紅茶', 3)
  await addToCart(page, '滷蛋', 1)
  await openCart(page)
  await expect(page.getByLabel('雞腿飯 小計')).toHaveText('小計 NT$ 190')
  await expect(page.getByLabel('紅茶 小計')).toHaveText('小計 NT$ 60')
  await expect(page.getByTestId('cart-total')).toHaveText('NT$ 265')
  await page.getByRole('button', { name: '移除 滷蛋' }).click()
  await expect(page.getByTestId('cart-total')).toHaveText('NT$ 250')
  await submitButton(page).click()
  const id = await waitOrderPage(page)
  const mine = (await merchantOrders(m.api)).find((o) => o.id === id)
  expect(mine?.total).toBe(250)
  await expect(page.getByText('NT$ 250')).toBeVisible()
})

test('商家暫停接單時菜單顯示「商家目前不接單」，送單被拒並顯示同一訊息', tc('TC-005-01'), async ({ mobile, sys }) => {
  const m = await sys.merchant({ products: [{ name: '排骨飯', unitPrice: 90, available: 10 }] })
  const page = await mobile({ as: await sys.student() })
  await openMenu(page, m.id, m.name)
  await addToCart(page, '排骨飯')
  await m.api.patch('/merchant/accepting', { accepting: false })
  await openMenu(page, m.id, m.name)
  await expect(page.getByRole('alert').filter({ hasText: '商家目前不接單' })).toBeVisible()
  await openCart(page)
  await submitButton(page).click()
  await expect(page.getByRole('alert').filter({ hasText: '商家目前不接單' })).toBeVisible()
  await expect(page).toHaveURL(/#\/student\/cart/)
  expect(await merchantOrders(m.api)).toEqual([])
})

test('可用量 0 的商品顯示售完，不能加入購物車', tc('TC-009-04'), async ({ mobile, sys }) => {
  const m = await sys.merchant({
    products: [
      { name: '售完品', unitPrice: 60, available: 0 },
      { name: '有貨品', unitPrice: 60, available: 5 },
    ],
  })
  const page = await mobile({ as: await sys.student() })
  await openMenu(page, m.id, m.name)
  const sold = page.getByRole('listitem').filter({ hasText: '售完品' })
  await expect(sold.getByText('售完', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '加入購物車：售完品' })).toBeDisabled()
  await expect(page.getByLabel('售完品 數量')).toBeDisabled()
  await expect(page.getByRole('listitem').filter({ hasText: '有貨品' }).getByText('剩 5 份')).toBeVisible()
  await expect(page.getByRole('button', { name: '加入購物車：有貨品' })).toBeEnabled()
})

test('送單時價格已變動：畫面顯示新價格，確認後以新價格與新的送單識別送出並成立', tc('TC-013-02', 'TC-013-01'), async ({ mobile, sys }) => {
  const m = await sys.merchant({ products: [{ name: '牛肉麵', unitPrice: 120, available: 10 }] })
  const stu = await sys.student()
  const page = await mobile({ as: stu })
  await openMenu(page, m.id, m.name)
  await addToCart(page, '牛肉麵')
  await openCart(page)
  await m.api.patch(`/merchant/products/${m.p('牛肉麵').id}`, { unitPrice: 130 })
  const posts = record(page, isApi('/orders', 'POST'))
  await submitButton(page).click()
  const dialog = page.getByRole('alertdialog', { name: '價格已變動' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('牛肉麵：NT$ 130')).toBeVisible()
  expect(await merchantOrders(m.api)).toEqual([])
  await dialog.getByRole('button', { name: '接受新價格並送出' }).click()
  const id = await waitOrderPage(page)
  expect(posts).toHaveLength(2)
  const [k1, k2] = posts.map((p) => p.req.headers()['idempotency-key'])
  expect(k1).toBeTruthy()
  expect(k2).not.toBe(k1)
  expect(posts[1].req.postDataJSON().lines[0].expectedUnitPrice).toBe(130)
  const o = await studentOrder(stu, id)
  expect(o.items[0].unitPrice).toBe(130)
  expect((await stockOf(m.api))[m.p('牛肉麵').id]).toBe(9)
})

test('送單被拒時購物車標示受影響的明細：可用量不足與商品已下架', tc('TC-014-01'), async ({ mobile, sys }) => {
  const m = await sys.merchant({
    products: [
      { name: '少量品', unitPrice: 50, available: 1 },
      { name: '將下架', unitPrice: 50, available: 5 },
    ],
  })
  const page = await mobile({ as: await sys.student() })
  await openMenu(page, m.id, m.name)
  await addToCart(page, '少量品', 3)
  await openCart(page)
  await submitButton(page).click()
  await expect(page.getByRole('alert').filter({ hasText: '可用量不足' }).first()).toBeVisible()
  await expect(cartLine(page, '少量品').getByText('可用量只剩 1 份')).toBeVisible()

  await page.getByRole('button', { name: '移除 少量品' }).click()
  await openMenu(page, m.id, m.name)
  await addToCart(page, '將下架')
  await m.api.patch(`/merchant/products/${m.p('將下架').id}`, { listed: false })
  await openCart(page)
  await submitButton(page).click()
  await expect(cartLine(page, '將下架').getByText('已下架或不存在')).toBeVisible()
  expect(await stockOf(m.api)).toEqual({ [m.p('少量品').id]: 1, [m.p('將下架').id]: 5 })
  expect(await merchantOrders(m.api)).toEqual([])
})

// ---------------- 不重複送單 ----------------

test('送單回應遺失：顯示「連線中斷，結果未確認」；重新整理後只查詢原識別並找到原單，沒有重送', tc('TC-015-03', 'TC-N06-01'), async ({ mobile, sys }) => {
  const m = await sys.merchant({ products: [{ name: '咖哩飯', unitPrice: 85, available: 10 }] })
  const page = await mobile({ as: await sys.student() })
  await openMenu(page, m.id, m.name)
  await addToCart(page, '咖哩飯')
  await openCart(page)
  // 請求送到伺服器並成立訂單，但瀏覽器收不到回應
  let key = ''
  await page.route(
    ORDERS,
    async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      key = route.request().headers()['idempotency-key']
      await route.fetch()
      await route.abort('connectionreset')
    },
  )
  await submitButton(page).click()
  await expect(page.getByText('連線中斷，結果未確認')).toBeVisible()
  await expect(page.getByRole('region', { name: '結果待確認' })).toBeVisible()
  await page.unroute(ORDERS)
  expect(await merchantOrders(m.api)).toHaveLength(1)

  const seen = record(page, (u) => u.pathname.startsWith('/orders'))
  await page.reload()
  const id = await waitOrderPage(page)
  expect(seen.filter((s) => s.req.method() === 'POST'), '重新整理後不應重送').toEqual([])
  expect(seen.some((s) => s.req.method() === 'GET' && new URL(s.req.url()).pathname === `/orders/by-submission/${key}`)).toBe(true)
  expect((await merchantOrders(m.api)).map((o) => o.id)).toEqual([id])
  expect((await stockOf(m.api))[m.p('咖哩飯').id]).toBe(9)
})

test('結果待確認：查不到時保留識別不重送；未滿 10 分鐘可用原識別與原內容重試', tc('TC-015-03'), async ({ mobile, sys }) => {
  const m = await sys.merchant({ products: [{ name: '飯糰', unitPrice: 35, available: 10 }] })
  const page = await mobile({ as: await sys.student() })
  await openMenu(page, m.id, m.name)
  await addToCart(page, '飯糰', 2)
  await openCart(page)
  const posts = record(page, isApi('/orders', 'POST'))
  // 請求沒有到達伺服器
  await page.route(
    ORDERS,
    (route) => (route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.fallback()),
  )
  await submitButton(page).click()
  const pending = page.getByRole('region', { name: '結果待確認' })
  await expect(pending).toBeVisible()
  await page.unroute(ORDERS)
  await pending.getByRole('button', { name: '查詢結果' }).click()
  await expect(page.getByText('目前查不到這筆訂單；原請求可能還在處理，請稍後再查詢。')).toBeVisible()
  await expect(pending).toBeVisible()
  expect(posts).toHaveLength(1)
  expect(await merchantOrders(m.api)).toEqual([])

  await pending.getByRole('button', { name: '用原內容重試，可能成立訂單' }).click()
  const id = await waitOrderPage(page)
  expect(posts).toHaveLength(2)
  expect(posts[1].req.headers()['idempotency-key']).toBe(posts[0].req.headers()['idempotency-key'])
  expect(posts[1].req.postData()).toBe(posts[0].req.postData())
  expect((await merchantOrders(m.api)).map((o) => o.id)).toEqual([id])
})

test('結果待確認時重試收到 409 PRICE_CHANGED：保留原識別與內容；放棄後才能以新價格與新識別送出，舊識別不再使用', tc('TC-015-03'), async ({ mobile, sys }) => {
  const m = await sys.merchant({ products: [{ name: '燴飯', unitPrice: 80, available: 10 }] })
  const page = await mobile({ as: await sys.student() })
  await openMenu(page, m.id, m.name)
  await addToCart(page, '燴飯', 2)
  await openCart(page)
  const posts = record(page, isApi('/orders', 'POST'))
  const keyAt = (i: number) => posts[i].req.headers()['idempotency-key']
  // 第一次送出沒有到達伺服器，畫面無法知道結果
  await page.route(
    ORDERS,
    (route) => (route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.fallback()),
  )
  await submitButton(page).click()
  const pending = page.getByRole('region', { name: '結果待確認' })
  await expect(pending).toBeVisible()
  await page.unroute(ORDERS)

  await m.api.patch(`/merchant/products/${m.p('燴飯').id}`, { unitPrice: 95 })
  const retried = page.waitForResponse((r) => new URL(r.url()).pathname === '/orders' && r.request().method() === 'POST')
  await pending.getByRole('button', { name: '用原內容重試，可能成立訂單' }).click()
  const r = await retried
  expect(r.status()).toBe(409)
  expect(((await r.json()) as { code: string }).code).toBe('PRICE_CHANGED')
  await expect(page.getByRole('alert').filter({ hasText: '請先放棄這次送單' })).toBeVisible()
  await expect(pending).toBeVisible()
  await expect(page.getByRole('alertdialog', { name: '價格已變動' })).toHaveCount(0)
  await expect(page.getByLabel('燴飯 數量')).toBeDisabled()
  await expect(page.getByTestId('cart-total'), '購物車維持原價').toHaveText('NT$ 160')
  expect(posts).toHaveLength(2)
  expect(keyAt(1), '重試沿用原識別').toBe(keyAt(0))
  expect(posts[1].req.postData(), '重試沿用原內容').toBe(posts[0].req.postData())

  // 再按送出：只查詢原識別，不產生新的
  await submitButton(page).click()
  await expect(page.getByText('目前查不到這筆訂單；原請求可能還在處理，請稍後再查詢。')).toBeVisible()
  expect(posts).toHaveLength(2)
  expect(await merchantOrders(m.api)).toEqual([])

  await pending.getByRole('button', { name: '放棄這次送單' }).click()
  await expect(pending).toHaveCount(0)
  await expect(page.getByLabel('燴飯 數量')).toBeEnabled()
  await page.getByLabel('燴飯 數量').fill('3')
  const oldKey = keyAt(0)
  const afterGiveUp = record(page, (u) => u.pathname.startsWith('/orders'))
  await submitButton(page).click()
  const dialog = page.getByRole('alertdialog', { name: '價格已變動' })
  await expect(dialog.getByText('燴飯：NT$ 95')).toBeVisible()
  await dialog.getByRole('button', { name: '接受新價格並送出' }).click()
  const id = await waitOrderPage(page)
  expect(posts).toHaveLength(4)
  expect(new Set([oldKey, keyAt(2), keyAt(3)]).size, '放棄後每次送出都用新識別').toBe(3)
  expect(
    afterGiveUp.filter((x) => x.req.url().includes(oldKey) || x.req.headers()['idempotency-key'] === oldKey),
    '放棄後舊識別不再重送或查詢',
  ).toEqual([])
  const orders = await merchantOrders(m.api)
  expect(orders.map((o) => [o.id, o.total])).toEqual([[id, 285]])
  expect((await stockOf(m.api))[m.p('燴飯').id]).toBe(7)
})

test('結果待確認且首次送出滿 10 分鐘：只能查詢，不能重送', tc('TC-015-03'), async ({ mobile, sys }) => {
  const m = await sys.merchant({ products: [{ name: '壽司', unitPrice: 40, available: 10 }] })
  const page = await mobile({ as: await sys.student() })
  await page.clock.install()
  await openMenu(page, m.id, m.name)
  await addToCart(page, '壽司')
  await openCart(page)
  const posts = record(page, isApi('/orders', 'POST'))
  await page.route(
    ORDERS,
    (route) => (route.request().method() === 'POST' ? route.abort('internetdisconnected') : route.fallback()),
  )
  await submitButton(page).click()
  const pending = page.getByRole('region', { name: '結果待確認' })
  await expect(pending.getByRole('button', { name: '用原內容重試，可能成立訂單' })).toBeVisible()
  await page.unroute(ORDERS)
  await page.clock.fastForward('10:00')
  await pending.getByRole('button', { name: '查詢結果' }).click()
  await expect(page.getByText('首次送出已超過 10 分鐘，只能查詢結果，不能重送。')).toBeVisible()
  await expect(pending.getByRole('button', { name: '用原內容重試，可能成立訂單' })).toHaveCount(0)
  await submitButton(page).click().catch(() => undefined)
  await sleep(500)
  expect(posts, '滿 10 分鐘後不應再送出 POST').toHaveLength(1)
  expect(await merchantOrders(m.api)).toEqual([])
})

test('兩個分頁：分頁 1 的結果還沒回來時，分頁 2 按送出沿用同一個送單識別，只成立一張訂單', tc('TC-015-03'), async ({ mobile, sys }) => {
  const m = await sys.merchant({ products: [{ name: '炒麵', unitPrice: 65, available: 10 }] })
  const tab1 = await mobile({ as: await sys.student() })
  await openMenu(tab1, m.id, m.name)
  await addToCart(tab1, '炒麵')
  await openCart(tab1)
  const tab2 = await tab1.context().newPage()
  await openCart(tab2)
  await expect(cartLine(tab2, '炒麵')).toBeVisible()

  const h = await hold(tab1, isApi('/orders', 'POST'))
  await submitButton(tab1).click()
  const key = (await h.first).headers()['idempotency-key']
  const tab2Requests = record(tab2, (u) => u.pathname.startsWith('/orders'))
  await submitButton(tab2).click()
  await expect(tab2.getByText('目前查不到這筆訂單；原請求可能還在處理，請稍後再查詢。')).toBeVisible()
  expect(tab2Requests.filter((r) => r.req.method() === 'POST'), '分頁 2 不應另外送單').toEqual([])
  expect(tab2Requests.map((r) => new URL(r.req.url()).pathname)).toContain(`/orders/by-submission/${key}`)

  h.release()
  const id = await waitOrderPage(tab1)
  await h.dispose()
  // 分頁 1 成立訂單後清除識別與購物車；分頁 2 讀到空購物車，不會再送單（SDS 3.3.2）
  await expect(tab2.getByText('購物車是空的。')).toBeVisible()
  await expect(tab2.getByRole('region', { name: '結果待確認' })).toHaveCount(0)
  await expect(submitButton(tab2)).toHaveCount(0)
  expect(tab2Requests.filter((r) => r.req.method() === 'POST'), '分頁 2 不應另外送單').toEqual([])
  expect((await merchantOrders(m.api)).map((o) => o.id)).toEqual([id])
})

test('連點兩下送出只成立一張訂單，可用量只扣一次', tc('TC-015-04'), async ({ mobile, sys }) => {
  const m = await sys.merchant({ products: [{ name: '雞排', unitPrice: 75, available: 5 }] })
  const page = await mobile({ as: await sys.student() })
  await openMenu(page, m.id, m.name)
  await addToCart(page, '雞排')
  await openCart(page)
  const posts = record(page, isApi('/orders', 'POST'))
  await submitButton(page).dblclick()
  await waitOrderPage(page)
  await sleep(1000)
  expect(await merchantOrders(m.api)).toHaveLength(1)
  expect((await stockOf(m.api))[m.p('雞排').id]).toBe(4)
  sys.note('TC-015-04', `連點送出時瀏覽器送出 ${posts.length} 個 POST /orders`)
})

test('兩位學生在瀏覽器同時送出最後 1 份，只有一位成功', tc('TC-009-03'), async ({ mobile, sys }) => {
  const m = await sys.merchant({ products: [{ name: '最後一份', unitPrice: 100, available: 1 }] })
  const [p1, p2] = [await mobile({ as: await sys.student('ui1') }), await mobile({ as: await sys.student('ui2') })]
  for (const p of [p1, p2]) {
    await openMenu(p, m.id, m.name)
    await addToCart(p, '最後一份')
    await openCart(p)
  }
  await Promise.all([submitButton(p1).click(), submitButton(p2).click()])
  const outcome = async (p: Page) => {
    const ok = p.waitForURL(/#\/student\/orders\/\d+/).then(() => 'ok' as const)
    const no = p
      .getByText('可用量只剩 0 份')
      .waitFor()
      .then(() => 'rejected' as const)
    return Promise.race([ok, no])
  }
  const results = await Promise.all([outcome(p1), outcome(p2)])
  expect(results.sort()).toEqual(['ok', 'rejected'])
  expect(await merchantOrders(m.api)).toHaveLength(1)
  expect((await stockOf(m.api))[m.p('最後一份').id]).toBe(0)
})

// ---------------- 訂單 ----------------

test('學生取消時訂單已被接單：顯示「訂單狀態已改變」並立刻更新為實際狀態', tc('TC-016-03'), async ({ mobile, sys }) => {
  const m = await sys.merchant({ products: [{ name: '便當', unitPrice: 90, available: 10 }] })
  const stu = await sys.student()
  const o = await order(stu, m.id, [line(m.p('便當'))])
  const page = await mobile({ as: stu })
  // 讓畫面停在「待商家確認」：取消送出前，訂單查詢都回舊資料
  let stale = true
  await page.route(
    (u) => u.pathname === `/orders/${o.id}`,
    (route) => (stale && route.request().method() === 'GET' ? route.fulfill({ json: o }) : route.fallback()),
  )
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === `/orders/${o.id}/cancel`) stale = false
  })
  await page.goto(`/#/student/orders/${o.id}`)
  await expect(page.getByTestId('order-status')).toHaveText('待商家確認')
  await mustAct(m.api, o.id, 'accept', 'PENDING_ACCEPTANCE')
  await page.getByRole('button', { name: '取消訂單' }).click()
  await expect(page.getByRole('alert').filter({ hasText: '訂單狀態已改變' })).toBeVisible()
  await expect(page.getByTestId('order-status')).toHaveText('製作中', { timeout: 3000 })
  expect((await studentOrder(stu, o.id)).status).toBe('PREPARING')
})

test('學生取消待商家確認的訂單：先顯示處理中，伺服器回應後才顯示已取消，可用量加回', tc('TC-018-01', 'TC-N06-01'), async ({ mobile, sys }) => {
  const m = await sys.merchant({ products: [{ name: '便當', unitPrice: 90, available: 10 }] })
  const stu = await sys.student()
  const o = await order(stu, m.id, [line(m.p('便當'), 3)])
  expect((await stockOf(m.api))[m.p('便當').id]).toBe(7)
  const page = await mobile({ as: stu })
  await page.goto(`/#/student/orders/${o.id}`)
  await expect(page.getByTestId('order-status')).toHaveText('待商家確認')
  const h = await hold(page, isApi(`/orders/${o.id}/cancel`, 'POST'))
  await page.getByRole('button', { name: '取消訂單' }).click()
  await h.first
  await expect(page.getByText(LOADING)).toBeVisible()
  await expect(page.getByText('訂單已取消')).toHaveCount(0)
  h.release()
  await expect(page.getByText('訂單已取消')).toBeVisible()
  await expect(page.getByTestId('order-status')).toHaveText('已取消')
  await h.dispose()
  expect((await stockOf(m.api))[m.p('便當').id]).toBe(10)
})

test('訂單詳情顯示 4 位數取餐碼、明細與小計；商品名稱與備註含標籤時照原字顯示', tc('TC-019-02', 'TC-N01-01'), async ({ mobile, sys }) => {
  const NAME = '<b>粗</b><script>alert(1)</script>'
  const NOTE = '<img src=x onerror=alert(2)>少辣'
  const m = await sys.merchant({ products: [{ name: NAME, unitPrice: 55, available: 10 }] })
  const stu = await sys.student()
  const o = await order(stu, m.id, [line(m.p(NAME), 2, NOTE)])
  const page = await mobile({ as: stu })
  await openMenu(page, m.id, m.name)
  await expect(page.getByText(NAME, { exact: true })).toBeVisible()
  await page.goto(`/#/student/orders/${o.id}`)
  await expect(page.getByLabel('取餐碼')).toHaveText(o.pickupCode)
  expect(o.pickupCode).toMatch(/^\d{4}$/)
  await expect(page.getByText(`${NAME} × 2`)).toBeVisible()
  await expect(page.getByText(`備註：${NOTE}`)).toBeVisible()
  await expect(page.getByText('NT$ 110').first()).toBeVisible()
  expect(await page.locator('main img, main b, main script').count(), '使用者輸入不應變成 HTML 元素').toBe(0)
})

test('我的訂單只列自己的訂單，滿 20 筆可翻到下一頁', tc('TC-021-01'), async ({ mobile, sys }) => {
  const m = await sys.merchant({ products: [{ name: '便當', unitPrice: 90, available: 100 }] })
  const stu = await sys.student()
  const other = await sys.student('other')
  for (let i = 0; i < 21; i++) await order(stu, m.id, [line(m.p('便當'))])
  const theirs = await order(other, m.id, [line(m.p('便當'))])
  const page = await mobile({ as: stu })
  await page.goto('/#/student/orders')
  const items = page.getByRole('main').getByRole('listitem')
  await expect(items).toHaveCount(20)
  await expect(page.locator(`a[href$="/student/orders/${theirs.id}"]`)).toHaveCount(0)
  await page.getByRole('button', { name: '下一頁' }).click()
  await expect(page).toHaveURL(/page=2/)
  await expect(page.getByText('第 2 頁')).toBeVisible()
  await expect(items).toHaveCount(1)
  await expect(page.getByRole('button', { name: '下一頁' })).toBeDisabled()
})

test('訂單頁在前景每 5 秒更新；回到前景、網路恢復時立刻查詢；連續兩次失敗才顯示狀態可能不是最新', tc('TC-023-01'), async ({ mobile, sys }) => {
  test.setTimeout(90_000)
  const m = await sys.merchant({ products: [{ name: '便當', unitPrice: 90, available: 10 }] })
  const stu = await sys.student()
  await order(stu, m.id, [line(m.p('便當'))])
  const page = await mobile({ as: stu })
  const polls = record(page, isApi('/orders', 'GET'))
  await page.goto('/#/student/orders')
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(1)
  await sleep(11_500)
  const gaps = polls.slice(1).map((p, i) => p.t - polls[i].t)
  expect(polls.length, `11.5 秒內的查詢次數（間隔 ${gaps.join(', ')} ms）`).toBeGreaterThanOrEqual(3)
  for (const g of gaps) {
    expect(g).toBeGreaterThan(4000)
    expect(g).toBeLessThan(6500)
  }

  const immediately = async (label: string, trigger: () => Promise<void>) => {
    const lastPoll = polls[polls.length - 1].t
    await sleep(Math.max(0, lastPoll + 1500 - Date.now()))
    const n = polls.length
    const t = Date.now()
    await trigger()
    await expect.poll(() => polls.length, { timeout: 2000, message: `${label}後應立刻查詢` }).toBeGreaterThan(n)
    expect(polls[n].t - t, label).toBeLessThan(1500)
  }
  await immediately('回到前景', () => page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange'))))
  await immediately('網路恢復', async () => {
    await page.context().setOffline(true)
    await sleep(200)
    await page.context().setOffline(false)
  })

  const stale = page.getByText('連線中斷，狀態可能不是最新')
  let failed = 0
  await page.route(
    ORDERS,
    (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      failed++
      return route.abort('internetdisconnected')
    },
  )
  await expect.poll(() => failed, { timeout: 8000 }).toBeGreaterThanOrEqual(1)
  await sleep(300)
  await expect(stale, '只失敗一次不應顯示').toHaveCount(0)
  await expect.poll(() => failed, { timeout: 8000 }).toBeGreaterThanOrEqual(2)
  await expect(stale).toBeVisible()
  await page.unroute(ORDERS)
  await expect(stale).toBeHidden({ timeout: 8000 })
})

test('學生端在 360 px 寬度：登入、商家列表、菜單、購物車、我的訂單、訂單詳情都沒有橫向捲動', tc('TC-N04-01'), async ({ mobile, sys }) => {
  const m = await sys.merchant({
    name: '寬度測試商家名稱很長很長很長很長很長',
    location: '工程館一樓東側走廊盡頭右轉第三間'.repeat(3),
    pickupInstructions: '請到櫃台報取餐碼，'.repeat(8),
    products: [{ name: '超長商品名稱'.repeat(5), unitPrice: 9999, available: 9999 }],
  })
  const stu = await sys.student()
  await mobile().then(async (p) => {
    await p.goto('/#/login')
    await expectNoHorizontalOverflow(p, '登入')
  })
  const page = await mobile({ as: stu })
  await page.goto('/#/student')
  await expect(page.getByRole('heading', { name: '商家', exact: true })).toBeVisible()
  await expectNoHorizontalOverflow(page, '商家列表')
  await openMenu(page, m.id, m.name)
  await expectNoHorizontalOverflow(page, '菜單')
  await addToCart(page, m.products[0].name, 20)
  await openCart(page)
  await page.getByLabel(`${m.products[0].name} 備註`).fill('備註'.repeat(50))
  await expectNoHorizontalOverflow(page, '購物車')
  await submitButton(page).click()
  await waitOrderPage(page)
  await expect(page.getByLabel('取餐碼')).toBeVisible()
  await expectNoHorizontalOverflow(page, '訂單詳情')
  await page.goto('/#/student/orders')
  await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(1)
  await expectNoHorizontalOverflow(page, '我的訂單')
})

test('送單：伺服器回應前只顯示處理中，沒有成功導頁，購物車鎖定', tc('TC-N06-01'), async ({ mobile, sys }) => {
  const m = await sys.merchant({ products: [{ name: '便當', unitPrice: 90, available: 10 }] })
  const page = await mobile({ as: await sys.student() })
  await openMenu(page, m.id, m.name)
  await addToCart(page, '便當')
  await openCart(page)
  const h = await hold(page, isApi('/orders', 'POST'))
  await submitButton(page).click()
  await h.first
  await expect(page.getByText(LOADING)).toBeVisible()
  await expect(submitButton(page)).toBeDisabled()
  await expect(page.getByLabel('便當 數量')).toBeDisabled()
  await sleep(800)
  await expect(page).toHaveURL(/#\/student\/cart/)
  h.release()
  await waitOrderPage(page)
  await h.dispose()
})

test('瀏覽器時區與時鐘不同時，訂單時間仍以伺服器時間、台北時區顯示', tc('TC-DR-01'), async ({ mobile, sys }) => {
  const m = await sys.merchant({ products: [{ name: '便當', unitPrice: 90, available: 10 }] })
  const stu = await sys.student()
  const page = await mobile({ as: stu, timezoneId: 'America/New_York' })
  await page.clock.setFixedTime(new Date('2020-01-01T00:00:00Z'))
  await openMenu(page, m.id, m.name)
  await addToCart(page, '便當')
  await openCart(page)
  await submitButton(page).click()
  const id = await waitOrderPage(page)
  const o: StudentOrder = await studentOrder(stu, id)
  expect(Math.abs(Date.parse(o.createdAt) - Date.now()), '訂單時間應為伺服器時間').toBeLessThan(60_000)
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(o.createdAt))
      .map((p) => [p.type, p.value]),
  )
  const expected = `${parts.year}/${parts.month}/${parts.day} ${parts.hour}:${parts.minute}`
  await expect(page.getByText(expected)).toBeVisible()
})

test('學生送單後商家看板 10 秒內出現新訂單；商家接單後學生頁 10 秒內顯示製作中', tc('TC-023-02'), async ({ mobile, desk, sys }) => {
  const LIMIT = 10_000
  const m = await sys.merchant({ products: [{ name: '招牌飯', unitPrice: 95, available: 10 }] })
  const board = await desk({ as: m.api })
  await board.goto('/#/merchant')
  await expect(board.getByText('目前沒有符合條件的訂單')).toBeVisible()
  const page = await mobile({ as: await sys.student() })
  await openMenu(page, m.id, m.name)
  await addToCart(page, '招牌飯')
  await openCart(page)
  const created = page.waitForResponse((r) => new URL(r.url()).pathname === '/orders' && r.request().method() === 'POST')
  await submitButton(page).click()
  const res = await created
  const t0 = Date.now()
  expect(res.status()).toBe(201)
  const id = ((await res.json()) as { id: number }).id
  await orderRow(board, id).waitFor({ timeout: LIMIT + 5000 })
  const toMerchant = Date.now() - t0
  await waitOrderPage(page)
  await expect(page.getByTestId('order-status')).toHaveText('待商家確認')

  const accepted = board.waitForResponse((r) => new URL(r.url()).pathname === `/merchant/orders/${id}/accept`)
  await orderRow(board, id).getByRole('button', { name: '接單' }).click()
  expect((await accepted).status()).toBe(200)
  const t1 = Date.now()
  await expect(page.getByTestId('order-status')).toHaveText('製作中', { timeout: LIMIT + 5000 })
  const toStudent = Date.now() - t1
  sys.note('TC-023-02', `學生送單 → 商家看板 ${toMerchant} ms；商家接單 → 學生頁 ${toStudent} ms`)
  expect(toMerchant, '學生送單到商家看板出現').toBeLessThanOrEqual(LIMIT)
  expect(toStudent, '商家接單到學生頁顯示製作中').toBeLessThanOrEqual(LIMIT)
})
