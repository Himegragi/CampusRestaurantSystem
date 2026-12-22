import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deferred, FakeApi, hang, json, LOADING, mountApp, netFail, NETWORK, tick } from '../../support/web/fake-api'

// C：商家端（web/src/merchant/ProductsPage.tsx、SettingsPage.tsx、OrdersPage.tsx）

beforeEach(() => {
  vi.useFakeTimers()
})

const btn = (scope: Pick<typeof screen, 'getByRole'>, name: string) => scope.getByRole('button', { name }) as HTMLButtonElement
const createForm = () => within(screen.getByRole('heading', { name: '新增商品' }).closest('form') as HTMLElement)
const PRODUCTS = [
  { id: 1, merchantId: 1, name: '雞腿飯', unitPrice: 80, listed: true, available: 10 },
  { id: 2, merchantId: 1, name: '滷肉飯', unitPrice: 50, listed: true, available: 0 },
]

describe('商品頁', () => {
  async function products(post?: () => Response | Promise<Response>, patch?: () => Response | Promise<Response>) {
    const api = new FakeApi('MERCHANT')
      .on('GET', '/merchant/products', PRODUCTS)
      .on('POST', '/merchant/products', post ?? (() => json(201, { id: 3, merchantId: 1, name: '新品', unitPrice: 30, listed: true, available: 5 })))
      .on('PATCH', /^\/merchant\/products\/\d+$/, patch ?? ((req) => json(200, { ...PRODUCTS[0], ...req.body })))
    mountApp('#/merchant/products')
    await tick()
    return api
  }
  const fill = (fields: Record<string, string>) => {
    const f = createForm()
    for (const [label, value] of Object.entries(fields)) fireEvent.change(f.getByLabelText(label), { target: { value } })
    fireEvent.click(btn(f, '新增'))
  }

  it.each(['0', '10000', '1.5', '-1', 'abc', ''])('TC-007-01 單價 "%s"：前端擋下，不送請求', async (price) => {
    const api = await products()
    fill({ 名稱: '新品', 單價: price, 可用量: '5' })
    await tick()
    expect(createForm().getByRole('alert').textContent).toBe('單價必須是 1～9999 的整數')
    expect(api.writes()).toEqual([])
  })

  it.each([
    ['1', 1],
    ['9999', 9999],
    [' 25 ', 25],
  ])('TC-007-01 單價 "%s"：送出數字 %i', async (price, value) => {
    const api = await products()
    fill({ 名稱: '新品', 單價: price, 可用量: '5' })
    await tick()
    expect(api.writes()[0].body).toEqual({ name: '新品', unitPrice: value, available: 5, listed: true })
  })

  it.each([
    ['名'.repeat(51), '商品名稱不可超過 50 字'],
    ['   ', '商品名稱不可空白'],
  ])('TC-007-02 名稱 %j：顯示「%s」，不送請求', async (name, message) => {
    const api = await products()
    fill({ 名稱: name, 單價: '10', 可用量: '1' })
    await tick()
    expect(createForm().getByRole('alert').textContent).toBe(message)
    expect(api.writes()).toEqual([])
  })

  it('TC-007-02 名稱 50 字（含 emoji，以 code point 計）可以送出', async () => {
    const api = await products()
    fill({ 名稱: '🍙'.repeat(50), 單價: '10', 可用量: '1' })
    await tick()
    expect(api.writes()).toHaveLength(1)
  })

  it.each(['-1', '10000', '1.5'])('TC-009-01 可用量 "%s"：前端擋下', async (avail) => {
    const api = await products()
    fill({ 名稱: '新品', 單價: '10', 可用量: avail })
    await tick()
    expect(createForm().getByRole('alert').textContent).toBe('可用量必須是 0～9999 的整數')
    expect(api.writes()).toEqual([])
  })

  it('TC-N06-01 新增商品：回應前顯示處理中且按鈕停用；成功後才顯示已新增並加入列表', async () => {
    const created = deferred()
    await products(() => created.promise)
    fill({ 名稱: '新品', 單價: '30', 可用量: '5' })
    await tick()
    expect(createForm().getByText(LOADING)).toBeTruthy()
    expect(btn(createForm(), '新增').disabled).toBe(true)
    expect(screen.queryByText('已新增商品')).toBeNull()
    created.resolve(json(201, { id: 3, merchantId: 1, name: '新品', unitPrice: 30, listed: true, available: 5 }))
    await tick()
    expect(screen.getByText('已新增商品')).toBeTruthy()
    expect(screen.getByText('新品').closest('tr')).toBeTruthy()
  })

  it('TC-N06-01 新增失敗：顯示伺服器訊息', async () => {
    await products(() => json(400, { code: 'VALIDATION_ERROR', message: '單價必須是 1～9999 的整數' }))
    fill({ 名稱: '新品', 單價: '30', 可用量: '5' })
    await tick()
    expect(createForm().getByRole('alert').textContent).toBe('單價必須是 1～9999 的整數')
  })

  it('TC-007-05 內嵌編輯只送有變的欄位；沒有變更不送；儲存中顯示處理中', async () => {
    const saving = deferred()
    const api = await products(undefined, () => saving.promise)
    const row = within(screen.getByText('雞腿飯').closest('tr') as HTMLElement)
    fireEvent.click(btn(row, '編輯'))
    const editing = within(screen.getByLabelText('編輯名稱').closest('tr') as HTMLElement)
    fireEvent.click(btn(editing, '儲存'))
    expect(editing.getByRole('alert').textContent).toBe('沒有變更')
    fireEvent.change(editing.getByLabelText('編輯單價'), { target: { value: '90' } })
    fireEvent.click(editing.getByRole('checkbox'))
    fireEvent.click(btn(editing, '儲存'))
    await tick()
    expect(api.writes().map((c) => [c.method, c.path, c.body])).toEqual([['PATCH', '/merchant/products/1', { unitPrice: 90, listed: false }]])
    expect(editing.getByText(LOADING)).toBeTruthy()
    saving.resolve(json(200, { ...PRODUCTS[0], unitPrice: 90, listed: false }))
    await tick()
    const updated = within(screen.getByText('雞腿飯').closest('tr') as HTMLElement)
    expect(updated.getByText('NT$ 90')).toBeTruthy()
    expect(updated.getByText('下架')).toBeTruthy()
  })

  it('TC-009-04 可用量 0 的商品仍顯示上架（另標可用量 0），減 1 停用', async () => {
    await products()
    const row = within(screen.getByText('滷肉飯').closest('tr') as HTMLElement)
    expect(row.getByText('上架')).toBeTruthy()
    expect(row.getByText('可用量 0')).toBeTruthy()
    expect(btn(row, '滷肉飯 可用量減 1').disabled).toBe(true)
  })

  it('TC-009-04 可用量加減只送 available', async () => {
    const api = await products()
    fireEvent.click(screen.getByRole('button', { name: '雞腿飯 可用量減 1' }))
    await tick()
    expect(api.writes()[0].body).toEqual({ available: 9 })
  })
})

describe('TC-005-01 接單開關（商家設定）', () => {
  const ME = { id: 1, name: '一餐便當', location: '一餐 1F', pickupInstructions: null, accepting: false }

  it('TC-N06-01 開啟接單：送 { accepting: true }；回應前顯示處理中、開關停用且不切換；回應後才切換並顯示已開始接單', async () => {
    const saving = deferred()
    const api = new FakeApi('MERCHANT').on('GET', '/merchant/me', ME).on('PATCH', '/merchant/accepting', () => saving.promise)
    mountApp('#/merchant/settings')
    await tick()
    const sw = screen.getByRole('switch', { name: '接單開關' }) as HTMLButtonElement
    expect(sw.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(sw)
    await tick()
    expect(api.writes()[0].body).toEqual({ accepting: true })
    expect(screen.getByText(LOADING)).toBeTruthy()
    expect(sw.disabled).toBe(true)
    expect(sw.getAttribute('aria-checked')).toBe('false')
    saving.resolve(json(200, { ...ME, accepting: true }))
    await tick()
    expect(sw.getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText('接單中')).toBeTruthy()
    expect(screen.getByText('已開始接單')).toBeTruthy()
  })

  it('TC-N06-01 斷線：顯示「連線中斷，結果未確認」且不切換', async () => {
    new FakeApi('MERCHANT').on('GET', '/merchant/me', ME).on('PATCH', '/merchant/accepting', netFail)
    mountApp('#/merchant/settings')
    await tick()
    fireEvent.click(screen.getByRole('switch', { name: '接單開關' }))
    await tick()
    expect(screen.getByText(NETWORK)).toBeTruthy()
    expect(screen.getByRole('switch', { name: '接單開關' }).getAttribute('aria-checked')).toBe('false')
  })

  it('TC-N06-01 逾時：10 秒沒有回應就顯示「連線中斷，結果未確認」', async () => {
    new FakeApi('MERCHANT').on('GET', '/merchant/me', ME).on('PATCH', '/merchant/accepting', hang)
    mountApp('#/merchant/settings')
    await tick()
    fireEvent.click(screen.getByRole('switch', { name: '接單開關' }))
    await tick(9_999)
    expect(screen.getByText(LOADING)).toBeTruthy()
    await tick(1)
    expect(screen.getByText(NETWORK)).toBeTruthy()
  })
})

describe('訂單看板', () => {
  const order = (id: number, status: string, extra: Record<string, unknown> = {}) => ({
    id,
    merchantId: 1,
    merchantName: '一餐便當',
    status,
    total: 160,
    items: [{ productId: 1, name: '雞腿飯', unitPrice: 80, quantity: 2, subtotal: 160, note: '' }],
    cancelReason: null,
    createdAt: `2026-12-20T04:0${id}:00.000Z`,
    acceptedAt: null,
    readyAt: null,
    completedAt: null,
    cancelledAt: null,
    uncollectedAt: null,
    ...extra,
  })
  const row = (id: number) => within(screen.getByText(`#${id}`).closest('tr') as HTMLElement)
  const lists = (api: FakeApi) => api.calls.filter((c) => c.method === 'GET' && c.path.startsWith('/merchant/orders'))
  const dialog = () => within(screen.getByRole('dialog'))

  async function board(orders: unknown[] | (() => unknown[]), act?: (req: { path: string; body: any }) => Response | Promise<Response>) {
    const api = new FakeApi('MERCHANT')
      .on('GET', /^\/merchant\/orders\?/, () => json(200, typeof orders === 'function' ? orders() : orders))
      .on('POST', /^\/merchant\/orders\/\d+\/\w+$/, act ?? ((req) => json(200, order(Number(req.path.split('/')[3]), 'PREPARING'))))
    mountApp('#/merchant')
    await tick()
    return api
  }

  it('TC-019-02 沒有取餐碼：即使回應夾帶 pickupCode 也不顯示', async () => {
    await board([order(1, 'PENDING_ACCEPTANCE', { pickupCode: '4821', studentId: 99 })])
    expect(row(1).getByText(/雞腿飯 × 2/)).toBeTruthy()
    expect(document.body.textContent).not.toContain('4821')
    expect(document.body.textContent).not.toContain('取餐碼')
  })

  it('TC-021-02 預設三個進行中狀態；勾選、取消勾選後 status 參數改變並重新查詢；至少保留一個', async () => {
    const api = await board([])
    expect(lists(api)[0].path).toBe('/merchant/orders?status=PENDING_ACCEPTANCE&status=PREPARING&status=READY_FOR_PICKUP')
    fireEvent.click(screen.getByLabelText('已完成'))
    await tick()
    expect(lists(api).at(-1)!.path).toBe('/merchant/orders?status=PENDING_ACCEPTANCE&status=PREPARING&status=READY_FOR_PICKUP&status=COMPLETED')
    for (const label of ['待商家確認', '製作中', '可取餐', '已完成']) fireEvent.click(screen.getByLabelText(label))
    await tick()
    expect(lists(api).at(-1)!.path).toBe('/merchant/orders?status=COMPLETED')
    expect((screen.getByLabelText('已完成') as HTMLInputElement).checked).toBe(true)
  })

  it('TC-016-03 操作收到 409 ORDER_STATE_CHANGED：顯示「訂單狀態已改變」並立刻重新查詢', async () => {
    let current = [order(1, 'PENDING_ACCEPTANCE')]
    const api = await board(
      () => current,
      () => {
        current = [order(1, 'CANCELLED', { cancelReason: null })]
        return json(409, { code: 'ORDER_STATE_CHANGED', message: '訂單狀態已改變', details: { status: 'CANCELLED' } })
      },
    )
    const before = lists(api).length
    fireEvent.click(btn(row(1), '接單'))
    await tick()
    expect(screen.getByRole('alert').textContent).toBe('訂單狀態已改變')
    expect(lists(api).length).toBe(before + 1)
    expect(api.writes()[0].body).toEqual({ expectedStatus: 'PENDING_ACCEPTANCE' })
  })

  it.each([
    ['PENDING_ACCEPTANCE', '拒單'],
    ['PREPARING', '取消'],
    ['READY_FOR_PICKUP', '取消'],
  ])('TC-017-02 %s 的%s：原因空白或 101 字時前端擋下不送請求；填寫後送出去除空白的原因', async (status, label) => {
    const api = await board([order(1, status)])
    fireEvent.click(btn(row(1), label))
    const reason = dialog().getByLabelText('原因（1～100 字）')
    for (const value of ['', '   ', '原'.repeat(101)]) {
      fireEvent.change(reason, { target: { value } })
      fireEvent.click(btn(dialog(), `確認${label}`))
      expect(dialog().getByRole('alert').textContent).toBe('原因必填，長度 1～100 字')
    }
    expect(api.writes()).toEqual([])
    fireEvent.change(reason, { target: { value: '  今天食材用完了  ' } })
    fireEvent.click(btn(dialog(), `確認${label}`))
    await tick()
    expect(api.writes()[0]).toMatchObject({ path: `/merchant/orders/1/${label === '拒單' ? 'reject' : 'cancel'}`, body: { expectedStatus: status, reason: '今天食材用完了' } })
  })

  it('TC-019-01 完成：取餐碼格式不對前端擋下；錯誤時顯示 422 訊息並保留對話框；正確則關閉並重新查詢', async () => {
    const api = await board([order(1, 'READY_FOR_PICKUP')], (req) =>
      req.body.pickupCode === '0420' ? json(200, order(1, 'COMPLETED')) : json(422, { code: 'PICKUP_CODE_MISMATCH', message: '取餐碼不正確' }),
    )
    fireEvent.click(btn(row(1), '完成'))
    const input = dialog().getByLabelText('取餐碼（4 位數字，請向學生確認）')
    fireEvent.change(input, { target: { value: '12a' } })
    fireEvent.click(btn(dialog(), '確認完成'))
    expect(dialog().getByRole('alert').textContent).toBe('取餐碼必須是 4 位數字')
    expect(api.writes()).toEqual([])
    fireEvent.change(input, { target: { value: '1111' } })
    fireEvent.click(btn(dialog(), '確認完成'))
    await tick()
    expect(dialog().getByText('取餐碼不正確')).toBeTruthy()
    const before = lists(api).length
    fireEvent.change(input, { target: { value: '0420' } })
    fireEvent.click(btn(dialog(), '確認完成'))
    await tick()
    expect(api.writes().map((c) => c.body)).toEqual([
      { expectedStatus: 'READY_FOR_PICKUP', pickupCode: '1111' },
      { expectedStatus: 'READY_FOR_PICKUP', pickupCode: '0420' },
    ])
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(lists(api).length).toBe(before + 1)
  })

  it('TC-023-01 TC-023-02 每 5 秒查詢：學生送出的新訂單在下一次輪詢（5 秒內）出現；回到前景時立刻查詢', async () => {
    let current: unknown[] = []
    const api = await board(() => current)
    expect(screen.getByText('目前沒有符合條件的訂單')).toBeTruthy()
    current = [order(7, 'PENDING_ACCEPTANCE')]
    await tick(4_999)
    expect(screen.queryByText('#7')).toBeNull()
    await tick(1)
    expect(screen.getByText('#7')).toBeTruthy()
    const before = lists(api).length
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await tick()
    expect(lists(api).length).toBe(before + 1)
  })

  it('TC-N01-01 備註與取消原因以純文字顯示，不產生 HTML 元素', async () => {
    await board([
      order(1, 'PENDING_ACCEPTANCE', { items: [{ productId: 1, name: '<b>雞腿飯</b>', unitPrice: 80, quantity: 1, subtotal: 80, note: '<img src=x onerror=alert(1)>' }] }),
      order(2, 'READY_FOR_PICKUP', { cancelReason: '<script>alert(1)</script>' }),
    ])
    expect(row(1).getByText('備註：<img src=x onerror=alert(1)>')).toBeTruthy()
    expect(row(1).getByText(/<b>雞腿飯<\/b> × 1/)).toBeTruthy()
    expect(row(2).getByText('<script>alert(1)</script>')).toBeTruthy()
    expect(document.querySelectorAll('main img, main script, main b')).toHaveLength(0)
  })

  it('TC-N06-01 接單：回應前顯示處理中、所有操作按鈕停用、沒有成功訊息；回應後才顯示已更新', async () => {
    const accepting = deferred()
    await board([order(1, 'PENDING_ACCEPTANCE'), order(2, 'PREPARING')], () => accepting.promise)
    fireEvent.click(btn(row(1), '接單'))
    await tick()
    expect(screen.getByText(LOADING)).toBeTruthy()
    for (const b of [btn(row(1), '接單'), btn(row(1), '拒單'), btn(row(2), '備妥'), btn(row(2), '取消')]) expect(b.disabled).toBe(true)
    expect(screen.queryByText('訂單 #1 已更新')).toBeNull()
    accepting.resolve(json(200, order(1, 'PREPARING')))
    await tick()
    expect(screen.getByText('訂單 #1 已更新')).toBeTruthy()
  })

  it.each([
    ['READY_FOR_PICKUP', '未取', 'uncollected'],
    ['PREPARING', '備妥', 'ready'],
  ])('TC-N06-01 %s 的%s：直接送出 expectedStatus，回應前顯示處理中', async (status, label, action) => {
    const pending = deferred()
    const api = await board([order(1, status)], () => pending.promise)
    fireEvent.click(btn(row(1), label))
    await tick()
    expect(api.writes()[0]).toMatchObject({ path: `/merchant/orders/1/${action}`, body: { expectedStatus: status } })
    expect(screen.getByText(LOADING)).toBeTruthy()
    pending.resolve(json(200, order(1, status)))
    await tick()
    expect(screen.getByText('訂單 #1 已更新')).toBeTruthy()
  })

  it.each([
    ['拒單', 'PENDING_ACCEPTANCE', '確認拒單', '原因（1～100 字）', '忙'],
    ['取消', 'PREPARING', '確認取消', '原因（1～100 字）', '缺料'],
    ['完成', 'READY_FOR_PICKUP', '確認完成', '取餐碼（4 位數字，請向學生確認）', '1234'],
  ])('TC-N06-01 %s（%s）對話框：回應前顯示處理中、確認鈕停用、沒有成功訊息；回應後才顯示已更新', async (action, status, confirm, field, value) => {
    const pending = deferred()
    await board([order(1, status)], () => pending.promise)
    fireEvent.click(btn(row(1), action))
    fireEvent.change(dialog().getByLabelText(field), { target: { value } })
    fireEvent.click(btn(dialog(), confirm))
    await tick()
    expect(dialog().getByText(LOADING)).toBeTruthy()
    expect(btn(dialog(), confirm).disabled).toBe(true)
    expect(screen.queryByText('訂單 #1 已更新')).toBeNull()
    pending.resolve(json(200, order(1, status)))
    await tick()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText('訂單 #1 已更新')).toBeTruthy()
  })

  it('TC-N06-01 對話框送出時斷線：顯示「連線中斷，結果未確認」並保留對話框', async () => {
    await board([order(1, 'PENDING_ACCEPTANCE')], netFail)
    fireEvent.click(btn(row(1), '拒單'))
    fireEvent.change(dialog().getByLabelText('原因（1～100 字）'), { target: { value: '忙' } })
    fireEvent.click(btn(dialog(), '確認拒單'))
    await tick()
    expect(dialog().getByText(NETWORK)).toBeTruthy()
    expect(screen.queryByText('訂單 #1 已更新')).toBeNull()
  })
})
