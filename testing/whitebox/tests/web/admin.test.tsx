import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deferred, FakeApi, json, LOADING, mountApp, tick } from '../../support/web/fake-api'

// C：管理端（web/src/admin/MerchantsPage.tsx、AccountsPage.tsx）

beforeEach(() => {
  vi.useFakeTimers()
})

const MERCHANTS = [
  { id: 1, name: '一餐便當', location: '一餐 1F', accepting: true },
  { id: 2, name: '二餐麵食', location: null, accepting: false },
]
const formOf = (heading: string | RegExp) => within(screen.getByRole('heading', { name: heading }).closest('form') as HTMLElement)
const type = (scope: ReturnType<typeof within>, label: string, value: string) =>
  fireEvent.change(scope.getByLabelText(label), { target: { value } })

describe('TC-004-01 建立商家後資料正確，預設暫停接單', () => {
  it('只送有填的欄位（去除前後空白）；回應前顯示處理中、不顯示成功；成功後重新載入列表並顯示暫停接單', async () => {
    let list = [...MERCHANTS]
    const created = deferred()
    const api = new FakeApi('ADMIN').on('GET', '/merchants', () => json(200, list)).on('POST', '/admin/merchants', () => created.promise)
    mountApp('#/admin')
    await tick()
    const form = formOf('新增商家')
    type(form, '名稱', '  三餐小吃 ')
    type(form, '位置', ' 三餐 2F ')
    type(form, '取餐說明', '   ')
    fireEvent.click(form.getByRole('button', { name: '新增商家' }))
    await tick()
    expect(api.writes().map((c) => [c.path, c.body])).toEqual([['/admin/merchants', { name: '三餐小吃', location: '三餐 2F' }]])
    expect(form.getByText(LOADING)).toBeTruthy()
    expect((form.getByRole('button', { name: '新增商家' }) as HTMLButtonElement).disabled).toBe(true)
    expect(form.queryByText('已新增商家')).toBeNull()

    list = [...MERCHANTS, { id: 3, name: '三餐小吃', location: '三餐 2F', accepting: false }]
    created.resolve(json(201, { merchantId: 3 }))
    await tick()
    expect(form.getByText('已新增商家')).toBeTruthy()
    expect(api.count('GET', '/merchants')).toBe(2)
    const row = within(screen.getByText('三餐小吃').closest('tr') as HTMLElement)
    expect(row.getByText('暫停接單')).toBeTruthy()
    expect((form.getByLabelText('名稱') as HTMLInputElement).value).toBe('')
  })

  it('伺服器回 400：顯示伺服器訊息，表單內容保留', async () => {
    new FakeApi('ADMIN').on('GET', '/merchants', MERCHANTS).on('POST', '/admin/merchants', () => json(400, { code: 'VALIDATION_ERROR', message: '商家名稱不可空白' }))
    mountApp('#/admin')
    await tick()
    const form = formOf('新增商家')
    type(form, '名稱', 'x')
    fireEvent.click(form.getByRole('button', { name: '新增商家' }))
    await tick()
    expect(form.getByRole('alert').textContent).toBe('商家名稱不可空白')
    expect((form.getByLabelText('名稱') as HTMLInputElement).value).toBe('x')
  })
})

describe('TC-004-02 商家名稱、位置、取餐說明的長度限制（前端）', () => {
  it.each([
    [{ 名稱: '名'.repeat(31) }, '商家名稱不可超過 30 字'],
    [{ 名稱: '   ' }, '商家名稱不可空白'],
    [{ 名稱: 'ok', 位置: '位'.repeat(101) }, '位置不可超過 100 字'],
    [{ 名稱: 'ok', 取餐說明: '說'.repeat(101) }, '取餐說明不可超過 100 字'],
  ])('%j：顯示「%s」，不送請求', async (fields, message) => {
    const api = new FakeApi('ADMIN').on('GET', '/merchants', MERCHANTS)
    mountApp('#/admin')
    await tick()
    const form = formOf('新增商家')
    for (const [label, value] of Object.entries(fields)) type(form, label, value)
    fireEvent.click(form.getByRole('button', { name: '新增商家' }))
    await tick()
    expect(form.getByRole('alert').textContent).toBe(message)
    expect(api.writes()).toEqual([])
  })

  it('30 個字元（以 code point 計，含 emoji）與 100 字的位置可以送出', async () => {
    const api = new FakeApi('ADMIN').on('GET', '/merchants', MERCHANTS).on('POST', '/admin/merchants', () => json(201, { merchantId: 9 }))
    mountApp('#/admin')
    await tick()
    const form = formOf('新增商家')
    type(form, '名稱', '🍜'.repeat(30))
    type(form, '位置', '位'.repeat(100))
    fireEvent.click(form.getByRole('button', { name: '新增商家' }))
    await tick()
    expect(api.writes()).toHaveLength(1)
  })
})

describe('TC-004-03 編輯商家', () => {
  const menu = { id: 1, name: '一餐便當', location: '一餐 1F', pickupInstructions: '櫃台取餐', accepting: true, products: [] }

  async function openEditor(patch?: () => Response | Promise<Response>) {
    const api = new FakeApi('ADMIN')
      .on('GET', '/merchants', MERCHANTS)
      .on('GET', '/merchants/1/menu', menu)
      .on('PATCH', '/admin/merchants/1', patch ?? (() => json(200, { ...menu })))
    mountApp('#/admin')
    await tick()
    fireEvent.click(screen.getByRole('button', { name: '編輯 一餐便當' }))
    await tick()
    return { api, form: formOf('編輯商家 #1') }
  }

  it('載入目前的值', async () => {
    const { form } = await openEditor()
    expect((form.getByLabelText('名稱') as HTMLInputElement).value).toBe('一餐便當')
    expect((form.getByLabelText('位置') as HTMLInputElement).value).toBe('一餐 1F')
    expect((form.getByLabelText('取餐說明') as HTMLInputElement).value).toBe('櫃台取餐')
  })

  it('只送有變的欄位；成功後關閉編輯並重新載入列表', async () => {
    const { api, form } = await openEditor()
    type(form, '位置', ' 一餐 2F ')
    type(form, '取餐說明', '')
    fireEvent.click(form.getByRole('button', { name: '儲存' }))
    await tick()
    expect(api.writes().map((c) => [c.method, c.path, c.body])).toEqual([['PATCH', '/admin/merchants/1', { location: '一餐 2F', pickupInstructions: '' }]])
    expect(screen.queryByRole('heading', { name: '編輯商家 #1' })).toBeNull()
    expect(api.calls.filter((c) => c.path === '/merchants')).toHaveLength(2)
  })

  it('沒有變更：顯示「沒有變更」不送請求；名稱 31 字：擋下', async () => {
    const { api, form } = await openEditor()
    fireEvent.click(form.getByRole('button', { name: '儲存' }))
    await tick()
    expect(form.getByRole('alert').textContent).toBe('沒有變更')
    type(form, '名稱', '名'.repeat(31))
    fireEvent.click(form.getByRole('button', { name: '儲存' }))
    await tick()
    expect(form.getByRole('alert').textContent).toBe('商家名稱不可超過 30 字')
    expect(api.writes()).toEqual([])
  })

  it('儲存中顯示處理中；失敗時顯示伺服器訊息並保留編輯', async () => {
    const saving = deferred()
    const { form } = await openEditor(() => saving.promise)
    type(form, '名稱', '新名稱')
    fireEvent.click(form.getByRole('button', { name: '儲存' }))
    await tick()
    expect(form.getByText(LOADING)).toBeTruthy()
    saving.resolve(json(404, { code: 'NOT_FOUND', message: '找不到商家' }))
    await tick()
    expect(form.getByText('找不到商家')).toBeTruthy()
    expect(screen.getByRole('heading', { name: '編輯商家 #1' })).toBeTruthy()
  })
})

describe('TC-002-05 帳號建立規則：一個商家一個帳號（畫面）', () => {
  const ACCOUNTS = [
    { accountId: 3, email: 'admin@campus.test', role: 'ADMIN', merchantId: null },
    { accountId: 7, email: 'shop1@campus.test', role: 'MERCHANT', merchantId: 1 },
  ]

  function setup(post: () => Response | Promise<Response>) {
    const api = new FakeApi('ADMIN').on('GET', '/admin/accounts', ACCOUNTS).on('GET', '/merchants', MERCHANTS).on('POST', '/admin/accounts', post)
    mountApp('#/admin/accounts')
    return api
  }

  it('列表顯示角色與所屬商家名稱', async () => {
    setup(() => json(201, { accountId: 9 }))
    await tick()
    const row = within(screen.getByText('shop1@campus.test').closest('tr') as HTMLElement)
    expect(row.getByText('商家')).toBeTruthy()
    expect(row.getByText('一餐便當')).toBeTruthy()
  })

  it.each([
    ['MERCHANT_HAS_ACCOUNT', '此商家已有帳號'],
    ['EMAIL_TAKEN', '此信箱已有帳號'],
  ])('409 %s：顯示伺服器訊息「%s」，表單保留、不重新載入', async (code, message) => {
    const api = setup(() => json(409, { code, message }))
    await tick()
    const form = formOf('新增帳號')
    type(form, '電子郵件', 'shop2@campus.test')
    fireEvent.change(form.getByLabelText('所屬商家'), { target: { value: '1' } })
    fireEvent.click(form.getByRole('button', { name: '新增帳號' }))
    await tick()
    expect(api.writes()[0].body).toEqual({ email: 'shop2@campus.test', role: 'MERCHANT', merchantId: 1 })
    expect(form.getByRole('alert').textContent).toBe(message)
    expect((form.getByLabelText('電子郵件') as HTMLInputElement).value).toBe('shop2@campus.test')
    expect(api.calls.filter((c) => c.path === '/admin/accounts' && c.method === 'GET')).toHaveLength(1)
  })

  it('商家帳號沒選商家、信箱空白：前端擋下不送請求', async () => {
    const api = setup(() => json(201, { accountId: 9 }))
    await tick()
    const form = formOf('新增帳號')
    fireEvent.click(form.getByRole('button', { name: '新增帳號' }))
    await tick()
    expect(form.getByRole('alert').textContent).toBe('請輸入電子郵件')
    type(form, '電子郵件', 'x@campus.test')
    fireEvent.click(form.getByRole('button', { name: '新增帳號' }))
    await tick()
    expect(form.getByRole('alert').textContent).toBe('商家帳號必須選擇商家')
    expect(api.writes()).toEqual([])
  })

  it('管理員帳號不帶 merchantId；回應前顯示處理中，成功後才顯示已新增並重新載入列表', async () => {
    const created = deferred()
    const api = setup(() => created.promise)
    await tick()
    const form = formOf('新增帳號')
    type(form, '電子郵件', ' new-admin@campus.test ')
    fireEvent.change(form.getByLabelText('角色'), { target: { value: 'ADMIN' } })
    expect(form.queryByLabelText('所屬商家')).toBeNull()
    fireEvent.click(form.getByRole('button', { name: '新增帳號' }))
    await tick()
    expect(api.writes()[0].body).toEqual({ email: 'new-admin@campus.test', role: 'ADMIN' })
    expect(form.getByText(LOADING)).toBeTruthy()
    expect(form.queryByText('已新增帳號')).toBeNull()
    created.resolve(json(201, { accountId: 10 }))
    await tick()
    expect(form.getByText('已新增帳號')).toBeTruthy()
    expect(api.calls.filter((c) => c.path === '/admin/accounts' && c.method === 'GET')).toHaveLength(2)
  })
})
