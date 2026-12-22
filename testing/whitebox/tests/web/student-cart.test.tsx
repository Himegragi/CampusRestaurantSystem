import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeApi, mountApp, tick } from '../../support/web/fake-api'
import { cart, menu, pendingOf, seedCart, seedPending, storedCart } from '../../support/web/student'

// C：學生菜單與購物車（web/src/student/MenuPage.tsx、CartPage.tsx、cart.ts、storage.ts）

vi.mock('@web/student/env', () => ({ reloadPage: vi.fn() }))

beforeEach(() => {
  vi.useFakeTimers()
})

const btn = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement
const lineCard = (name: string) => within(screen.getByRole('listitem', { name }))

async function openMenu(id = 1, over: Record<string, unknown> = {}) {
  const api = new FakeApi('STUDENT').on('GET', `/merchants/${id}/menu`, menu(id, over))
  mountApp(`#/student/merchants/${id}`)
  await tick()
  return api
}

async function openCart() {
  const api = new FakeApi('STUDENT')
  mountApp('#/student/cart')
  await tick()
  return api
}

describe('TC-011-01 加入其他商家的商品前要確認並清空', () => {
  it('取消：保留原購物車；確認：清空舊購物車後加入新商品', async () => {
    seedCart(cart())
    await openMenu(2)
    fireEvent.click(btn('加入購物車：珍奶'))
    const dialog = within(screen.getByRole('alertdialog', { name: '更換商家' }))
    expect(dialog.getByText('購物車已有其他商家的商品，要清空後改加這項嗎？')).toBeTruthy()
    fireEvent.click(dialog.getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(storedCart()).toEqual(cart())

    fireEvent.click(btn('加入購物車：珍奶'))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '清空並加入' }))
    expect(storedCart()).toEqual({ merchantId: 2, merchantName: '二餐飲料', lines: [{ productId: 21, name: '珍奶', unitPrice: 55, quantity: 1, note: '' }] })
  })

  it('同一商家再加入同一商品：合併數量，不詢問', async () => {
    await openMenu(1)
    fireEvent.click(btn('加入購物車：雞腿飯'))
    fireEvent.change(screen.getByLabelText('雞腿飯 數量'), { target: { value: '3' } })
    fireEvent.click(btn('加入購物車：雞腿飯'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(storedCart()!.lines).toEqual([{ productId: 11, name: '雞腿飯', unitPrice: 100, quantity: 4, note: '' }])
  })
})

describe('TC-011-01 購物車只存在本機', () => {
  it('商家暫停接單時仍可加入購物車：存在 localStorage，沒有任何寫入請求', async () => {
    const api = await openMenu(1, { accepting: false })
    expect(screen.getByRole('alert').textContent).toBe('商家目前不接單')
    expect(btn('加入購物車：雞腿飯').disabled).toBe(false)
    fireEvent.click(btn('加入購物車：雞腿飯'))
    await tick()
    expect(screen.getByText('已加入購物車：雞腿飯')).toBeTruthy()
    expect(storedCart()).toEqual({ merchantId: 1, merchantName: '一餐便當', lines: [{ productId: 11, name: '雞腿飯', unitPrice: 100, quantity: 1, note: '' }] })
    expect(api.writes()).toEqual([])
  })
})

describe('TC-011-02 數量與備註的邊界值（前端）', () => {
  it.each(['0', '21', '1.5', 'abc', '', '-1'])('菜單加入數量 "%s"：顯示訊息，購物車不變', async (qty) => {
    await openMenu(1)
    fireEvent.change(screen.getByLabelText('雞腿飯 數量'), { target: { value: qty } })
    fireEvent.click(btn('加入購物車：雞腿飯'))
    expect(screen.getByRole('alert').textContent).toBe('數量必須是 1～20 的整數')
    expect(storedCart()).toBeNull()
  })

  it('購物車已有 15 份，再加 6 份：超過 20 被拒，購物車不變；加 5 份可以', async () => {
    seedCart({ merchantId: 1, merchantName: '一餐便當', lines: [{ productId: 11, name: '雞腿飯', unitPrice: 100, quantity: 15, note: '' }] })
    await openMenu(1)
    fireEvent.change(screen.getByLabelText('雞腿飯 數量'), { target: { value: '6' } })
    fireEvent.click(btn('加入購物車：雞腿飯'))
    expect(screen.getByRole('alert').textContent).toBe('數量必須是 1～20 的整數（購物車內已有 15 份）')
    expect(storedCart()!.lines[0].quantity).toBe(15)
    fireEvent.change(screen.getByLabelText('雞腿飯 數量'), { target: { value: '5' } })
    fireEvent.click(btn('加入購物車：雞腿飯'))
    expect(storedCart()!.lines[0].quantity).toBe(20)
  })

  it.each(['0', '21', '1.5', ' '])('購物車改數量為 "%s"：顯示訊息，儲存的數量不變', async (qty) => {
    seedCart(cart())
    await openCart()
    fireEvent.change(screen.getByLabelText('雞腿飯 數量'), { target: { value: qty } })
    expect(lineCard('雞腿飯').getByRole('alert').textContent).toBe('數量必須是 1～20 的整數')
    expect(storedCart()!.lines[0].quantity).toBe(2)
  })

  it('備註 101 個字元（emoji 以 code point 計）被拒，100 個可以', async () => {
    seedCart(cart())
    await openCart()
    const note = screen.getByLabelText('雞腿飯 備註')
    fireEvent.change(note, { target: { value: '😀'.repeat(101) } })
    expect(lineCard('雞腿飯').getByRole('alert').textContent).toBe('備註不可超過 100 字')
    expect(storedCart()!.lines[0].note).toBe('')
    fireEvent.change(note, { target: { value: '😀'.repeat(100) } })
    expect(lineCard('雞腿飯').queryByRole('alert')).toBeNull()
    expect(storedCart()!.lines[0].note).toBe('😀'.repeat(100))
    expect(lineCard('雞腿飯').getByText('備註（100/100）')).toBeTruthy()
  })

  it('有待確認的送單時購物車鎖定：數量、備註、移除都停用', async () => {
    seedCart(cart())
    seedPending(pendingOf(cart()))
    new FakeApi('STUDENT').on('GET', /^\/orders\/by-submission\//, () => new Response(JSON.stringify({ code: 'NOT_FOUND', message: '尚未查到訂單' }), { status: 404 }))
    mountApp('#/student/cart')
    await tick()
    expect((screen.getByLabelText('雞腿飯 數量') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByLabelText('雞腿飯 備註') as HTMLInputElement).disabled).toBe(true)
    expect(btn('移除 雞腿飯').disabled).toBe(true)
  })
})

describe('TC-012-01 合計等於各筆小計之和', () => {
  it('小計 = 單價 × 數量，合計 = 小計之和', async () => {
    seedCart(cart())
    await openCart()
    expect(screen.getByLabelText('雞腿飯 小計').textContent).toBe('小計 NT$ 200')
    expect(screen.getByLabelText('紅茶 小計').textContent).toBe('小計 NT$ 25')
    expect(screen.getByTestId('cart-total').textContent).toBe('NT$ 225')
  })

  it('改數量後小計與合計立即更新', async () => {
    seedCart(cart())
    await openCart()
    fireEvent.change(screen.getByLabelText('紅茶 數量'), { target: { value: '4' } })
    expect(screen.getByLabelText('紅茶 小計').textContent).toBe('小計 NT$ 100')
    expect(screen.getByTestId('cart-total').textContent).toBe('NT$ 300')
  })

  it('移除明細後合計扣除該筆；全部移除後顯示購物車是空的', async () => {
    seedCart(cart())
    await openCart()
    fireEvent.click(btn('移除 紅茶'))
    expect(screen.getByTestId('cart-total').textContent).toBe('NT$ 200')
    fireEvent.click(btn('移除 雞腿飯'))
    expect(screen.getByText('購物車是空的。')).toBeTruthy()
    expect(storedCart()).toBeNull()
  })
})

describe('TC-009-04 可用量 0 不能加入購物車', () => {
  it('售完商品顯示「售完」，數量與加入按鈕停用；其他商品顯示剩餘份數', async () => {
    await openMenu(1)
    const soldOut = within(screen.getByText('售完品').closest('li') as HTMLElement)
    expect(soldOut.getByText('售完', { exact: true })).toBeTruthy()
    expect((soldOut.getByRole('button', { name: '加入購物車：售完品' }) as HTMLButtonElement).disabled).toBe(true)
    expect((soldOut.getByLabelText('售完品 數量') as HTMLInputElement).disabled).toBe(true)
    expect(screen.getByText('剩 5 份')).toBeTruthy()
  })
})

describe('TC-005-01 商家暫停接單（菜單）', () => {
  it('顯示「商家目前不接單」', async () => {
    await openMenu(1, { accepting: false })
    expect(screen.getByRole('alert').textContent).toBe('商家目前不接單')
  })
})

describe('TC-011-02 加入購物車不呼叫伺服器、不扣可用量', () => {
  it('加入、改數量、改備註、移除：都只寫 localStorage，沒有任何寫入請求', async () => {
    const api = await openMenu(1)
    fireEvent.click(btn('加入購物車：雞腿飯'))
    expect(screen.getByRole('status').textContent).toBe('已加入購物車：雞腿飯')
    expect(screen.getByRole('link', { name: '前往購物車' }).getAttribute('href')).toBe('#/student/cart')
    window.location.hash = '#/student/cart'
    await tick()
    expect(screen.getByRole('heading', { name: '購物車' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('雞腿飯 數量'), { target: { value: '3' } })
    fireEvent.change(screen.getByLabelText('雞腿飯 備註'), { target: { value: '不要辣' } })
    fireEvent.click(btn('移除 雞腿飯'))
    expect(api.writes()).toEqual([])
    expect(api.calls.every((c) => c.method === 'GET')).toBe(true)
  })
})

describe('TC-N01-01 菜單內容以純文字顯示', () => {
  it('商品名稱、取餐說明含 HTML 時照原字顯示，不產生元素', async () => {
    await openMenu(1, {
      pickupInstructions: '<img src=x onerror=alert(1)>',
      products: [{ id: 11, name: '<script>alert(1)</script>', unitPrice: 10, available: 1 }],
    })
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy()
    expect(screen.getByText('<script>alert(1)</script>')).toBeTruthy()
    expect(document.querySelectorAll('main img, main script')).toHaveLength(0)
  })
})
