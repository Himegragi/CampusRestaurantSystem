import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../app/App'
import { jsonResponse } from '../test-utils'
import type { MockRequest } from '../test-utils'
import { reloadPage } from './env'
import {
  NET_FAIL,
  backend,
  cartOf,
  mount,
  order,
  posts,
  seedCart,
  seedPending,
  session,
  storedCart,
  storedPending,
  submissionGets,
} from './testing'

vi.mock('./env', () => ({ reloadPage: vi.fn() }))

const KEY = '11111111-1111-4111-8111-111111111111'
const MIN = 60_000

const priceChanged = () =>
  jsonResponse(409, { code: 'PRICE_CHANGED', message: '商品名稱或價格已變動', details: [{ productId: 1, name: '雞腿飯', unitPrice: 110 }] })

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const submit = () => click('送出訂單')
const orderRoute = (req: MockRequest) => /^\/orders\/\d+$/.test(req.path) && req.method === 'GET'

beforeEach(() => {
  window.localStorage.clear()
  session.accountId = 1
  vi.mocked(reloadPage).mockClear()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  window.location.hash = ''
})

it('無法保存送單識別時保留購物車並阻止送單', async () => {
  seedCart(1, cartOf())
  const { calls } = backend(() => NET_FAIL())
  mount('#/student/cart')
  await screen.findByText('合計')
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('空間不足', 'QuotaExceededError')
  })
  try {
    submit()
    await waitFor(() => expect((screen.getByRole('button', { name: '送出訂單' }) as HTMLButtonElement).disabled).toBe(false))
    expect(posts(calls)).toHaveLength(0)
    expect(screen.getByText('無法儲存送單識別，訂單尚未送出。請檢查瀏覽器儲存空間或設定後再試。')).toBeTruthy()
    expect(storedCart(1)).toEqual(cartOf())
    expect(storedPending(1)).toBeNull()
  } finally {
    write.mockRestore()
  }
})

it('送單結果不明且標記寫入失敗時，保留原識別並可查詢', async () => {
  seedCart(1, cartOf())
  const setItem = Storage.prototype.setItem
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
    if (key === 'campus.pending.1' && JSON.parse(value).uncertain) {
      throw new DOMException('空間不足', 'QuotaExceededError')
    }
    setItem.call(this, key, value)
  })
  try {
    const { calls } = backend((req) => req.method === 'POST' ? NET_FAIL() : jsonResponse(404))
    mount('#/student/cart')
    await screen.findByText('合計')
    submit()
    const retry = await screen.findByRole('button', { name: '用原內容重試，可能成立訂單' })
    const key = posts(calls)[0].headers['Idempotency-Key']
    expect(storedPending(1)?.key).toBe(key)
    fireEvent.click(retry)
    await screen.findByText(/無法儲存送單識別/)
    expect(posts(calls)).toHaveLength(1)
    click('查詢結果')
    await waitFor(() => expect(submissionGets(calls)[0]?.path).toBe('/orders/by-submission/' + key))
    expect(storedPending(1)?.key).toBe(key)
  } finally {
    write.mockRestore()
  }
})

it('修正或移除前無效明細會阻止送單', async () => {
  seedCart(1, cartOf())
  const { calls } = backend(() => NET_FAIL())
  mount('#/student/cart')
  await screen.findByText('合計')
  const button = screen.getByRole('button', { name: '送出訂單' }) as HTMLButtonElement
  const quantity = screen.getByLabelText('雞腿飯 數量')
  fireEvent.change(quantity, { target: { value: '0' } })
  fireEvent.change(screen.getByLabelText('紅茶 備註'), { target: { value: '字'.repeat(101) } })
  expect(screen.getByText('數量必須是 1～20 的整數')).toBeTruthy()
  expect(screen.getByText('備註不可超過 100 字')).toBeTruthy()
  expect(button.disabled).toBe(true)
  fireEvent.change(quantity, { target: { value: '3' } })
  expect(button.disabled).toBe(true)
  submit()
  expect(posts(calls)).toHaveLength(0)
  click('移除 紅茶')
  expect(button.disabled).toBe(false)
  submit()
  await waitFor(() => expect(posts(calls)).toHaveLength(1))
  expect(posts(calls)[0].body).toMatchObject({ lines: [{ productId: 1, quantity: 3 }] })
})

describe('FR-013 確認新價格', () => {
  it('收到 409 PRICE_CHANGED 顯示新價格；確認後以新價格與新的 Idempotency-Key 送出並成立', async () => {
    seedCart(1, cartOf())
    let price = 100
    const { calls } = backend((req) => {
      if (req.method === 'POST' && req.path === '/orders') {
        const line = (req.body as { lines: Array<{ expectedUnitPrice: number }> }).lines[0]
        return line.expectedUnitPrice === price ? jsonResponse(201, order({ id: 8 })) : priceChanged()
      }
      if (orderRoute(req)) return jsonResponse(200, order({ id: 8 }))
      return jsonResponse(404, { code: 'NOT_FOUND', message: 'x' })
    })
    price = 110
    mount('#/student/cart')
    await screen.findByText('合計')
    submit()
    await screen.findByText('接受新價格並送出')
    expect(screen.getAllByText(/NT\$ 110/).length).toBeGreaterThan(0)
    // 第一次被拒（從未結果不明）：識別已清除、購物車保留
    expect(storedPending(1)).toBeNull()
    expect(storedCart(1)?.lines[0].unitPrice).toBe(100)

    click('接受新價格並送出')
    await waitFor(() => expect(window.location.hash).toBe('#/student/orders/8'))
    const sent = posts(calls)
    expect(sent).toHaveLength(2)
    expect(sent[0].headers['Idempotency-Key']).not.toBe(sent[1].headers['Idempotency-Key'])
    const body = sent[1].body as { lines: Array<{ productId: number; expectedUnitPrice: number; expectedName: string }> }
    expect(body.lines[0]).toMatchObject({ productId: 1, expectedUnitPrice: 110, expectedName: '雞腿飯' })
    expect(storedCart(1)).toBeNull()
    expect(storedPending(1)).toBeNull()
  })

  it('首送逾時、以原識別重試得到 PRICE_CHANGED：保留原識別與內容並繼續查詢，沒有新識別的 POST', async () => {
    seedCart(1, cartOf())
    let postCount = 0
    const { calls } = backend((req) => {
      if (req.method === 'POST' && req.path === '/orders') {
        postCount += 1
        return postCount === 1 ? NET_FAIL() : priceChanged()
      }
      if (req.path.startsWith('/orders/by-submission/')) return jsonResponse(404, { code: 'NOT_FOUND', message: '尚未查到訂單' })
      return jsonResponse(404, { code: 'NOT_FOUND', message: 'x' })
    })
    mount('#/student/cart')
    await screen.findByText('合計')
    submit()
    await screen.findByRole('heading', { name: '結果待確認' })
    await screen.findByText('連線中斷，結果未確認')
    const original = storedPending(1)!
    expect(original.uncertain).toBe(true)

    click('用原內容重試，可能成立訂單')
    await screen.findByText(/原本的送單結果還不確定/)
    expect(posts(calls)).toHaveLength(2)
    for (const p of posts(calls)) {
      expect(p.headers['Idempotency-Key']).toBe(original.key)
      expect(p.body).toEqual({ merchantId: 1, lines: original.lines })
    }
    // 保留原識別與內容
    expect(storedPending(1)).toMatchObject({ key: original.key, lines: original.lines })
    // 之後繼續查詢（GET），而且沒有新識別的 POST
    await waitFor(() => expect(submissionGets(calls).length).toBeGreaterThan(0))
    expect(submissionGets(calls).every((c) => c.path === `/orders/by-submission/${original.key}`)).toBe(true)
    expect(posts(calls).filter((p) => p.headers['Idempotency-Key'] !== original.key)).toHaveLength(0)
  })
})

describe('FR-015 結果查證與恢復送單', () => {
  it('回應遺失（斷線）後重新整理：只發 GET /orders/by-submission/:key 並找到原單', async () => {
    seedCart(1, cartOf())
    let created = false
    const { calls } = backend((req) => {
      if (req.method === 'POST' && req.path === '/orders') {
        created = true
        return NET_FAIL()
      }
      if (req.path.startsWith('/orders/by-submission/')) {
        return created ? jsonResponse(200, order({ id: 9 })) : jsonResponse(404, { code: 'NOT_FOUND', message: 'x' })
      }
      if (orderRoute(req)) return jsonResponse(200, order({ id: 9 }))
      return jsonResponse(404, { code: 'NOT_FOUND', message: 'x' })
    })
    const first = mount('#/student/cart')
    await screen.findByText('合計')
    submit()
    await screen.findByRole('heading', { name: '結果待確認' })
    const key = storedPending(1)!.key
    first.unmount()
    window.location.hash = '#/student/cart'
    const before = calls.length

    render(<App />) // 重新整理
    await waitFor(() => expect(window.location.hash).toBe('#/student/orders/9'))
    const after = calls.slice(before)
    expect(posts(after)).toHaveLength(0)
    expect(submissionGets(after).map((c) => c.path)).toEqual([`/orders/by-submission/${key}`])
    expect(storedPending(1)).toBeNull()
    expect(storedCart(1)).toBeNull()
  })

  it('查詢得到 404：保留識別，不重送', async () => {
    seedCart(1, cartOf())
    seedPending(1)
    const { calls } = backend((req) =>
      req.path.startsWith('/orders/by-submission/') ? jsonResponse(404, { code: 'NOT_FOUND', message: '尚未查到訂單' }) : jsonResponse(404, { code: 'NOT_FOUND', message: 'x' }),
    )
    mount('#/student/cart')
    await screen.findByText(/目前查不到這筆訂單/)
    expect(storedPending(1)?.key).toBe(KEY)
    expect(posts(calls)).toHaveLength(0)
  })

  it('未滿 10 分鐘可用原識別與原內容重試；恰滿 10 分鐘與之後只能查詢', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-07T10:00:00Z'))
    const t0 = Date.now()
    seedCart(1, cartOf())
    seedPending(1, { firstSentAt: t0 })
    const { calls } = backend((req) => {
      if (req.path.startsWith('/orders/by-submission/')) return jsonResponse(404, { code: 'NOT_FOUND', message: 'x' })
      if (req.method === 'POST') return jsonResponse(201, order({ id: 3 }))
      return jsonResponse(404, { code: 'NOT_FOUND', message: 'x' })
    })

    // 9 分 59 秒：可重試
    vi.setSystemTime(t0 + 10 * MIN - 1000)
    const view = mount('#/student/cart')
    await screen.findByRole('button', { name: '用原內容重試，可能成立訂單' })
    view.unmount()

    // 恰好 10 分鐘：只提供查詢
    vi.setSystemTime(t0 + 10 * MIN)
    const view2 = mount('#/student/cart')
    await screen.findByText(/只能查詢結果/)
    expect(screen.queryByRole('button', { name: '用原內容重試，可能成立訂單' })).toBeNull()
    expect(screen.getByRole('button', { name: '查詢結果' })).toBeTruthy()
    view2.unmount()

    vi.setSystemTime(t0 + 30 * MIN)
    mount('#/student/cart')
    await screen.findByText(/只能查詢結果/)
    expect(posts(calls)).toHaveLength(0)
  })

  it('重試時使用原識別與原內容（未滿 10 分鐘）', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-07T10:00:00Z'))
    const t0 = Date.now()
    seedCart(1, cartOf())
    seedPending(1, { firstSentAt: t0 })
    vi.setSystemTime(t0 + 5 * MIN)
    const { calls } = backend((req) => {
      if (req.path.startsWith('/orders/by-submission/')) return jsonResponse(404, { code: 'NOT_FOUND', message: 'x' })
      if (req.method === 'POST') return jsonResponse(201, order({ id: 3 }))
      return jsonResponse(200, order({ id: 3 }))
    })
    mount('#/student/cart')
    await screen.findByRole('button', { name: '用原內容重試，可能成立訂單' })
    const saved = JSON.parse(window.localStorage.getItem('campus.pending.1')!) as { lines: unknown[] }
    click('用原內容重試，可能成立訂單')
    await waitFor(() => expect(window.location.hash).toBe('#/student/orders/3'))
    const p = posts(calls)
    expect(p).toHaveLength(1)
    expect(p[0].headers['Idempotency-Key']).toBe(KEY)
    expect(p[0].body).toEqual({ merchantId: 1, lines: saved.lines })
  })

  it('A 登出、B 登入：B 看不到 A 的待確認送單與購物車；A 再登入只查詢原識別', async () => {
    seedCart(1, cartOf())
    seedPending(1)
    const { calls } = backend((req) =>
      req.path.startsWith('/orders/by-submission/') ? jsonResponse(404, { code: 'NOT_FOUND', message: 'x' }) : jsonResponse(404, { code: 'NOT_FOUND', message: 'x' }),
    )
    // A
    const a = mount('#/student/cart')
    await screen.findByRole('heading', { name: '結果待確認' })
    await waitFor(() => expect(submissionGets(calls)).toHaveLength(1))
    a.unmount()

    // B
    session.accountId = 2
    const callsBeforeB = calls.length
    const b = mount('#/student/cart')
    await screen.findByText('購物車是空的。')
    expect(screen.queryByRole('heading', { name: '結果待確認' })).toBeNull()
    expect(screen.queryByText('雞腿飯')).toBeNull()
    expect(calls.slice(callsBeforeB).filter((c) => c.path !== '/auth/me')).toHaveLength(0)
    b.unmount()

    // A 的資料仍在
    expect(storedPending(1)?.key).toBe(KEY)
    session.accountId = 1
    const callsBeforeA = calls.length
    mount('#/student/cart')
    await screen.findByRole('heading', { name: '結果待確認' })
    await waitFor(() => expect(submissionGets(calls.slice(callsBeforeA))).toHaveLength(1))
    expect(posts(calls)).toHaveLength(0)
    expect(submissionGets(calls).every((c) => c.path === `/orders/by-submission/${KEY}`)).toBe(true)
  })

  it('畫面帳號與 /auth/me 的帳號不同：重新載入頁面，不送單', async () => {
    seedCart(1, cartOf())
    const { calls } = backend(() => jsonResponse(404, { code: 'NOT_FOUND', message: 'x' }))
    mount('#/student/cart')
    await screen.findByText('合計')
    session.accountId = 2 // 另一個分頁改用 B 登入
    submit()
    await waitFor(() => expect(reloadPage).toHaveBeenCalledTimes(1))
    expect(posts(calls)).toHaveLength(0)
    expect(storedPending(1)).toBeNull()
  })

  it('兩個分頁：分頁 2 按送出沿用分頁 1 的識別', async () => {
    seedCart(1, cartOf())
    let created = false
    const { calls } = backend((req) => {
      if (req.method === 'POST' && req.path === '/orders') {
        created = true
        return NET_FAIL() // 分頁 1：伺服器已成立，但回應遺失
      }
      if (req.path.startsWith('/orders/by-submission/')) {
        return created ? jsonResponse(200, order({ id: 12 })) : jsonResponse(404, { code: 'NOT_FOUND', message: 'x' })
      }
      return jsonResponse(404, { code: 'NOT_FOUND', message: 'x' })
    })
    window.location.hash = '#/student/cart'
    const tab1 = render(<App />)
    const tab2 = render(<App />)
    await within(tab1.container).findByText('合計')
    await within(tab2.container).findByText('合計')

    fireEvent.click(within(tab1.container).getByRole('button', { name: '送出訂單' }))
    await within(tab1.container).findByRole('heading', { name: '結果待確認' })
    const key = storedPending(1)!.key
    expect(posts(calls)).toHaveLength(1)

    // 分頁 2 按送出：讀到同一個識別，只查詢
    fireEvent.click(within(tab2.container).getByRole('button', { name: '送出訂單' }))
    await waitFor(() => expect(window.location.hash).toBe('#/student/orders/12'))
    expect(posts(calls)).toHaveLength(1)
    expect(submissionGets(calls).some((c) => c.path === `/orders/by-submission/${key}`)).toBe(true)
    expect(storedCart(1)).toBeNull()
  })

  it('訂單成立後分頁 2 讀到空購物車，不送出', async () => {
    seedCart(1, cartOf())
    const { calls } = backend(() => jsonResponse(404, { code: 'NOT_FOUND', message: 'x' }))
    mount('#/student/cart')
    await screen.findByText('合計')
    // 其他分頁送出成功後清空（localStorage 直接改，這個分頁收不到事件，畫面還是舊的）
    window.localStorage.removeItem('campus.cart.1')
    submit()
    await screen.findByText(/購物車已經是空的/)
    expect(posts(calls)).toHaveLength(0)
  })

  it('首次送出收到 409：識別清除、購物車可修改，再送出使用新識別', async () => {
    seedCart(1, cartOf())
    let n = 0
    const { calls } = backend((req) => {
      if (req.method === 'POST' && req.path === '/orders') {
        n += 1
        return n === 1
          ? jsonResponse(409, { code: 'MERCHANT_NOT_ACCEPTING', message: '商家目前不接單' })
          : jsonResponse(201, order({ id: 4 }))
      }
      return jsonResponse(200, order({ id: 4 }))
    })
    mount('#/student/cart')
    await screen.findByText('合計')
    submit()
    await screen.findByText('商家目前不接單')
    expect(storedPending(1)).toBeNull()
    const qty = screen.getByLabelText('雞腿飯 數量') as HTMLInputElement
    expect(qty.disabled).toBe(false)
    fireEvent.change(qty, { target: { value: '3' } })
    expect(storedCart(1)?.lines[0].quantity).toBe(3)
    submit()
    await waitFor(() => expect(window.location.hash).toBe('#/student/orders/4'))
    const sent = posts(calls)
    expect(sent[0].headers['Idempotency-Key']).not.toBe(sent[1].headers['Idempotency-Key'])
  })

  it('INSUFFICIENT_STOCK：標示受影響的明細', async () => {
    seedCart(1, cartOf())
    backend((req) =>
      req.method === 'POST'
        ? jsonResponse(409, { code: 'INSUFFICIENT_STOCK', message: '可用量不足', details: [{ productId: 2, available: 0 }] })
        : jsonResponse(404, { code: 'NOT_FOUND', message: 'x' }),
    )
    mount('#/student/cart')
    await screen.findByText('合計')
    submit()
    await screen.findByText('可用量只剩 0 份')
    const line = screen.getByRole('listitem', { name: '紅茶' })
    expect(line.className).toContain('student-line--problem')
    expect(screen.getByRole('listitem', { name: '雞腿飯' }).className).not.toContain('student-line--problem')
  })

  it('結果待確認後重試收到 409：保留識別與內容', async () => {
    seedCart(1, cartOf())
    seedPending(1)
    const { calls } = backend((req) => {
      if (req.method === 'POST') return jsonResponse(409, { code: 'MERCHANT_NOT_ACCEPTING', message: '商家目前不接單' })
      return jsonResponse(404, { code: 'NOT_FOUND', message: 'x' })
    })
    mount('#/student/cart')
    await screen.findByRole('button', { name: '用原內容重試，可能成立訂單' })
    click('用原內容重試，可能成立訂單')
    await screen.findByText(/原本的送單結果還不確定/)
    expect(storedPending(1)?.key).toBe(KEY)
    expect(posts(calls)).toHaveLength(1)
  })

  it('放棄送單：購物車可修改，下次送出使用新識別，舊識別不再重送', async () => {
    seedCart(1, cartOf())
    seedPending(1)
    const { calls } = backend((req) => {
      if (req.method === 'POST') return jsonResponse(201, order({ id: 6 }))
      if (req.path.startsWith('/orders/by-submission/')) return jsonResponse(404, { code: 'NOT_FOUND', message: 'x' })
      return jsonResponse(200, order({ id: 6 }))
    })
    mount('#/student/cart')
    await screen.findByRole('heading', { name: '結果待確認' })
    expect((screen.getByLabelText('雞腿飯 數量') as HTMLInputElement).disabled).toBe(true)
    click('放棄這次送單')
    await screen.findByText(/請到「我的訂單」確認/)
    expect(storedPending(1)).toBeNull()
    expect((screen.getByLabelText('雞腿飯 數量') as HTMLInputElement).disabled).toBe(false)
    submit()
    await waitFor(() => expect(window.location.hash).toBe('#/student/orders/6'))
    const sent = posts(calls)
    expect(sent).toHaveLength(1)
    expect(sent[0].headers['Idempotency-Key']).not.toBe(KEY)
    expect(calls.filter((c) => c.method === 'POST' && c.headers['Idempotency-Key'] === KEY)).toHaveLength(0)
  })

  it('結果待確認時，改用新價格須先放棄（PRICE_CHANGED 不改寫購物車）', async () => {
    seedCart(1, cartOf())
    seedPending(1)
    backend((req) => (req.method === 'POST' ? priceChanged() : jsonResponse(404, { code: 'NOT_FOUND', message: 'x' })))
    mount('#/student/cart')
    await screen.findByRole('button', { name: '用原內容重試，可能成立訂單' })
    click('用原內容重試，可能成立訂單')
    await screen.findByText(/請先放棄這次送單/)
    expect(screen.queryByRole('button', { name: '接受新價格並送出' })).toBeNull()
    expect(storedCart(1)?.lines[0].unitPrice).toBe(100)
  })
})
