import type { Page } from '@playwright/test'
import { newEmail, uniq } from '../../lib/env'
import { expect, tc, test } from '../../lib/fixtures'
import type { Product } from '../../lib/model'
import { line, order } from '../../lib/orders'
import { expectNoHorizontalOverflow, hold, isApi, record, uiLogin } from '../../lib/ui'

const LOADING = '處理中…'
const createForm = (page: Page) => page.locator('form').filter({ has: page.getByRole('heading', { name: '新增商家' }) })

test('管理員新增商家：只送有填的欄位，先顯示處理中，之後列表顯示暫停接單', tc('TC-004-01', 'TC-N06-01'), async ({ desk, sys }) => {
  const page = await desk({ as: await sys.admin() })
  await page.goto('/#/admin')
  await expect(page.getByRole('heading', { name: '商家', exact: true })).toBeVisible()
  const form = createForm(page)
  const name = `畫面新增${uniq()}`
  await form.getByLabel('名稱').fill(name)
  await form.getByLabel('位置').fill('管理大樓 2F')
  const h = await hold(page, isApi('/admin/merchants', 'POST'))
  await form.getByRole('button', { name: '新增商家' }).click()
  const req = await h.first
  expect(req.postDataJSON()).toEqual({ name, location: '管理大樓 2F' })
  await expect(form.getByText(LOADING)).toBeVisible()
  await expect(page.getByText('已新增商家')).toHaveCount(0)
  h.release()
  await expect(form.getByText('已新增商家')).toBeVisible()
  const row = page.getByRole('row').filter({ hasText: name })
  await expect(row).toContainText('暫停接單')
  await expect(row).toContainText('管理大樓 2F')
  await h.dispose()
})

test('商家名稱空白或 31 字、位置 101 字在前端擋下，不送請求', tc('TC-004-02'), async ({ desk, sys }) => {
  const page = await desk({ as: await sys.admin() })
  await page.goto('/#/admin')
  const form = createForm(page)
  const posts = record(page, isApi('/admin/merchants', 'POST'))
  const submit = () => form.getByRole('button', { name: '新增商家' }).click()
  await form.getByLabel('名稱').fill('名'.repeat(31))
  await submit()
  await expect(form.getByRole('alert').filter({ hasText: '商家名稱不可超過 30 字' })).toBeVisible()
  await form.getByLabel('名稱').fill('   ')
  await submit()
  await expect(form.getByRole('alert').filter({ hasText: '商家名稱不可空白' })).toBeVisible()
  await form.getByLabel('名稱').fill('合法名稱')
  await form.getByLabel('位置').fill('位'.repeat(101))
  await submit()
  await expect(form.getByRole('alert').filter({ hasText: '位置不可超過 100 字' })).toBeVisible()
  expect(posts).toEqual([])
})

test('編輯商家會載入目前的值，只送有變的欄位', tc('TC-004-03'), async ({ desk, sys }) => {
  const admin = await sys.admin()
  const name = `待編輯${uniq()}`
  const id = (await admin.post('/admin/merchants', { name, location: '舊位置', pickupInstructions: '舊說明' })).body.merchantId as number
  const page = await desk({ as: admin })
  await page.goto('/#/admin')
  await page.getByRole('button', { name: `編輯 ${name}` }).click()
  const form = page.locator('form').filter({ has: page.getByRole('heading', { name: `編輯商家 #${id}` }) })
  await expect(form.getByLabel('名稱')).toHaveValue(name)
  await expect(form.getByLabel('位置')).toHaveValue('舊位置')
  await expect(form.getByLabel('取餐說明')).toHaveValue('舊說明')
  await form.getByLabel('位置').fill('新位置')
  const req = page.waitForRequest((r) => r.method() === 'PATCH' && new URL(r.url()).pathname === `/admin/merchants/${id}`)
  await form.getByRole('button', { name: '儲存' }).click()
  expect((await req).postDataJSON()).toEqual({ location: '新位置' })
  await expect(page.getByRole('row').filter({ hasText: name })).toContainText('新位置')
  const menu = (await (await sys.anon()).get(`/merchants/${id}/menu`)).body
  expect(menu).toMatchObject({ name, location: '新位置', pickupInstructions: '舊說明' })
})

test('管理員以畫面建立商家帳號；同一商家第二個帳號顯示伺服器訊息；商家用該信箱登入進入商家頁', tc('TC-002-05', 'TC-001-01'), async ({ desk, sys }) => {
  const admin = await sys.admin()
  const name = `畫面帳號${uniq()}`
  const merchantId = (await admin.post('/admin/merchants', { name })).body.merchantId as number
  const page = await desk({ as: admin })
  await page.goto('/#/admin/accounts')
  await expect(page.getByRole('heading', { name: '帳號', exact: true })).toBeVisible()
  const email = newEmail('uimerchant')
  const create = async (mail: string, role: 'MERCHANT' | 'ADMIN', mid?: number) => {
    await page.getByLabel('電子郵件', { exact: true }).fill(mail)
    await page.getByLabel('角色').selectOption(role)
    if (mid !== undefined) await page.getByLabel('所屬商家').selectOption(String(mid))
    const resp = page.waitForResponse((r) => new URL(r.url()).pathname === '/admin/accounts' && r.request().method() === 'POST')
    await page.getByRole('button', { name: '新增帳號' }).click()
    return resp
  }
  const ok = await create(email, 'MERCHANT', merchantId)
  expect(ok.status()).toBe(201)
  await expect(page.getByText('已新增帳號')).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: email })).toContainText(name)

  const dup = await create(newEmail('uidup'), 'MERCHANT', merchantId)
  expect(dup.status()).toBe(409)
  const body = (await dup.json()) as { code: string; message: string }
  expect(body.code).toBe('MERCHANT_HAS_ACCOUNT')
  await expect(page.getByRole('alert').filter({ hasText: body.message })).toBeVisible()

  const merchantPage = await desk()
  await uiLogin(merchantPage, email)
  await expect(merchantPage).toHaveURL(/#\/merchant/)
  await expect(merchantPage.getByRole('heading', { name: '訂單', exact: true })).toBeVisible()
})

test('驗收展示 1（1280×800）：管理員登入後建立商家與帳號，商家登入後新增商品並開啟接單，學生可以送單', tc('TC-N04-01', 'TC-001-01', 'TC-N06-01'), async ({ desk, sys }) => {
  const viewport = { width: 1280, height: 800 }
  const adminEmail = newEmail('uiadmin')
  expect((await (await sys.admin()).post('/admin/accounts', { email: adminEmail, role: 'ADMIN' })).status).toBe(201)
  const page = await desk({ viewport })
  await uiLogin(page, adminEmail)
  await expect(page, '管理員登入後進入管理端').toHaveURL(/#\/admin/)
  await expect(page.getByRole('heading', { name: '商家', exact: true })).toBeVisible()

  const name = `展示一${uniq()}`
  const form = createForm(page)
  await form.getByLabel('名稱').fill(name)
  const created = page.waitForResponse((r) => new URL(r.url()).pathname === '/admin/merchants' && r.request().method() === 'POST')
  await form.getByRole('button', { name: '新增商家' }).click()
  const merchantId = ((await (await created).json()) as { merchantId: number }).merchantId
  await expect(page.getByRole('row').filter({ hasText: name })).toContainText('暫停接單')
  await expectNoHorizontalOverflow(page, '管理端商家頁')

  await page.goto('/#/admin/accounts')
  const email = newEmail('uishop')
  await page.getByLabel('電子郵件', { exact: true }).fill(email)
  await page.getByLabel('角色').selectOption('MERCHANT')
  await page.getByLabel('所屬商家').selectOption(String(merchantId))
  const h = await hold(page, isApi('/admin/accounts', 'POST'))
  await page.getByRole('button', { name: '新增帳號' }).click()
  await h.first
  await expect(page.getByText(LOADING)).toBeVisible()
  await expect(page.getByText('已新增帳號'), '伺服器回應前不應顯示成功').toHaveCount(0)
  h.release()
  await expect(page.getByText('已新增帳號')).toBeVisible()
  await h.dispose()
  await expect(page.getByRole('row').filter({ hasText: email })).toContainText(name)
  await expectNoHorizontalOverflow(page, '管理端帳號頁')

  const shop = await desk({ viewport })
  await uiLogin(shop, email)
  await expect(shop, '商家登入後進入商家端').toHaveURL(/#\/merchant/)
  await expectNoHorizontalOverflow(shop, '商家訂單頁')
  await shop.goto('/#/merchant/products')
  const product = shop.locator('form').filter({ has: shop.getByRole('heading', { name: '新增商品' }) })
  await product.getByLabel('名稱', { exact: true }).fill('展示便當')
  await product.getByLabel('單價').fill('85')
  await product.getByLabel('可用量').fill('5')
  await product.getByRole('button', { name: '新增' }).click()
  await expect(product.getByText('已新增商品')).toBeVisible()
  await expectNoHorizontalOverflow(shop, '商品頁')
  await shop.goto('/#/merchant/settings')
  await shop.getByRole('switch', { name: '接單開關' }).click()
  await expect(shop.getByText('已開始接單')).toBeVisible()
  await expectNoHorizontalOverflow(shop, '商家設定頁')

  const menu = (await (await sys.anon()).get(`/merchants/${merchantId}/menu`)).body as { accepting: boolean; products: Product[] }
  expect(menu.accepting).toBe(true)
  expect(menu.products.map((p) => [p.name, p.unitPrice, p.available])).toEqual([['展示便當', 85, 5]])
  await order(await sys.student(), merchantId, [line(menu.products[0])])
})

test('管理端在 1024 px 寬度：商家與帳號頁都沒有橫向捲動', tc('TC-N04-01'), async ({ desk, sys }) => {
  const admin = await sys.admin()
  await sys.merchant({ name: '寬'.repeat(30), location: '很長的位置描述'.repeat(14).slice(0, 100) })
  const page = await desk({ as: admin })
  await page.goto('/#/admin')
  await expect(page.getByRole('row').nth(1)).toBeVisible()
  await expectNoHorizontalOverflow(page, '管理端商家頁')
  await page.getByRole('button', { name: /^編輯 / }).first().click()
  await expectNoHorizontalOverflow(page, '管理端編輯商家')
  await page.goto('/#/admin/accounts')
  await expect(page.getByRole('row').nth(1)).toBeVisible()
  await expectNoHorizontalOverflow(page, '管理端帳號頁')
})
