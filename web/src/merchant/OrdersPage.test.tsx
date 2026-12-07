import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MerchantOrderView, OrderStatus } from '../api/types'
import { jsonResponse, mockFetch } from '../test-utils'
import type { MockRequest } from '../test-utils'
import { OrdersPage } from './OrdersPage'

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0) })
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

function order(id: number, status: OrderStatus, extra: Partial<MerchantOrderView> = {}): MerchantOrderView {
  return {
    id,
    merchantId: 1,
    merchantName: '早餐店',
    status,
    total: 95,
    items: [{ productId: 1, name: '蛋餅', unitPrice: 35, quantity: 2, subtotal: 70, note: '不要蔥' }],
    cancelReason: null,
    createdAt: `2026-12-07T01:0${id}:00.000Z`,
    acceptedAt: null,
    readyAt: null,
    completedAt: null,
    cancelledAt: null,
    uncollectedAt: null,
    ...extra,
  }
}

const row = (id: number) => screen.getByText(`#${id}`).closest('tr') as HTMLElement
const isList = (r: MockRequest) => r.method === 'GET' && r.path.startsWith('/merchant/orders')
const posts = (calls: MockRequest[]) => calls.filter((c) => c.method === 'POST')

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('商家訂單看板', () => {
  it('顯示訂單內容，且沒有取餐碼', async () => {
    mockFetch(() => jsonResponse(200, [order(1, 'PENDING_ACCEPTANCE')]))
    render(<OrdersPage />)
    await flush()
    const r = within(row(1))
    expect(r.getByText('待商家確認', { selector: '.badge' })).toBeTruthy()
    expect(r.getByText(/蛋餅 × 2/)).toBeTruthy()
    expect(r.getByText('備註：不要蔥')).toBeTruthy()
    expect(r.getByText('NT$ 95')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/取餐碼.*\d{4}/)
  })

  it('預設狀態篩選，切換後 status 參數改變並重新查詢', async () => {
    const { calls } = mockFetch(() => jsonResponse(200, []))
    render(<OrdersPage />)
    await flush()
    expect(calls[0].path).toBe(
      '/merchant/orders?status=PENDING_ACCEPTANCE&status=PREPARING&status=READY_FOR_PICKUP',
    )
    fireEvent.click(screen.getByLabelText('已完成'))
    await flush()
    const last = calls.filter((c) => isList(c)).at(-1)!
    expect(last.path).toBe(
      '/merchant/orders?status=PENDING_ACCEPTANCE&status=PREPARING&status=READY_FOR_PICKUP&status=COMPLETED',
    )
    fireEvent.click(screen.getByLabelText('待商家確認'))
    await flush()
    expect(calls.filter((c) => isList(c)).at(-1)!.path).not.toContain('PENDING_ACCEPTANCE')
  })

  it('5 秒輪詢後出現新訂單', async () => {
    let list = [order(1, 'PENDING_ACCEPTANCE')]
    mockFetch(() => jsonResponse(200, list))
    render(<OrdersPage />)
    await flush()
    expect(screen.queryByText('#2')).toBeNull()
    list = [...list, order(2, 'PENDING_ACCEPTANCE')]
    await tick(5000)
    expect(screen.getByText('#2')).toBeTruthy()
  })

  it('接單送出 expectedStatus 為畫面上的狀態，成功後重新查詢', async () => {
    let list = [order(1, 'PENDING_ACCEPTANCE')]
    const { calls } = mockFetch((req) => {
      if (req.method === 'POST') {
        list = [order(1, 'PREPARING')]
        return jsonResponse(200, list[0])
      }
      return jsonResponse(200, list)
    })
    render(<OrdersPage />)
    await flush()
    await act(async () => { fireEvent.click(within(row(1)).getByRole('button', { name: '接單' })) })
    await flush()
    expect(posts(calls)).toHaveLength(1)
    expect(posts(calls)[0].path).toBe('/merchant/orders/1/accept')
    expect(posts(calls)[0].body).toEqual({ expectedStatus: 'PENDING_ACCEPTANCE' })
    expect(within(row(1)).getByText('製作中')).toBeTruthy()
  })

  it('409 顯示「訂單狀態已改變」並立刻重新查詢', async () => {
    let list = [order(1, 'PENDING_ACCEPTANCE')]
    const { calls } = mockFetch((req) => {
      if (req.method === 'POST') {
        list = [order(1, 'CANCELLED', { cancelReason: '學生取消' })]
        return jsonResponse(409, { code: 'ORDER_STATE_CHANGED', message: 'x', details: { status: 'CANCELLED' } })
      }
      return jsonResponse(200, list)
    })
    render(<OrdersPage />)
    await flush()
    const before = calls.filter(isList).length
    await act(async () => { fireEvent.click(within(row(1)).getByRole('button', { name: '接單' })) })
    await flush()
    expect(screen.getByText('訂單狀態已改變')).toBeTruthy()
    expect(calls.filter(isList).length).toBeGreaterThan(before)
  })

  it('拒單沒有原因時在前端擋下，不送請求', async () => {
    const { calls } = mockFetch(() => jsonResponse(200, [order(1, 'PENDING_ACCEPTANCE')]))
    render(<OrdersPage />)
    await flush()
    fireEvent.click(within(row(1)).getByRole('button', { name: '拒單' }))
    fireEvent.click(screen.getByRole('button', { name: '確認拒單' }))
    await flush()
    expect(screen.getByText('原因必填，長度 1～100 字')).toBeTruthy()
    expect(posts(calls)).toHaveLength(0)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'x'.repeat(101) } })
    fireEvent.click(screen.getByRole('button', { name: '確認拒單' }))
    await flush()
    expect(posts(calls)).toHaveLength(0)
  })

  it('拒單帶原因送出', async () => {
    const { calls } = mockFetch((req) =>
      req.method === 'POST'
        ? jsonResponse(200, order(1, 'CANCELLED', { cancelReason: '賣完了' }))
        : jsonResponse(200, [order(1, 'PENDING_ACCEPTANCE')]),
    )
    render(<OrdersPage />)
    await flush()
    fireEvent.click(within(row(1)).getByRole('button', { name: '拒單' }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' 賣完了 ' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '確認拒單' })) })
    await flush()
    expect(posts(calls)[0].path).toBe('/merchant/orders/1/reject')
    expect(posts(calls)[0].body).toEqual({ expectedStatus: 'PENDING_ACCEPTANCE', reason: '賣完了' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('完成：取餐碼錯誤顯示 422 訊息並保留對話框，正確則完成', async () => {
    let n = 0
    const { calls } = mockFetch((req) => {
      if (req.method === 'POST') {
        n += 1
        return n === 1
          ? jsonResponse(422, { code: 'PICKUP_CODE_MISMATCH', message: '取餐碼不正確' })
          : jsonResponse(200, order(1, 'COMPLETED'))
      }
      return jsonResponse(200, [order(1, 'READY_FOR_PICKUP')])
    })
    render(<OrdersPage />)
    await flush()
    fireEvent.click(within(row(1)).getByRole('button', { name: '完成' }))
    // 少於 4 位：前端擋下
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '12' } })
    fireEvent.click(screen.getByRole('button', { name: '確認完成' }))
    await flush()
    expect(posts(calls)).toHaveLength(0)
    expect(screen.getByText('取餐碼必須是 4 位數字')).toBeTruthy()

    fireEvent.change(screen.getByRole('textbox'), { target: { value: '0000' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '確認完成' })) })
    await flush()
    expect(screen.getByText('取餐碼不正確')).toBeTruthy()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(posts(calls)[0].body).toEqual({ expectedStatus: 'READY_FOR_PICKUP', pickupCode: '0000' })

    fireEvent.change(screen.getByRole('textbox'), { target: { value: '1234' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '確認完成' })) })
    await flush()
    expect(posts(calls)[1].body).toEqual({ expectedStatus: 'READY_FOR_PICKUP', pickupCode: '1234' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('備註與原因以純文字顯示', async () => {
    mockFetch(() =>
      jsonResponse(200, [
        order(1, 'CANCELLED', {
          cancelReason: '<script>alert(1)</script>',
          items: [{ productId: 1, name: '蛋餅', unitPrice: 35, quantity: 1, subtotal: 35, note: '<script>x</script>' }],
        }),
      ]),
    )
    const { container } = render(<OrdersPage />)
    await flush()
    expect(screen.getByText('<script>alert(1)</script>')).toBeTruthy()
    expect(screen.getByText('備註：<script>x</script>')).toBeTruthy()
    expect(container.querySelector('script')).toBeNull()
  })
})
