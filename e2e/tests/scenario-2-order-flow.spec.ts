import { test, expect } from '../fixtures'
import {
  addToCart,
  expectLoadingThenResult,
  expectNoHorizontalOverflow,
  loginUI,
  merchantOrders,
  merchantVisibleText,
  openCart,
  orderRow,
  provisionMerchant,
  seedMenu,
  watchResponse,
} from '../helpers'

test.use({ scenario: 's2-order-flow' })

const XSS = '<script>alert(1)</script>' + 'a'.repeat(75)
const LIMIT_MS = 10_000

// 需求 §7-2：學生下單、商家 10 秒內看到、接單、備妥、核對取餐碼完成；並量測 FR-023 兩個方向。
test('S2 學生下單到商家完成取餐的完整流程（FR-023 ≤ 10 秒）', async ({ student, desk, shot, note, timing }) => {
  const m = await provisionMerchant('s2')
  const merchant = await desk()
  await loginUI(merchant, m.email)
  await seedMenu(merchant.context().request, [
    { name: '招牌雞腿飯', unitPrice: 95, available: 10 },
    { name: '紅茶', unitPrice: 20, available: 20 },
  ])
  // 商家訂單頁保持開啟、之後完全不重新載入：新訂單只能靠頁面自己的輪詢出現
  await merchant.goto('/#/merchant')
  await expect(merchant.getByText('目前沒有符合條件的訂單')).toBeVisible()

  const s = await student()
  await loginUI(s, `s-s2-${Date.now().toString(36)}@campus.local`)
  await expect(s.getByRole('heading', { name: '商家' })).toBeVisible()
  await addToCart(s, m.name, '招牌雞腿飯', 2)
  await shot(s, 'student-menu-added')
  await s.getByRole('link', { name: '前往購物車', exact: true }).click()
  await expect(s.getByRole('heading', { name: '購物車', exact: true })).toBeVisible()
  await expect(s.getByTestId('cart-total')).toHaveText('NT$ 190')
  // NFR-001：備註含 <script>，兩端都應該是純文字
  await s.getByLabel('招牌雞腿飯 備註').fill(XSS)
  await expectNoHorizontalOverflow(s)
  await shot(s, 'student-cart')

  // 送單：NFR-006 先看到處理中；t0 取自 POST /orders 的 201 回應
  const created = watchResponse(s, (u, method) => u.pathname === '/orders' && method === 'POST')
  await expectLoadingThenResult(
    s,
    (u, method) => u.pathname === '/orders' && method === 'POST',
    () => s.getByRole('button', { name: '送出訂單', exact: true }).click(),
    /#\/student\/orders\/\d+/,
  )
  const { t: tSubmit, res: createdRes } = await created
  expect(createdRes.status()).toBe(201)
  const order = (await createdRes.json()) as { id: number; pickupCode: string }
  const id = order.id
  await expect(s.getByTestId('order-status')).toHaveText('待商家確認')
  // 取餐碼：學生的訂單詳情畫面讀得到
  const code = (await s.getByLabel('取餐碼').textContent())?.trim() ?? ''
  expect(code).toMatch(/^\d{4}$/)
  await expect(s.getByText(`備註：${XSS}`)).toBeVisible()
  await expectNoHorizontalOverflow(s)
  await shot(s, 'student-order-pending')

  // (a) 學生送單 → 商家看板出現新訂單（不重新載入）
  const row = orderRow(merchant, id)
  await row.waitFor({ state: 'visible', timeout: LIMIT_MS + 5000 })
  const toMerchant = Date.now() - tSubmit
  timing('FR-023a 學生送單(201) → 商家看板出現新訂單', toMerchant)
  expect(toMerchant, `商家看板 ${toMerchant} ms 才出現新訂單`).toBeLessThanOrEqual(LIMIT_MS)
  await expect(row).toContainText('待商家確認')
  await expect(row).toContainText(`備註：${XSS}`) // NFR-001：商家端同樣是純文字
  await expect(row).toContainText('招牌雞腿飯 × 2')
  expect(await merchantVisibleText(merchant), 'FR-019：商家畫面不得出現取餐碼').not.toContain(code)
  await shot(merchant, 'merchant-new-order')
  await expectNoHorizontalOverflow(merchant)

  // (b) 商家接單(200) → 學生頁（一直開著、不重新載入）顯示製作中
  const isAccept = (u: URL, method: string) => u.pathname === `/merchant/orders/${id}/accept` && method === 'POST'
  const accepted = watchResponse(merchant, isAccept)
  await expectLoadingThenResult(
    merchant,
    isAccept,
    () => row.getByRole('button', { name: '接單', exact: true }).click(),
    merchant.getByText(`訂單 #${id} 已更新`),
  )
  const { t: tAccept, res: acceptRes } = await accepted
  expect(acceptRes.status()).toBe(200)
  await expect(s.getByTestId('order-status')).toHaveText('製作中', { timeout: LIMIT_MS + 5000 })
  const toStudent = Date.now() - tAccept
  timing('FR-023b 商家接單(200) → 學生訂單頁顯示製作中', toStudent)
  expect(toStudent, `學生頁 ${toStudent} ms 才顯示製作中`).toBeLessThanOrEqual(LIMIT_MS)
  await expect(merchant.getByText(`訂單 #${id} 已更新`)).toBeVisible()
  await expect(row).toContainText('製作中')
  await shot(s, 'student-order-preparing')

  // 備妥
  await expectLoadingThenResult(
    merchant,
    (u, method) => u.pathname === `/merchant/orders/${id}/ready` && method === 'POST',
    () => row.getByRole('button', { name: '備妥', exact: true }).click(),
    merchant.getByText(`訂單 #${id} 已更新`),
  )
  await expect(row).toContainText('可取餐')
  await expect(s.getByTestId('order-status')).toHaveText('可取餐', { timeout: LIMIT_MS + 5000 })
  expect(await merchantVisibleText(merchant), 'FR-019：商家畫面不得出現取餐碼').not.toContain(code)
  await shot(s, 'student-order-ready')

  // 先輸入錯誤取餐碼：顯示錯誤、狀態不變
  const wrong = code === '0000' ? '1111' : '0000'
  await row.getByRole('button', { name: '完成', exact: true }).click()
  const dialog = merchant.getByRole('dialog')
  await dialog.getByLabel(/取餐碼/).fill(wrong)
  await dialog.getByRole('button', { name: '確認完成' }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.getByRole('alert')).not.toContainText(code)
  await shot(merchant, 'merchant-wrong-code')
  await dialog.getByRole('button', { name: '返回' }).click()
  await expect(row).toContainText('可取餐')
  const stillReady = (await merchantOrders(merchant.context().request)).find((o) => o.id === id)
  expect(stillReady?.status).toBe('READY_FOR_PICKUP')
  await expect(s.getByTestId('order-status')).toHaveText('可取餐')

  // 正確取餐碼（學生口述給商家）→ 完成
  await row.getByRole('button', { name: '完成', exact: true }).click()
  await merchant.getByRole('dialog').getByLabel(/取餐碼/).fill(code)
  await merchant.getByRole('dialog').getByRole('button', { name: '確認完成' }).click()
  await expect(merchant.getByText(`訂單 #${id} 已更新`)).toBeVisible()
  await expect(orderRow(merchant, id)).toHaveCount(0) // 預設篩選不含已完成
  await shot(merchant, 'merchant-completed')
  await expect(s.getByTestId('order-status')).toHaveText('已完成', { timeout: LIMIT_MS + 5000 })
  await shot(s, 'student-order-completed')
  const done = (await merchantOrders(merchant.context().request)).find((o) => o.id === id)
  expect(done?.status).toBe('COMPLETED')
  expect(JSON.stringify(done)).not.toContain(code) // FR-019：API 也沒有取餐碼
  expect(done).not.toHaveProperty('pickupCode')

  note('FR-019：商家看板（待商家確認、製作中、可取餐三個階段）去除時間／金額／編號後的文字都不含取餐碼，商家 API 回應也沒有 pickupCode 欄位')
  note('NFR-001：含 <script>alert(1)</script> 的長備註 在學生訂單頁與商家看板都以純文字顯示，沒有任何 dialog 事件')
  note('NFR-004：學生端 360 px 寬，購物車與訂單頁沒有橫向捲動，1024 px 寬的商家看板顯示長備註時也沒有橫向捲動')
  note('NFR-006：送單、接單與備妥都先顯示「處理中…」，伺服器回應後才進入成功狀態；錯誤取餐碼顯示伺服器訊息且狀態不變')
})
