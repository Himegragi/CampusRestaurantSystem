import { test, expect } from '../fixtures'
import { expectLoadingThenResult, expectNoHorizontalOverflow, loginUI, runInfo, uniq } from '../helpers'

test.use({ scenario: 's1-admin-merchant' })

// 需求 §7-1：管理員建立商家與商家帳號；商家登入，新增商品、設定可用量，開啟接單。桌面版。
test('S1 管理員建立商家與商家帳號，商家登入後新增商品並開啟接單', async ({ desk, shot, note }) => {
  const id = uniq()
  const merchantName = `E2E-S1-${id}`.slice(0, 30)
  const merchantEmail = `m-s1-${id}@campus.local`

  const admin = await desk()
  await loginUI(admin, runInfo().uiAdminEmail)
  await expect(admin.getByRole('heading', { name: '商家', exact: true })).toBeVisible()

  // 建立商家（NFR-006：先看到處理中，再看到成功）
  await admin.getByLabel('名稱', { exact: true }).fill(merchantName)
  await admin.getByLabel('位置', { exact: true }).fill('第二餐廳 1F')
  await admin.getByLabel('取餐說明', { exact: true }).fill('到櫃台報取餐碼')
  await expectLoadingThenResult(
    admin,
    (u, m) => u.pathname === '/admin/merchants' && m === 'POST',
    () => admin.getByRole('button', { name: '新增商家', exact: true }).click(),
    admin.getByText('已新增商家'),
  )
  const row = admin.getByRole('row').filter({ hasText: merchantName })
  await expect(row).toBeVisible()
  await expect(row.getByText('暫停接單')).toBeVisible() // FR-004：新商家預設暫停接單
  await shot(admin, 'admin-merchant-created')
  await expectNoHorizontalOverflow(admin)

  // 建立商家帳號
  await admin.getByRole('link', { name: '帳號', exact: true }).click()
  await admin.getByLabel('電子郵件', { exact: true }).fill(merchantEmail)
  await admin.getByLabel('所屬商家').selectOption({ label: merchantName })
  await expectLoadingThenResult(
    admin,
    (u, m) => u.pathname === '/admin/accounts' && m === 'POST',
    () => admin.getByRole('button', { name: '新增帳號', exact: true }).click(),
    admin.getByText('已新增帳號'),
  )
  await expect(admin.getByRole('row').filter({ hasText: merchantEmail })).toBeVisible()
  await shot(admin, 'admin-account-created')
  await expectNoHorizontalOverflow(admin)

  // 商家用新帳號登入（另一個 context）
  const merchant = await desk()
  await loginUI(merchant, merchantEmail)
  await expect(merchant).toHaveURL(/#\/merchant$/)
  await expect(merchant.getByRole('heading', { name: '訂單' })).toBeVisible()

  await shot(merchant, 'merchant-order-board')
  await expectNoHorizontalOverflow(merchant)

  // 新增兩項商品並設定可用量
  await merchant.getByRole('link', { name: '商品', exact: true }).click()
  await expect(merchant.getByText('還沒有商品')).toBeVisible()
  const products = [
    { name: '招牌雞腿飯', price: '95', stock: '10' },
    { name: '紅茶', price: '20', stock: '30' },
  ]
  for (const p of products) {
    await merchant.getByLabel('名稱', { exact: true }).fill(p.name)
    await merchant.getByLabel('單價', { exact: true }).fill(p.price)
    await merchant.getByLabel('可用量', { exact: true }).fill(p.stock)
    await merchant.getByRole('button', { name: '新增', exact: true }).click()
    await expect(merchant.getByRole('row').filter({ hasText: p.name })).toBeVisible()
  }
  await expect(merchant.getByRole('row').filter({ hasText: '招牌雞腿飯' })).toContainText('NT$ 95')
  await expect(merchant.getByRole('row').filter({ hasText: '招牌雞腿飯' }).locator('.products__stock span')).toHaveText('10')
  await shot(merchant, 'merchant-products')
  await expectNoHorizontalOverflow(merchant)

  // 開啟接單
  await merchant.getByRole('link', { name: '商家設定', exact: true }).click()
  const sw = merchant.getByRole('switch', { name: '接單開關' })
  await expect(sw).toHaveAttribute('aria-checked', 'false')
  await expectLoadingThenResult(
    merchant,
    (u, m) => u.pathname === '/merchant/accepting' && m === 'PATCH',
    () => sw.click(),
    merchant.getByText('已開始接單'),
  )
  await expect(sw).toHaveAttribute('aria-checked', 'true')
  await expect(merchant.getByText('接單中', { exact: true })).toBeVisible()
  await shot(merchant, 'merchant-accepting-on')
  await expectNoHorizontalOverflow(merchant)

  // 管理端的列表也反映「接單中」
  await admin.getByRole('link', { name: '商家', exact: true }).click()
  await expect(admin.getByRole('row').filter({ hasText: merchantName }).getByText('接單中')).toBeVisible()
  await shot(admin, 'admin-merchant-list-accepting')
  await expectNoHorizontalOverflow(admin)

  note('NFR-006：建立商家、建立帳號、切換接單開關都先顯示「處理中…」，且請求攔截期間未顯示成功，伺服器回應後才顯示成功')
  note('桌面 1024x768 Chromium；Chrome 與 Edge 皆為 Chromium 引擎，這次只以 Chromium 執行')
  note(`商家 ${merchantName}（${merchantEmail}）`)
})
