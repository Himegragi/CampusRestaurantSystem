import type { Page } from '@playwright/test'
import { sleep } from '../../lib/env'
import { expect, tc, test } from '../../lib/fixtures'
import { driveTo, line, merchantOrders, order, productsOf, studentCancel, studentOrder } from '../../lib/orders'
import { DEFAULT_MERCHANT_STATUSES } from '../../lib/model'
import { expectNoHorizontalOverflow, hold, isApi, merchantVisibleText, orderRow, record } from '../../lib/ui'

const LOADING = '處理中…'
const productForm = (page: Page) => page.locator('form').filter({ has: page.getByRole('heading', { name: '新增商品' }) })
const dialog = (page: Page) => page.getByRole('dialog')

// ---------------- 商品 ----------------

test('商品單價 0、10000、1.5 與名稱空白、51 字在前端擋下，不送請求', tc('TC-007-01', 'TC-007-02'), async ({ desk, sys }) => {
  const m = await sys.merchant({ accepting: false })
  const page = await desk({ as: m.api })
  await page.goto('/#/merchant/products')
  const form = productForm(page)
  const posts = record(page, isApi('/merchant/products', 'POST'))
  const fill = async (name: string, price: string) => {
    await form.getByLabel('名稱', { exact: true }).fill(name)
    await form.getByLabel('單價').fill(price)
    await form.getByLabel('可用量').fill('1')
    await form.getByRole('button', { name: '新增' }).click()
  }
  for (const price of ['0', '10000', '1.5']) {
    await fill('測試品', price)
    await expect(form.getByRole('alert').filter({ hasText: '單價必須是 1～9999 的整數' }), `單價 ${price}`).toBeVisible()
  }
  await fill('名'.repeat(51), '10')
  await expect(form.getByRole('alert').filter({ hasText: '商品名稱不可超過 50 字' })).toBeVisible()
  await fill('  ', '10')
  await expect(form.getByRole('alert').filter({ hasText: '商品名稱不可空白' })).toBeVisible()
  expect(posts).toEqual([])
  await fill('一元商品', '1')
  await expect(form.getByText('已新增商品')).toBeVisible()
  expect(posts).toHaveLength(1)
  expect(posts[0].req.postDataJSON()).toEqual({ name: '一元商品', unitPrice: 1, available: 1, listed: true })
})

test('新增與內嵌編輯商品都先顯示處理中再顯示結果；編輯只送有變的欄位', tc('TC-007-05', 'TC-N06-01'), async ({ desk, sys }) => {
  const m = await sys.merchant({ accepting: false, products: [{ name: '原品名', unitPrice: 50, available: 5 }] })
  const page = await desk({ as: m.api })
  await page.goto('/#/merchant/products')
  const form = productForm(page)
  await form.getByLabel('名稱', { exact: true }).fill('新品')
  await form.getByLabel('單價').fill('30')
  await form.getByLabel('可用量').fill('3')
  const h1 = await hold(page, isApi('/merchant/products', 'POST'))
  await form.getByRole('button', { name: '新增' }).click()
  await h1.first
  await expect(form.getByText(LOADING)).toBeVisible()
  await expect(page.getByText('已新增商品')).toHaveCount(0)
  h1.release()
  await expect(form.getByText('已新增商品')).toBeVisible()
  await h1.dispose()

  await page.getByRole('row').filter({ hasText: '原品名' }).getByRole('button', { name: '編輯' }).click()
  await page.getByLabel('編輯單價').fill('65')
  const p = m.p('原品名')
  const h2 = await hold(page, isApi(`/merchant/products/${p.id}`, 'PATCH'))
  await page.getByRole('button', { name: '儲存' }).click()
  expect((await h2.first).postDataJSON()).toEqual({ unitPrice: 65 })
  await expect(page.getByText(LOADING)).toBeVisible()
  h2.release()
  await expect(page.getByRole('row').filter({ hasText: '原品名' })).toContainText('NT$ 65')
  await h2.dispose()
  expect((await productsOf(m.api)).find((x) => x.id === p.id)).toEqual({ ...p, unitPrice: 65 })
})

test('可用量歸零後商品頁仍顯示上架', tc('TC-009-04'), async ({ desk, sys }) => {
  const m = await sys.merchant({ products: [{ name: '最後一份', unitPrice: 60, available: 1 }] })
  await order(await sys.student(), m.id, [line(m.p('最後一份'))])
  const page = await desk({ as: m.api })
  await page.goto('/#/merchant/products')
  const row = page.getByRole('row').filter({ hasText: '最後一份' })
  await expect(row.getByText('上架', { exact: true })).toBeVisible()
  await expect(row.getByText('可用量 0')).toBeVisible()
})

// ---------------- 接單開關 ----------------

test('接單開關：伺服器回應後才切換並顯示結果；斷線或逾時顯示「連線中斷，結果未確認」且不切換', tc('TC-005-01', 'TC-N06-01'), async ({ desk, sys }) => {
  test.setTimeout(60_000)
  const m = await sys.merchant({ accepting: false })
  const page = await desk({ as: m.api })
  await page.goto('/#/merchant/settings')
  const sw = page.getByRole('switch', { name: '接單開關' })
  await expect(sw).toHaveAttribute('aria-checked', 'false')
  const h = await hold(page, isApi('/merchant/accepting', 'PATCH'))
  await sw.click()
  await h.first
  await expect(page.getByText(LOADING)).toBeVisible()
  await expect(sw).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByText('暫停接單', { exact: true })).toBeVisible()
  h.release()
  await expect(page.getByText('已開始接單')).toBeVisible()
  await expect(sw).toHaveAttribute('aria-checked', 'true')
  await h.dispose()
  expect((await m.api.get('/merchant/me')).body.accepting).toBe(true)

  // 斷線：請求沒有送到伺服器
  const offline = (u: URL) => u.pathname === '/merchant/accepting'
  await page.route(offline, (route) => route.abort('internetdisconnected'))
  await sw.click()
  await expect(page.getByText('連線中斷，結果未確認')).toBeVisible()
  await expect(sw).toHaveAttribute('aria-checked', 'true')
  await page.unroute(offline)

  // 逾時：請求卡住超過用戶端的 10 秒期限，之後也不送到伺服器
  await page.route(offline, async (route) => {
    await sleep(12_000)
    await route.abort().catch(() => undefined)
  })
  await sw.click()
  await expect(page.getByText(LOADING)).toBeVisible()
  await expect(page.getByText('連線中斷，結果未確認')).toBeVisible({ timeout: 13_000 })
  await expect(sw).toHaveAttribute('aria-checked', 'true')
  await page.unroute(offline)
  expect((await m.api.get('/merchant/me')).body.accepting).toBe(true)
})

// ---------------- 訂單 ----------------

test('商家操作時訂單已被學生取消：顯示「訂單狀態已改變」並立刻重新查詢', tc('TC-016-03'), async ({ desk, sys }) => {
  const m = await sys.merchant({ products: [{ name: '便當', unitPrice: 90, available: 10 }] })
  const stu = await sys.student()
  const o = await order(stu, m.id, [line(m.p('便當'))])
  const snapshot = await merchantOrders(m.api, DEFAULT_MERCHANT_STATUSES)
  const page = await desk({ as: m.api })
  let stale = true
  await page.route(
    (u) => u.pathname === '/merchant/orders',
    (route) => (stale && route.request().method() === 'GET' ? route.fulfill({ json: snapshot }) : route.fallback()),
  )
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === `/merchant/orders/${o.id}/accept`) stale = false
  })
  await page.goto('/#/merchant')
  await expect(orderRow(page, o.id)).toContainText('待商家確認')
  expect((await studentCancel(stu, o.id, 'PENDING_ACCEPTANCE')).status).toBe(200)
  await orderRow(page, o.id).getByRole('button', { name: '接單' }).click()
  await expect(page.getByRole('alert').filter({ hasText: '訂單狀態已改變' })).toBeVisible()
  await expect(orderRow(page, o.id), '重新查詢後已取消的訂單不在預設清單').toHaveCount(0, { timeout: 3000 })
  expect((await studentOrder(stu, o.id)).status).toBe('CANCELLED')
})

test('拒單與商家取消沒填原因時在前端擋下，不送請求；填原因後送出並記錄原因', tc('TC-017-02'), async ({ desk, sys }) => {
  const m = await sys.merchant({ products: [{ name: '便當', unitPrice: 90, available: 10 }] })
  const stu = await sys.student()
  const o1 = await order(stu, m.id, [line(m.p('便當'))])
  const o2 = await order(stu, m.id, [line(m.p('便當'))])
  await driveTo('PREPARING', o2, stu, m.api)
  const page = await desk({ as: m.api })
  const posts = record(page, (_u, method) => method === 'POST')
  await page.goto('/#/merchant')
  for (const [o, button, confirm, reason] of [
    [o1, '拒單', '確認拒單', '今天食材不足'],
    [o2, '取消', '確認取消', '設備故障'],
  ] as const) {
    await orderRow(page, o.id).getByRole('button', { name: button }).click()
    await expect(dialog(page)).toBeVisible()
    await dialog(page).getByRole('button', { name: confirm }).click()
    await expect(dialog(page).getByRole('alert').filter({ hasText: '原因必填，長度 1～100 字' })).toBeVisible()
    await dialog(page).getByLabel('原因（1～100 字）').fill('   ')
    await dialog(page).getByRole('button', { name: confirm }).click()
    await expect(dialog(page).getByRole('alert').filter({ hasText: '原因必填，長度 1～100 字' })).toBeVisible()
    expect(posts, `${button}沒填原因不應送出請求`).toHaveLength(o === o1 ? 0 : 1)
    await dialog(page).getByLabel('原因（1～100 字）').fill(reason)
    await dialog(page).getByRole('button', { name: confirm }).click()
    await expect(dialog(page)).toHaveCount(0)
    const after = await studentOrder(stu, o.id)
    expect(after.status).toBe('CANCELLED')
    expect(after.cancelReason).toBe(reason)
  }
  expect(posts.map((p) => p.req.postDataJSON().reason)).toEqual(['今天食材不足', '設備故障'])
})

test('完成：取餐碼格式錯誤在前端擋下；取餐碼錯誤顯示伺服器訊息並保留對話框；正確則完成', tc('TC-019-01'), async ({ desk, sys }) => {
  const m = await sys.merchant({ products: [{ name: '便當', unitPrice: 90, available: 10 }] })
  const stu = await sys.student()
  const o = await order(stu, m.id, [line(m.p('便當'))])
  await driveTo('READY_FOR_PICKUP', o, stu, m.api)
  const page = await desk({ as: m.api })
  await page.goto('/#/merchant')
  await orderRow(page, o.id).getByRole('button', { name: '完成' }).click()
  const input = dialog(page).getByLabel('取餐碼（4 位數字，請向學生確認）')
  const posts = record(page, (_u, method) => method === 'POST')
  await input.fill('12a')
  await dialog(page).getByRole('button', { name: '確認完成' }).click()
  await expect(dialog(page).getByText('取餐碼必須是 4 位數字')).toBeVisible()
  expect(posts).toEqual([])
  const wrong = String((Number(o.pickupCode) + 1) % 10000).padStart(4, '0')
  await input.fill(wrong)
  const resp = page.waitForResponse((r) => new URL(r.url()).pathname === `/merchant/orders/${o.id}/complete`)
  await dialog(page).getByRole('button', { name: '確認完成' }).click()
  const r = await resp
  expect(r.status()).toBe(422)
  const body = (await r.json()) as { message: string }
  await expect(dialog(page).getByRole('alert').filter({ hasText: body.message })).toBeVisible()
  await expect(dialog(page)).toBeVisible()
  expect((await studentOrder(stu, o.id)).status).toBe('READY_FOR_PICKUP')
  await input.fill(o.pickupCode)
  await dialog(page).getByRole('button', { name: '確認完成' }).click()
  await expect(dialog(page)).toHaveCount(0)
  expect((await studentOrder(stu, o.id)).status).toBe('COMPLETED')
})

test('商家訂單頁顯示訂單內容但沒有取餐碼；備註與原因含標籤時照原字顯示', tc('TC-019-02', 'TC-N01-01'), async ({ desk, sys }) => {
  const NOTE = '<img src=x onerror=alert(1)>不要蔥'
  const REASON = '<script>alert(2)</script>沒料了'
  const m = await sys.merchant({ products: [{ name: '便當', unitPrice: 90, available: 10 }] })
  const stu = await sys.student()
  const o1 = await order(stu, m.id, [line(m.p('便當'), 2, NOTE)])
  const o2 = await order(stu, m.id, [line(m.p('便當'))])
  await m.api.post(`/merchant/orders/${o2.id}/reject`, { expectedStatus: 'PENDING_ACCEPTANCE', reason: REASON })
  const page = await desk({ as: m.api })
  await page.goto('/#/merchant')
  const row1 = orderRow(page, o1.id)
  await expect(row1).toContainText('便當 × 2')
  await expect(row1.getByText(`備註：${NOTE}`)).toBeVisible()
  await page.getByLabel('已取消').check()
  await expect(orderRow(page, o2.id).getByText(REASON)).toBeVisible()
  const text = await merchantVisibleText(page)
  for (const code of [o1.pickupCode, o2.pickupCode]) expect(text, '商家畫面不應出現取餐碼').not.toContain(code)
  expect(await page.locator('main img, main script').count(), '使用者輸入不應變成 HTML 元素').toBe(0)
})

test('預設顯示三個進行中狀態；切換篩選後 status 參數改變並重新查詢', tc('TC-021-02'), async ({ desk, sys }) => {
  const m = await sys.merchant({ products: [{ name: '便當', unitPrice: 90, available: 10 }] })
  const stu = await sys.student()
  const pending = await order(stu, m.id, [line(m.p('便當'))])
  const done = await order(stu, m.id, [line(m.p('便當'))])
  await driveTo('COMPLETED', done, stu, m.api)
  const page = await desk({ as: m.api })
  await page.goto('/#/merchant')
  for (const label of ['待商家確認', '製作中', '可取餐']) await expect(page.getByLabel(label, { exact: true })).toBeChecked()
  for (const label of ['已完成', '已取消', '未取']) await expect(page.getByLabel(label, { exact: true })).not.toBeChecked()
  await expect(orderRow(page, pending.id)).toBeVisible()
  await expect(orderRow(page, done.id)).toHaveCount(0)
  const gets = record(page, isApi('/merchant/orders', 'GET'))
  await page.getByLabel('已完成', { exact: true }).check()
  await expect(orderRow(page, done.id)).toBeVisible()
  expect(gets.some((g) => new URL(g.req.url()).searchParams.getAll('status').includes('COMPLETED'))).toBe(true)
  await page.getByLabel('待商家確認', { exact: true }).uncheck()
  await expect(orderRow(page, pending.id)).toHaveCount(0)
  const last = new URL(gets[gets.length - 1].req.url()).searchParams.getAll('status')
  expect(last).not.toContain('PENDING_ACCEPTANCE')
})

test('商家訂單頁不重新載入，輪詢後出現新訂單', tc('TC-023-01'), async ({ desk, sys }) => {
  const m = await sys.merchant({ products: [{ name: '便當', unitPrice: 90, available: 10 }] })
  const page = await desk({ as: m.api })
  await page.goto('/#/merchant')
  await expect(page.getByText('目前沒有符合條件的訂單')).toBeVisible()
  const o = await order(await sys.student(), m.id, [line(m.p('便當'))])
  await expect(orderRow(page, o.id)).toBeVisible({ timeout: 7000 })
})

test('接單、備妥、完成、拒單、商家取消：都先顯示處理中，伺服器回應後才顯示結果', tc('TC-N06-01'), async ({ desk, sys }) => {
  const m = await sys.merchant({ products: [{ name: '便當', unitPrice: 90, available: 10 }] })
  const stu = await sys.student()
  const a = await order(stu, m.id, [line(m.p('便當'))])
  const b = await order(stu, m.id, [line(m.p('便當'))])
  const c = await order(stu, m.id, [line(m.p('便當'))])
  await driveTo('PREPARING', c, stu, m.api)
  const page = await desk({ as: m.api })
  await page.goto('/#/merchant')
  const step = async (id: number, action: string, click: () => Promise<void>) => {
    const h = await hold(page, isApi(`/merchant/orders/${id}/${action}`, 'POST'))
    await click()
    await h.first
    await expect(page.getByText(LOADING), action).toBeVisible()
    await expect(page.getByText(`訂單 #${id} 已更新`), `${action} 伺服器回應前不應顯示成功`).toHaveCount(0)
    h.release()
    await expect(page.getByText(`訂單 #${id} 已更新`), action).toBeVisible()
    await h.dispose()
  }
  const withDialog = (id: number, button: string, confirm: string, value: string) => async () => {
    await orderRow(page, id).getByRole('button', { name: button }).click()
    await dialog(page).getByRole('textbox').fill(value)
    await dialog(page).getByRole('button', { name: confirm }).click()
  }
  await step(a.id, 'accept', () => orderRow(page, a.id).getByRole('button', { name: '接單' }).click())
  await expect(orderRow(page, a.id)).toContainText('製作中')
  await step(a.id, 'ready', () => orderRow(page, a.id).getByRole('button', { name: '備妥' }).click())
  await expect(orderRow(page, a.id)).toContainText('可取餐')
  await step(a.id, 'complete', withDialog(a.id, '完成', '確認完成', a.pickupCode))
  await step(b.id, 'reject', withDialog(b.id, '拒單', '確認拒單', '今天公休'))
  await step(c.id, 'cancel', withDialog(c.id, '取消', '確認取消', '設備故障'))
  const statuses = await Promise.all([a, b, c].map(async (o) => (await studentOrder(stu, o.id)).status))
  expect(statuses).toEqual(['COMPLETED', 'CANCELLED', 'CANCELLED'])
})

test('商家端在 1024 px 寬度：訂單、商品、商家設定頁都沒有橫向捲動', tc('TC-N04-01'), async ({ desk, sys }) => {
  const m = await sys.merchant({
    name: '寬'.repeat(30),
    location: '工程館一樓東側'.repeat(14).slice(0, 100),
    pickupInstructions: '請到櫃台報取餐碼'.repeat(12).slice(0, 100),
    products: [{ name: '超長商品名稱'.repeat(9).slice(0, 50), unitPrice: 9999, available: 9999 }],
  })
  const stu = await sys.student()
  const p = m.products[0]
  const lines = Array.from({ length: 5 }, () => line(p, 20, '備註很長'.repeat(25)))
  const o1 = await order(stu, m.id, lines)
  const o2 = await order(stu, m.id, lines)
  await driveTo('READY_FOR_PICKUP', o2, stu, m.api)
  const page = await desk({ as: m.api })
  await page.goto('/#/merchant')
  await expect(orderRow(page, o1.id)).toBeVisible()
  await expectNoHorizontalOverflow(page, '商家訂單頁')
  await page.goto('/#/merchant/products')
  await expect(page.getByRole('row').nth(1)).toBeVisible()
  await expectNoHorizontalOverflow(page, '商品頁')
  await page.getByRole('row').nth(1).getByRole('button', { name: '編輯' }).click()
  await expectNoHorizontalOverflow(page, '商品內嵌編輯')
  await page.goto('/#/merchant/settings')
  await expect(page.getByRole('switch', { name: '接單開關' })).toBeVisible()
  await expectNoHorizontalOverflow(page, '商家設定頁')
})
