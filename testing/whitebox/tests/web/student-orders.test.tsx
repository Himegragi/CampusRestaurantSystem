import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deferred, FakeApi, json, LOADING, mountApp, netFail, tick } from '../../support/web/fake-api'
import { orderView } from '../../support/web/student'

// C：學生訂單清單與詳情（web/src/student/OrdersPage.tsx、OrderDetailPage.tsx、web/src/ui/usePolling.ts）

vi.mock('@web/student/env', () => ({ reloadPage: vi.fn() }))

beforeEach(() => {
  vi.useFakeTimers()
})

const STALE = '連線中斷，狀態可能不是最新'
const btn = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
const gets = (api: FakeApi, path: string) => api.calls.filter((c) => c.method === 'GET' && c.path === path)

async function detail(order: (() => unknown) | object, cancel?: () => Response | Promise<Response>) {
  const api = new FakeApi('STUDENT')
    .on('GET', '/orders/5', () => json(200, typeof order === 'function' ? (order as () => unknown)() : order))
    .on('POST', '/orders/5/cancel', cancel ?? (() => json(200, orderView({ status: 'CANCELLED' }))))
  mountApp('#/student/orders/5')
  await tick()
  return api
}

describe('TC-019-02 取餐碼只有下單學生看得到（詳情）', () => {
  it('顯示 4 位數取餐碼（保留前導 0）、明細、小計與合計', async () => {
    await detail(orderView())
    expect(screen.getByLabelText('取餐碼').textContent).toBe('0420')
    expect(screen.getByText('雞腿飯 × 2')).toBeTruthy()
    expect(screen.getByText('NT$ 200')).toBeTruthy()
    expect(screen.getByText('NT$ 225')).toBeTruthy()
    expect(screen.getByTestId('order-status').textContent).toBe('待商家確認')
  })

  it('已取消的訂單不顯示取餐碼，改顯示取消原因', async () => {
    await detail(orderView({ status: 'CANCELLED', cancelReason: '食材用完' }))
    expect(screen.queryByLabelText('取餐碼')).toBeNull()
    expect(screen.getByText('已取消：食材用完')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '取消訂單' })).toBeNull()
  })
})

describe('TC-N01-01 備註與原因以純文字顯示（學生）', () => {
  it('含 HTML 的備註、取消原因、商品名稱照原字顯示，不產生元素', async () => {
    await detail(
      orderView({
        status: 'CANCELLED',
        cancelReason: '<script>alert(1)</script>',
        items: [{ productId: 1, name: '<b>雞腿飯</b>', unitPrice: 100, quantity: 1, subtotal: 100, note: '<img src=x onerror=alert(1)>' }],
      }),
    )
    expect(screen.getByText('備註：<img src=x onerror=alert(1)>')).toBeTruthy()
    expect(screen.getByText('已取消：<script>alert(1)</script>')).toBeTruthy()
    expect(screen.getByText('<b>雞腿飯</b> × 1')).toBeTruthy()
    expect(document.querySelectorAll('main img, main script, main b')).toHaveLength(0)
  })
})

describe('TC-016-03 學生取消時訂單狀態已改變', () => {
  it('取消收到 409：顯示「訂單狀態已改變」，立刻重新查詢並顯示實際狀態，取消按鈕消失', async () => {
    let current = orderView()
    const api = await detail(
      () => current,
      () => {
        current = orderView({ status: 'PREPARING', acceptedAt: '2026-12-20T04:01:00.000Z' })
        return json(409, { code: 'ORDER_STATE_CHANGED', message: '訂單狀態已改變', details: { status: 'PREPARING' } })
      },
    )
    const before = gets(api, '/orders/5').length
    fireEvent.click(btn('取消訂單'))
    await tick()
    expect(api.writes()[0]).toMatchObject({ path: '/orders/5/cancel', body: { expectedStatus: 'PENDING_ACCEPTANCE' } })
    expect(screen.getByRole('alert').textContent).toBe('訂單狀態已改變')
    expect(gets(api, '/orders/5').length).toBe(before + 1)
    expect(screen.getByTestId('order-status').textContent).toBe('製作中')
    expect(screen.queryByRole('button', { name: '取消訂單' })).toBeNull()
  })
})

describe('TC-N06-01 取消訂單顯示處理中，伺服器確認前不顯示成功', () => {
  it('回應前：處理中、按鈕停用、沒有「訂單已取消」；200 後才顯示並更新狀態', async () => {
    let current = orderView()
    const pending = deferred()
    await detail(() => current, () => pending.promise)
    fireEvent.click(btn('取消訂單'))
    await tick()
    expect(screen.getByText(LOADING)).toBeTruthy()
    expect(btn('取消訂單').disabled).toBe(true)
    expect(screen.queryByText('訂單已取消')).toBeNull()
    current = orderView({ status: 'CANCELLED' })
    pending.resolve(json(200, current))
    await tick()
    expect(screen.getByText('訂單已取消')).toBeTruthy()
    expect(screen.getByTestId('order-status').textContent).toBe('已取消')
  })

  it('斷線：顯示「連線中斷，結果未確認」', async () => {
    await detail(orderView(), netFail)
    fireEvent.click(btn('取消訂單'))
    await tick()
    expect(screen.getByText('連線中斷，結果未確認')).toBeTruthy()
  })
})

describe('TC-021-01 學生只查得到自己的訂單（清單）', () => {
  const many = (n: number, from = 100) => Array.from({ length: n }, (_, i) => orderView({ id: from - i }))

  it('滿 20 筆可翻到下一頁（依 page 查詢）；第 1 頁的上一頁停用', async () => {
    const api = new FakeApi('STUDENT').on('GET', '/orders?page=1', many(20)).on('GET', '/orders?page=2', many(3, 80))
    mountApp('#/student/orders')
    await tick()
    expect(screen.getAllByRole('link', { name: /一餐便當/ })).toHaveLength(20)
    expect(btn('上一頁').disabled).toBe(true)
    fireEvent.click(btn('下一頁'))
    await tick()
    expect(window.location.hash).toBe('#/student/orders?page=2')
    expect(gets(api, '/orders?page=2')).toHaveLength(1)
    expect(screen.getAllByRole('link', { name: /一餐便當/ })).toHaveLength(3)
    expect(btn('下一頁').disabled).toBe(true)
  })

  it('訂單編號查不到（404）顯示「找不到訂單」', async () => {
    new FakeApi('STUDENT').on('GET', '/orders/5', () => json(404, { code: 'NOT_FOUND', message: '找不到訂單' }))
    mountApp('#/student/orders/5')
    await tick()
    expect(screen.getByRole('alert').textContent).toBe('找不到訂單')
  })
})

describe('TC-023-01 頁面在前景時定時更新', () => {
  it('立刻查一次，之後每 5 秒查一次', async () => {
    const api = new FakeApi('STUDENT').on('GET', '/orders?page=1', [])
    mountApp('#/student/orders')
    await tick()
    expect(gets(api, '/orders?page=1')).toHaveLength(1)
    await tick(4_999)
    expect(gets(api, '/orders?page=1')).toHaveLength(1)
    await tick(1)
    expect(gets(api, '/orders?page=1')).toHaveLength(2)
    await tick(10_000)
    expect(gets(api, '/orders?page=1')).toHaveLength(4)
  })

  it('回到前景、網路恢復時立刻查詢', async () => {
    const api = new FakeApi('STUDENT').on('GET', '/orders?page=1', [])
    mountApp('#/student/orders')
    await tick()
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await tick()
    expect(gets(api, '/orders?page=1')).toHaveLength(2)
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    await tick()
    expect(gets(api, '/orders?page=1')).toHaveLength(3)
  })

  it('連續兩次失敗才顯示資料可能過時；之後成功就清除', async () => {
    new FakeApi('STUDENT').sequence('GET', '/orders?page=1', [() => json(200, [orderView()]), netFail, netFail, () => json(200, [orderView()])])
    mountApp('#/student/orders')
    await tick()
    await tick(5_000)
    expect(screen.queryByText(STALE)).toBeNull()
    expect(screen.getByText('一餐便當')).toBeTruthy()
    await tick(5_000)
    expect(screen.getByText(STALE)).toBeTruthy()
    expect(screen.getByText('一餐便當')).toBeTruthy()
    await tick(5_000)
    expect(screen.queryByText(STALE)).toBeNull()
  })

  it('TC-023-02 商家接單後，學生的詳情頁在下一次輪詢（5 秒內）顯示製作中', async () => {
    let current = orderView()
    await detail(() => current)
    expect(screen.getByTestId('order-status').textContent).toBe('待商家確認')
    current = orderView({ status: 'PREPARING', acceptedAt: '2026-12-20T04:01:00.000Z' })
    await tick(5_000)
    expect(screen.getByTestId('order-status').textContent).toBe('製作中')
  })
})

describe('TC-DR-01 金額為整數元，時間為 Asia/Taipei（畫面）', () => {
  it('清單：UTC 15:30 顯示台北 23:30，金額加千分位', async () => {
    new FakeApi('STUDENT').on('GET', '/orders?page=1', [orderView({ createdAt: '2026-12-20T15:30:00.000Z', total: 1234 })])
    mountApp('#/student/orders')
    await tick()
    const link = within(screen.getByRole('link', { name: /一餐便當/ }))
    expect(link.getByText('2026/12/20 23:30')).toBeTruthy()
    expect(link.getByText('NT$ 1,234')).toBeTruthy()
  })

  it('詳情：只列出有值的時間，跨日也以台北時間顯示', async () => {
    await detail(orderView({ status: 'PREPARING', createdAt: '2026-12-20T15:59:00.000Z', acceptedAt: '2026-12-20T16:01:00.000Z' }))
    const dl = within(screen.getByText('下單時間').closest('dl') as HTMLElement)
    expect(dl.getByText('2026/12/20 23:59')).toBeTruthy()
    expect(dl.getByText('2026/12/21 00:01')).toBeTruthy()
    expect(dl.queryByText('完成')).toBeNull()
  })
})
