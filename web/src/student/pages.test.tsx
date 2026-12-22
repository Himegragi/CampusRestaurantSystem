import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse } from '../test-utils'
import { backend, cartOf, mount, order, seedCart, session, storedCart } from './testing'

vi.mock('./env', () => ({ reloadPage: vi.fn() }))

const NF = () => jsonResponse(404, { code: 'NOT_FOUND', message: 'x' })
const menu = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  name: id === 1 ? '一餐便當' : '二餐飲料',
  location: '一餐',
  pickupInstructions: '到櫃台報取餐碼',
  accepting: true,
  products: [
    { id: 1, name: '雞腿飯', unitPrice: 100, available: 5 },
    { id: 9, name: '排骨飯', unitPrice: 90, available: 0 },
  ],
  ...over,
})
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))

beforeEach(() => {
  window.localStorage.clear()
  session.accountId = 1
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  window.location.hash = ''
})

describe('商家與菜單', () => {
  it('商家列表顯示名稱、位置與接單狀態', async () => {
    backend(() =>
      jsonResponse(200, [
        { id: 1, name: '一餐便當', location: '一餐 1F', accepting: true },
        { id: 2, name: '二餐飲料', location: null, accepting: false },
      ]),
    )
    mount('#/student')
    await screen.findByText('一餐便當')
    expect(screen.getByText('接單中')).toBeTruthy()
    expect(screen.getByText('暫停接單')).toBeTruthy()
    expect(screen.getByText('一餐 1F')).toBeTruthy()
  })

  it('菜單：售完商品不能加入；商家暫停時顯示橫幅', async () => {
    backend(() => jsonResponse(200, menu(1, { accepting: false })))
    mount('#/student/merchants/1')
    await screen.findByText('商家目前不接單')
    expect(screen.getByText('到櫃台報取餐碼')).toBeTruthy()
    expect(screen.getByText('售完')).toBeTruthy()
    expect((screen.getByRole('button', { name: '加入購物車：排骨飯' }) as HTMLButtonElement).disabled).toBe(true)
    // 暫停接單仍可加入購物車；加入購物車不呼叫任何寫入 API
    const { calls } = backend(() => jsonResponse(200, menu(1, { accepting: false })))
    click('加入購物車：雞腿飯')
    expect(storedCart(1)?.lines[0]).toMatchObject({ productId: 1, quantity: 1, unitPrice: 100 })
    expect(calls.filter((c) => c.method !== 'GET')).toHaveLength(0)
  })
})

describe('FR-011 購物車', () => {
  it('加入其他商家的商品要先確認；取消則保留原購物車', async () => {
    seedCart(1, cartOf())
    backend(() => jsonResponse(200, menu(2)))
    mount('#/student/merchants/2')
    await screen.findByText('二餐飲料')
    click('加入購物車：雞腿飯')
    await screen.findByText('購物車已有其他商家的商品，要清空後改加這項嗎？')
    click('取消')
    expect(screen.queryByText('購物車已有其他商家的商品，要清空後改加這項嗎？')).toBeNull()
    expect(storedCart(1)).toEqual(cartOf())
  })

  it('確認後清空舊購物車並加入新商品', async () => {
    seedCart(1, cartOf())
    backend(() => jsonResponse(200, menu(2)))
    mount('#/student/merchants/2')
    await screen.findByText('二餐飲料')
    click('加入購物車：雞腿飯')
    click('清空並加入')
    const cart = storedCart(1)!
    expect(cart.merchantId).toBe(2)
    expect(cart.lines).toHaveLength(1)
    expect(cart.lines[0].productId).toBe(1)
  })

  it('數量 0、21、1.5 被拒（顯示訊息，不改購物車）', async () => {
    seedCart(1, cartOf())
    backend(NF)
    mount('#/student/cart')
    const qty = (await screen.findByLabelText('雞腿飯 數量')) as HTMLInputElement
    for (const bad of ['0', '21', '1.5', 'abc', '']) {
      fireEvent.change(qty, { target: { value: bad } })
      expect(screen.getAllByText('數量必須是 1～20 的整數').length).toBeGreaterThan(0)
      expect(storedCart(1)?.lines[0].quantity).toBe(2)
    }
    fireEvent.change(qty, { target: { value: '20' } })
    expect(screen.queryByText('數量必須是 1～20 的整數')).toBeNull()
    expect(storedCart(1)?.lines[0].quantity).toBe(20)
  })

  it('菜單加入購物車時數量 0 與 21 也被拒', async () => {
    backend(() => jsonResponse(200, menu(1)))
    mount('#/student/merchants/1')
    await screen.findByText('一餐便當')
    for (const bad of ['0', '21']) {
      fireEvent.change(screen.getByLabelText('雞腿飯 數量'), { target: { value: bad } })
      click('加入購物車：雞腿飯')
      await screen.findByText('數量必須是 1～20 的整數')
      expect(storedCart(1)).toBeNull()
    }
  })

  it('合計等於各筆小計之和；備註超過 100 個字（以 code point 計）被拒；可移除明細', async () => {
    seedCart(1, cartOf())
    backend(NF)
    mount('#/student/cart')
    await screen.findByText('合計')
    expect(screen.getByTestId('cart-total').textContent).toBe('NT$ 225')
    expect(screen.getByLabelText('雞腿飯 小計').textContent).toContain('NT$ 200')
    fireEvent.change(screen.getByLabelText('雞腿飯 數量'), { target: { value: '3' } })
    expect(screen.getByTestId('cart-total').textContent).toBe('NT$ 325')

    const note = screen.getByLabelText('紅茶 備註')
    fireEvent.change(note, { target: { value: '😀'.repeat(100) } }) // 200 個 UTF-16 單位，100 個 code point
    expect(screen.queryByText('備註不可超過 100 字')).toBeNull()
    expect(storedCart(1)?.lines[1].note).toBe('😀'.repeat(100))
    fireEvent.change(note, { target: { value: '😀'.repeat(101) } })
    expect(screen.getByText('備註不可超過 100 字')).toBeTruthy()
    expect(storedCart(1)?.lines[1].note).toBe('😀'.repeat(100))

    click('移除 紅茶')
    expect(storedCart(1)?.lines).toHaveLength(1)
    expect(screen.getByTestId('cart-total').textContent).toBe('NT$ 300')
  })
})

describe('我的訂單與訂單詳情', () => {
  it('訂單列表每 5 秒更新；下一頁依 page 查詢', async () => {
    vi.useFakeTimers()
    let status: 'PENDING_ACCEPTANCE' | 'PREPARING' = 'PENDING_ACCEPTANCE'
    const { calls } = backend((req) => {
      if (req.path.startsWith('/orders?page=')) return jsonResponse(200, [order({ status })])
      return NF()
    })
    mount('#/student/orders')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByText('待商家確認')).toBeTruthy()
    expect(screen.getByText('一餐便當')).toBeTruthy()
    status = 'PREPARING'
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000)
    })
    expect(screen.getByText('製作中')).toBeTruthy()
    expect(calls.some((c) => c.path === '/orders?page=1')).toBe(true)
    expect((screen.getByRole('button', { name: '下一頁' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('滿 20 筆時可翻到下一頁', async () => {
    const { calls } = backend((req) => {
      if (req.path === '/orders?page=1') return jsonResponse(200, Array.from({ length: 20 }, (_, i) => order({ id: i + 1 })))
      if (req.path === '/orders?page=2') return jsonResponse(200, [order({ id: 21 })])
      return NF()
    })
    mount('#/student/orders')
    await screen.findAllByText('一餐便當')
    click('下一頁')
    await waitFor(() => expect(calls.some((c) => c.path === '/orders?page=2')).toBe(true))
    await screen.findByText('第 2 頁')
  })

  it('詳情顯示取餐碼、明細與小計；備註以純文字顯示', async () => {
    const note = '<script>alert(1)</script>少冰'
    backend(() => jsonResponse(200, order({ items: [{ productId: 1, name: '雞腿飯', unitPrice: 100, quantity: 2, subtotal: 200, note }] })))
    const view = mount('#/student/orders/5')
    await screen.findByText('4821')
    expect(screen.getByLabelText('取餐碼').textContent).toBe('4821')
    expect(screen.getByText(`備註：${note}`)).toBeTruthy()
    expect(view.container.querySelector('script')).toBeNull()
    expect(screen.getAllByText('NT$ 225').length).toBeGreaterThan(0)
  })

  it('已取消的訂單顯示取消原因', async () => {
    backend(() => jsonResponse(200, order({ status: 'CANCELLED', cancelReason: '食材用完', cancelledAt: '2026-12-07T05:00:00.000Z' })))
    mount('#/student/orders/5')
    await screen.findByText('已取消：食材用完')
    expect(screen.queryByRole('button', { name: '取消訂單' })).toBeNull()
  })

  it('取消訂單：expectedStatus 是畫面上顯示的狀態，成功後重新載入', async () => {
    let status: 'PENDING_ACCEPTANCE' | 'CANCELLED' = 'PENDING_ACCEPTANCE'
    const { calls } = backend((req) => {
      if (req.method === 'POST' && req.path === '/orders/5/cancel') {
        status = 'CANCELLED'
        return jsonResponse(200, order({ status }))
      }
      return jsonResponse(200, order({ status }))
    })
    mount('#/student/orders/5')
    await screen.findByText('4821')
    click('取消訂單')
    await screen.findByText('訂單已取消')
    expect(calls.find((c) => c.path === '/orders/5/cancel')?.body).toEqual({ expectedStatus: 'PENDING_ACCEPTANCE' })
    await waitFor(() => expect(screen.getByTestId('order-status').textContent).toBe('已取消'))
  })

  it('取消時收到 409：顯示「訂單狀態已改變」並更新為實際狀態', async () => {
    let status: 'PENDING_ACCEPTANCE' | 'PREPARING' = 'PENDING_ACCEPTANCE'
    backend((req) => {
      if (req.method === 'POST') {
        status = 'PREPARING'
        return jsonResponse(409, { code: 'ORDER_STATE_CHANGED', message: '訂單狀態已改變', details: { status: 'PREPARING' } })
      }
      return jsonResponse(200, order({ status }))
    })
    mount('#/student/orders/5')
    await screen.findByText('4821')
    click('取消訂單')
    await screen.findByText('訂單狀態已改變')
    await waitFor(() => expect(screen.getByTestId('order-status').textContent).toBe('製作中'))
    expect(screen.queryByRole('button', { name: '取消訂單' })).toBeNull()
  })
})
