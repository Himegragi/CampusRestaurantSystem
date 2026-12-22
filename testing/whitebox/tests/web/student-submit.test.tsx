import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deferred, FakeApi, json, LOADING, mountApp, netFail, NETWORK, tick, type Req } from '../../support/web/fake-api'
import { cart, KEY1, orderView, pendingOf, seedCart, seedPending, storedCart, storedPending } from '../../support/web/student'

// C：送單與恢復送單（web/src/student/CartPage.tsx、submit.ts）

vi.mock('@web/student/env', () => ({ reloadPage: vi.fn() }))

const T = new Date('2026-12-20T04:00:00.000Z').getTime()
const TEN_MIN = 10 * 60_000
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(T)
})

const btn = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
const lineCard = (name: string) => within(screen.getByRole('listitem', { name }))
const posts = (api: FakeApi) => api.calls.filter((c) => c.method === 'POST' && c.path === '/orders')
const keyOf = (r: Req) => r.headers['Idempotency-Key']
const NOT_FOUND = () => json(404, { code: 'NOT_FOUND', message: '尚未查到訂單' })

async function openCart(api: FakeApi) {
  api.on('GET', /^\/orders\/\d+$/, orderView())
  mountApp('#/student/cart')
  await tick()
  return api
}

describe('TC-015-04 連點送出只成立一張訂單（畫面只送一次）', () => {
  it('連點兩下、處理中再點：只有一個 POST；成立後進入訂單頁', async () => {
    seedCart(cart())
    const created = deferred()
    const api = await openCart(new FakeApi('STUDENT').on('POST', '/orders', () => created.promise))
    fireEvent.click(btn('送出訂單'))
    fireEvent.click(btn('送出訂單'))
    await tick()
    fireEvent.click(btn('送出訂單'))
    await tick()
    expect(posts(api)).toHaveLength(1)
    created.resolve(json(201, orderView()))
    await tick()
    expect(posts(api)).toHaveLength(1)
    expect(window.location.hash).toBe('#/student/orders/5')
  })
})

describe('TC-N06-01 送單顯示處理中，伺服器確認前不顯示成功', () => {
  it('回應前：處理中、按鈕停用、仍在購物車、購物車與識別都保留；201 後才進入訂單頁並清除', async () => {
    seedCart(cart())
    const created = deferred()
    await openCart(new FakeApi('STUDENT').on('POST', '/orders', () => created.promise))
    fireEvent.click(btn('送出訂單'))
    await tick()
    expect(screen.getByText(LOADING)).toBeTruthy()
    expect(btn('送出訂單').disabled).toBe(true)
    await tick(5_000)
    expect(window.location.hash).toBe('#/student/cart')
    expect(storedCart()).toEqual(cart())
    expect(storedPending()).toMatchObject({ uncertain: false })
    created.resolve(json(201, orderView()))
    await tick()
    expect(window.location.hash).toBe('#/student/orders/5')
    expect(storedCart()).toBeNull()
    expect(storedPending()).toBeNull()
  })
})

describe('TC-012-01 送單內容不含金額，由伺服器計算', () => {
  it('POST 只帶商家、商品、數量、備註與看到的名稱與單價；識別是 UUID', async () => {
    seedCart(cart({ lines: [{ productId: 1, name: '雞腿飯', unitPrice: 100, quantity: 2, note: '不要辣' }] }))
    const api = await openCart(new FakeApi('STUDENT').on('POST', '/orders', () => json(201, orderView())))
    fireEvent.click(btn('送出訂單'))
    await tick()
    const [post] = posts(api)
    expect(post.body).toEqual({ merchantId: 1, lines: [{ productId: 1, quantity: 2, note: '不要辣', expectedName: '雞腿飯', expectedUnitPrice: 100 }] })
    expect(keyOf(post)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})

describe('TC-005-01 暫停接單時送單被拒（畫面）', () => {
  it('首次送出收到 409 MERCHANT_NOT_ACCEPTING：顯示「商家目前不接單」，識別清除、購物車可修改，再送出用新識別', async () => {
    seedCart(cart())
    const api = await openCart(
      new FakeApi('STUDENT').sequence('POST', '/orders', [() => json(409, { code: 'MERCHANT_NOT_ACCEPTING', message: '商家目前不接單' }), () => json(201, orderView())]),
    )
    fireEvent.click(btn('送出訂單'))
    await tick()
    expect(screen.getByText('商家目前不接單')).toBeTruthy()
    expect(storedPending()).toBeNull()
    expect(storedCart()).toEqual(cart())
    expect((screen.getByLabelText('雞腿飯 數量') as HTMLInputElement).disabled).toBe(false)
    fireEvent.click(btn('送出訂單'))
    await tick()
    const [first, second] = posts(api)
    expect(keyOf(second)).not.toBe(keyOf(first))
  })
})

describe('TC-013-02 學生確認新價格後可以送出', () => {
  const priceChanged = () =>
    json(409, { code: 'PRICE_CHANGED', message: '商品名稱或價格已變動', details: [{ productId: 1, name: '雞腿飯（大）', unitPrice: 120 }] })

  it('顯示新名稱與新價格；接受後以新價格與新的識別送出並成立', async () => {
    seedCart(cart())
    const api = await openCart(new FakeApi('STUDENT').sequence('POST', '/orders', [priceChanged, () => json(201, orderView())]))
    fireEvent.click(btn('送出訂單'))
    await tick()
    const dialog = within(screen.getByRole('alertdialog', { name: '價格已變動' }))
    expect(dialog.getByText('雞腿飯（大）：NT$ 120')).toBeTruthy()
    expect(storedPending()).toBeNull()
    fireEvent.click(dialog.getByRole('button', { name: '接受新價格並送出' }))
    await tick()
    const [first, second] = posts(api)
    expect(keyOf(second)).not.toBe(keyOf(first))
    expect(second.body.lines[0]).toMatchObject({ productId: 1, expectedName: '雞腿飯（大）', expectedUnitPrice: 120 })
    expect(second.body.lines[1]).toMatchObject({ productId: 2, expectedName: '紅茶', expectedUnitPrice: 25 })
    expect(window.location.hash).toBe('#/student/orders/5')
  })

  it('先不送出：關閉對話框，不送請求，購物車維持原價', async () => {
    seedCart(cart())
    const api = await openCart(new FakeApi('STUDENT').on('POST', '/orders', priceChanged))
    fireEvent.click(btn('送出訂單'))
    await tick()
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '先不送出' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(posts(api)).toHaveLength(1)
    expect(storedCart()!.lines[0].unitPrice).toBe(100)
  })
})

describe('TC-014-01 任一項檢查不符，整單不成立（畫面）', () => {
  it('INSUFFICIENT_STOCK：受影響的明細標示剩餘份數，其他明細不標示；購物車保留', async () => {
    seedCart(cart())
    await openCart(new FakeApi('STUDENT').on('POST', '/orders', () => json(409, { code: 'INSUFFICIENT_STOCK', message: '可用量不足', details: [{ productId: 1, available: 1 }] })))
    fireEvent.click(btn('送出訂單'))
    await tick()
    expect(screen.getByText('可用量不足')).toBeTruthy()
    expect(lineCard('雞腿飯').getByText('可用量只剩 1 份')).toBeTruthy()
    expect(lineCard('紅茶').queryByRole('alert')).toBeNull()
    expect(storedCart()).toEqual(cart())
    expect(window.location.hash).toBe('#/student/cart')
  })

  it('PRODUCT_UNAVAILABLE：受影響的明細標示「已下架或不存在」', async () => {
    seedCart(cart())
    await openCart(new FakeApi('STUDENT').on('POST', '/orders', () => json(409, { code: 'PRODUCT_UNAVAILABLE', message: '商品已下架或不存在', details: [{ productId: 2 }] })))
    fireEvent.click(btn('送出訂單'))
    await tick()
    expect(lineCard('紅茶').getByText('已下架或不存在')).toBeTruthy()
    expect(lineCard('雞腿飯').queryByRole('alert')).toBeNull()
  })

  it('400（例如數量不合法）：顯示伺服器訊息，識別清除', async () => {
    seedCart(cart())
    await openCart(new FakeApi('STUDENT').on('POST', '/orders', () => json(400, { code: 'VALIDATION_ERROR', message: '第 1 筆數量必須是 1～20 的整數' })))
    fireEvent.click(btn('送出訂單'))
    await tick()
    expect(screen.getByText('第 1 筆數量必須是 1～20 的整數')).toBeTruthy()
    expect(storedPending()).toBeNull()
  })
})

describe('TC-015-03 回應遺失後先查證，不重複送單', () => {
  it('送單斷線：顯示「連線中斷，結果未確認」、結果待確認、購物車鎖定；重新整理後只查詢原識別並找到原單', async () => {
    seedCart(cart())
    const api = await openCart(new FakeApi('STUDENT').on('POST', '/orders', netFail))
    fireEvent.click(btn('送出訂單'))
    await tick()
    expect(screen.getByText(NETWORK)).toBeTruthy()
    expect(screen.getByRole('region', { name: '結果待確認' })).toBeTruthy()
    expect((screen.getByLabelText('雞腿飯 數量') as HTMLInputElement).disabled).toBe(true)
    const key = keyOf(posts(api)[0])
    expect(storedPending()).toMatchObject({ key, uncertain: true })

    // 重新整理：卸載後重新掛載整個 App（localStorage 保留）
    cleanup()
    const after = await openCart(new FakeApi('STUDENT').on('GET', `/orders/by-submission/${key}`, orderView()))
    await tick()
    expect(window.location.hash).toBe('#/student/orders/5')
    expect(posts(after)).toHaveLength(0)
    expect(after.calls.filter((c) => c.path.startsWith('/orders/by-submission/')).map((c) => c.path)).toEqual([`/orders/by-submission/${key}`])
    expect(storedPending()).toBeNull()
    expect(storedCart()).toBeNull()
  })

  it('5xx 也視為結果不明：保留識別並標記待確認', async () => {
    seedCart(cart())
    await openCart(new FakeApi('STUDENT').on('POST', '/orders', () => json(500, { code: 'INTERNAL_ERROR', message: '系統發生錯誤，請稍後再試' })))
    fireEvent.click(btn('送出訂單'))
    await tick()
    expect(screen.getByText('系統發生錯誤，請稍後再試')).toBeTruthy()
    expect(storedPending()).toMatchObject({ uncertain: true })
  })

  it('查詢得到 404：保留識別、不重送，告知稍後再查', async () => {
    seedCart(cart())
    seedPending(pendingOf(cart()))
    const api = await openCart(new FakeApi('STUDENT').on('GET', /^\/orders\/by-submission\//, NOT_FOUND))
    expect(screen.getByText('目前查不到這筆訂單；原請求可能還在處理，請稍後再查詢。')).toBeTruthy()
    expect(storedPending().key).toBe(KEY1)
    expect(posts(api)).toHaveLength(0)
  })

  it('未滿 10 分鐘可以用原識別與原內容重試', async () => {
    seedCart(cart())
    const pending = pendingOf(cart(), { firstSentAt: T - TEN_MIN + 1_000 })
    seedPending(pending)
    const api = await openCart(new FakeApi('STUDENT').on('GET', /^\/orders\/by-submission\//, NOT_FOUND).on('POST', '/orders', () => json(201, orderView())))
    fireEvent.click(btn('用原內容重試，可能成立訂單'))
    await tick()
    const [post] = posts(api)
    expect(keyOf(post)).toBe(KEY1)
    expect(post.body).toEqual({ merchantId: pending.merchantId, lines: pending.lines })
    expect(window.location.hash).toBe('#/student/orders/5')
  })

  it('恰滿 10 分鐘：沒有重試按鈕，只能查詢', async () => {
    seedCart(cart())
    seedPending(pendingOf(cart(), { firstSentAt: T - TEN_MIN }))
    await openCart(new FakeApi('STUDENT').on('GET', /^\/orders\/by-submission\//, NOT_FOUND))
    expect(screen.queryByRole('button', { name: '用原內容重試，可能成立訂單' })).toBeNull()
    expect(screen.getByText('首次送出已超過 10 分鐘，只能查詢結果，不能重送。')).toBeTruthy()
    expect(btn('查詢結果')).toBeTruthy()
  })

  it('頁面開著跨過 10 分鐘後才按重試：不送出，改為提示只能查詢', async () => {
    seedCart(cart())
    seedPending(pendingOf(cart(), { firstSentAt: T - TEN_MIN + 1_000 }))
    const api = await openCart(new FakeApi('STUDENT').on('GET', /^\/orders\/by-submission\//, NOT_FOUND))
    vi.setSystemTime(T + 2_000)
    fireEvent.click(btn('用原內容重試，可能成立訂單'))
    await tick()
    expect(posts(api)).toHaveLength(0)
    expect(screen.getAllByText('首次送出已超過 10 分鐘，只能查詢結果，不能重送。').length).toBeGreaterThan(0)
  })

  it('兩個分頁：分頁 1 送出中時，分頁 2 按送出沿用分頁 1 的識別查詢，不送新的 POST', async () => {
    seedCart(cart())
    seedPending(pendingOf(cart(), { uncertain: false }))
    const api = await openCart(new FakeApi('STUDENT').on('GET', /^\/orders\/by-submission\//, NOT_FOUND))
    fireEvent.click(btn('送出訂單'))
    await tick()
    expect(posts(api)).toHaveLength(0)
    const queries = api.calls.filter((c) => c.path.startsWith('/orders/by-submission/'))
    expect(queries.length).toBeGreaterThanOrEqual(2)
    expect(new Set(queries.map((c) => c.path))).toEqual(new Set([`/orders/by-submission/${KEY1}`]))
    expect(storedPending()).toMatchObject({ key: KEY1, uncertain: true })
  })

  it.each([
    ['MERCHANT_NOT_ACCEPTING', '商家目前不接單', undefined],
    ['PRICE_CHANGED', '商品名稱或價格已變動', [{ productId: 1, name: '雞腿飯', unitPrice: 120 }]],
  ])('結果待確認時重試收到 409 %s：保留原識別與內容並繼續查詢，再按送出也不換新識別', async (code, message, details) => {
    seedCart(cart())
    const pending = pendingOf(cart())
    seedPending(pending)
    const api = await openCart(
      new FakeApi('STUDENT').on('GET', /^\/orders\/by-submission\//, NOT_FOUND).on('POST', '/orders', () => json(409, { code, message, details })),
    )
    const queries = () => api.calls.filter((c) => c.path.startsWith('/orders/by-submission/'))
    const before = queries().length
    fireEvent.click(btn('用原內容重試，可能成立訂單'))
    await tick()
    expect(screen.getByRole('alert').textContent).toContain(`${message}。原本的送單結果還不確定`)
    expect(screen.getByRole('alert').textContent).toContain('請先放棄這次送單')
    expect(queries().length).toBe(before + 1)
    // 識別、內容與購物車都不變；PRICE_CHANGED 也不能直接接受新價格
    expect(storedPending()).toEqual(pending)
    expect(storedCart()).toEqual(cart())
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect((screen.getByLabelText('雞腿飯 數量') as HTMLInputElement).disabled).toBe(true)

    fireEvent.click(btn('送出訂單'))
    await tick()
    expect(posts(api).map(keyOf)).toEqual([KEY1])
    expect(new Set(queries().map((c) => c.path))).toEqual(new Set([`/orders/by-submission/${KEY1}`]))
    expect(storedPending()).toEqual(pending)
  })

  it('放棄這次送單：清除識別，購物車恢復可修改；下次送出用新識別與新價格，舊識別不再重送或查詢', async () => {
    seedCart(cart())
    seedPending(pendingOf(cart()))
    const priceChanged = () => json(409, { code: 'PRICE_CHANGED', message: '商品名稱或價格已變動', details: [{ productId: 1, name: '雞腿飯', unitPrice: 120 }] })
    const api = await openCart(
      new FakeApi('STUDENT').on('GET', /^\/orders\/by-submission\//, NOT_FOUND).sequence('POST', '/orders', [priceChanged, () => json(201, orderView())]),
    )
    fireEvent.click(btn('放棄這次送單'))
    await tick()
    expect(storedPending()).toBeNull()
    expect(storedCart()).toEqual(cart())
    const qty = screen.getByLabelText('雞腿飯 數量') as HTMLInputElement
    expect(qty.disabled).toBe(false)
    fireEvent.change(qty, { target: { value: '3' } })
    expect(storedCart()!.lines[0].quantity).toBe(3)

    const sinceGiveUp = api.calls.length
    fireEvent.click(btn('送出訂單'))
    await tick()
    fireEvent.click(within(screen.getByRole('alertdialog', { name: '價格已變動' })).getByRole('button', { name: '接受新價格並送出' }))
    await tick()
    const [first, second] = posts(api)
    expect(posts(api)).toHaveLength(2)
    expect(new Set([KEY1, keyOf(first), keyOf(second)]).size).toBe(3)
    expect(second.body.lines[0]).toMatchObject({ productId: 1, quantity: 3, expectedUnitPrice: 120 })
    expect(api.calls.slice(sinceGiveUp).filter((c) => c.path.includes(KEY1))).toEqual([])
    expect(window.location.hash).toBe('#/student/orders/5')
  })
})
