import { test, expect } from '../fixtures'
import {
  addToCart,
  loginUI,
  merchantOrders,
  openCart,
  productRow,
  productsOf,
  provisionMerchant,
  seedMenu,
  uniq,
  watchResponse,
} from '../helpers'

test.use({ scenario: 's3-race' })

// 需求 §7-3：兩位學生同時搶最後 1 份，只有一位成功。
test('S3 兩位學生同時搶最後 1 份，只有一位成功', async ({ student, desk, shot, note }) => {
  const m = await provisionMerchant('s3')
  const merchant = await desk()
  await loginUI(merchant, m.email)
  await seedMenu(merchant.context().request, [{ name: '限量便當', unitPrice: 120, available: 5 }])

  // 商家用畫面把可用量改成 1
  await merchant.getByRole('link', { name: '商品', exact: true }).click()
  await productRow(merchant, '限量便當').getByRole('button', { name: '編輯' }).click()
  await merchant.getByLabel('編輯可用量').fill('1')
  await merchant.getByRole('button', { name: '儲存', exact: true }).click()
  await expect(productRow(merchant, '限量便當').locator('.products__stock span')).toHaveText('1')
  await shot(merchant, 'merchant-available-1')

  // 訂單頁保持開啟（不重新載入）
  await merchant.getByRole('link', { name: '訂單', exact: true }).click()
  await expect(merchant.getByText('目前沒有符合條件的訂單')).toBeVisible()

  const a = await student()
  const b = await student()
  const stamp = uniq()
  await Promise.all([loginUI(a, `s-s3a-${stamp}@campus.local`), loginUI(b, `s-s3b-${stamp}@campus.local`)])
  for (const p of [a, b]) {
    await addToCart(p, m.name, '限量便當')
    await openCart(p)
    await expect(p.getByRole('button', { name: '送出訂單', exact: true })).toBeEnabled()
  }
  await shot(a, 'student-a-ready-to-submit')
  await shot(b, 'student-b-ready-to-submit')

  // 兩邊幾乎同時按下送出
  const ra = watchResponse(a, (u, method) => u.pathname === '/orders' && method === 'POST')
  const rb = watchResponse(b, (u, method) => u.pathname === '/orders' && method === 'POST')
  await Promise.all([
    a.getByRole('button', { name: '送出訂單', exact: true }).click(),
    b.getByRole('button', { name: '送出訂單', exact: true }).click(),
  ])
  const [resA, resB] = await Promise.all([ra, rb])
  const statuses = [resA.res.status(), resB.res.status()].sort()
  expect(statuses, '應該一個 201（成立）、一個 409（可用量不足）').toEqual([201, 409])
  const [winner, loser] = resA.res.status() === 201 ? [a, b] : [b, a]
  const loserBody = (await (resA.res.status() === 201 ? resB : resA).res.json()) as { code: string; message: string }
  expect(loserBody.code).toBe('INSUFFICIENT_STOCK')

  await expect(winner).toHaveURL(/#\/student\/orders\/\d+/)
  await expect(winner.getByTestId('order-status')).toHaveText('待商家確認')
  await expect(loser.getByRole('alert').filter({ hasText: '可用量不足' }).first()).toBeVisible()
  await expect(loser).toHaveURL(/#\/student\/cart/)
  await shot(winner, 'student-winner-order')
  await shot(loser, 'student-loser-insufficient')

  // 商家看板只多一張待商家確認訂單（輪詢出現）；可用量 0；伺服器上也只有一張訂單
  await expect(merchant.getByRole('row').filter({ hasText: '待商家確認' })).toHaveCount(1, { timeout: 15_000 })
  await expect(merchant.getByRole('row').filter({ hasText: '限量便當 × 1' })).toHaveCount(1)
  await shot(merchant, 'merchant-one-new-order')
  const orders = await merchantOrders(merchant.context().request)
  expect(orders).toHaveLength(1)
  const [prod] = await productsOf(merchant.context().request)
  expect(prod.available).toBe(0)
  await merchant.getByRole('link', { name: '商品', exact: true }).click()
  await expect(productRow(merchant, '限量便當').locator('.products__stock span')).toHaveText('0')
  await expect(productRow(merchant, '限量便當').getByText('上架')).toBeVisible() // 可用量 0 不會自動下架
  await shot(merchant, 'merchant-available-0')

  note(`兩個 POST /orders 回應：${resA.res.status()} 與 ${resB.res.status()}（一個 201、一個 409 INSUFFICIENT_STOCK）；伺服器端訂單數 1，可用量 0`)
  note('NFR-002：同時送單沒有造成負的可用量或重複訂單；輸家頁面顯示伺服器訊息「可用量不足」')
})
