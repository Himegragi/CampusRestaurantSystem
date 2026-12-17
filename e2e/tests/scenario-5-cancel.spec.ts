import { test, expect } from '../fixtures'
import {
  addToCart,
  expectLoadingThenResult,
  loginUI,
  merchantOrders,
  openCart,
  orderRow,
  productRow,
  productsOf,
  provisionMerchant,
  seedMenu,
  uniq,
} from '../helpers'

test.use({ scenario: 's5-cancel' })

// 需求 §7-5：學生取消待商家確認的訂單後，可用量加回。
test('S5 學生取消待商家確認的訂單，可用量加回', async ({ student, desk, shot, note }) => {
  const m = await provisionMerchant('s5')
  const merchant = await desk()
  await loginUI(merchant, m.email)
  await seedMenu(merchant.context().request, [{ name: '滷肉飯', unitPrice: 60, available: 5 }])

  const stock = () => productRow(merchant, '滷肉飯').locator('.products__stock span')
  await merchant.getByRole('link', { name: '商品', exact: true }).click()
  await expect(stock()).toHaveText('5')
  await shot(merchant, 'merchant-available-before')

  const s = await student()
  await loginUI(s, `s-s5-${uniq()}@campus.local`)
  await addToCart(s, m.name, '滷肉飯', 2)
  await openCart(s)
  await s.getByRole('button', { name: '送出訂單', exact: true }).click()
  await expect(s).toHaveURL(/#\/student\/orders\/(\d+)/)
  const id = Number(/orders\/(\d+)/.exec(s.url())![1])
  await expect(s.getByTestId('order-status')).toHaveText('待商家確認')
  await shot(s, 'student-order-pending')

  // 商家商品頁（重新進入頁面讀最新資料）可用量 5 → 3
  await merchant.reload()
  await merchant.getByRole('link', { name: '商品', exact: true }).click()
  await expect(stock()).toHaveText('3')
  await shot(merchant, 'merchant-available-after-submit')

  // 學生取消
  await expectLoadingThenResult(
    s,
    (u, method) => u.pathname === `/orders/${id}/cancel` && method === 'POST',
    () => s.getByRole('button', { name: '取消訂單', exact: true }).click(),
    () => expect(s.getByText('訂單已取消')).toBeVisible(),
  )
  await expect(s.getByTestId('order-status')).toHaveText('已取消')
  await expect(s.getByRole('button', { name: '取消訂單', exact: true })).toHaveCount(0)
  await shot(s, 'student-order-cancelled')

  // 可用量加回為 5（只加回一次）
  await merchant.reload()
  await merchant.getByRole('link', { name: '商品', exact: true }).click()
  await expect(stock()).toHaveText('5')
  await shot(merchant, 'merchant-available-restored')
  expect((await productsOf(merchant.context().request))[0].available).toBe(5)
  const o = (await merchantOrders(merchant.context().request)).find((x) => x.id === id)
  expect(o?.status).toBe('CANCELLED')

  // 商家訂單頁（取消的訂單要勾選「已取消」才看得到）
  await merchant.getByRole('link', { name: '訂單', exact: true }).click()
  await merchant.getByLabel('已取消').check()
  await expect(orderRow(merchant, id)).toContainText('已取消')

  note('可用量 5 → 送單 2 份後 3 → 學生取消後 5；商家 API 確認訂單為 CANCELLED')
  note('NFR-006：取消訂單先顯示「處理中…」，伺服器回應後才顯示「訂單已取消」')
})
