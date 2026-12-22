import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Product } from '../api/types'
import { jsonResponse, mockFetch } from '../test-utils'
import type { MockRequest } from '../test-utils'
import { ProductsPage } from './ProductsPage'

const prod = (id: number, extra: Partial<Product> = {}): Product => ({
  id,
  merchantId: 1,
  name: `餐點${id}`,
  unitPrice: 50,
  listed: true,
  available: 5,
  ...extra,
})
const posts = (calls: MockRequest[], method = 'POST') => calls.filter((c) => c.method === method)

afterEach(() => vi.unstubAllGlobals())

function fill(name: string, price: string, available = '3') {
  fireEvent.change(screen.getByLabelText('名稱'), { target: { value: name } })
  fireEvent.change(screen.getByLabelText('單價'), { target: { value: price } })
  fireEvent.change(screen.getByLabelText('可用量'), { target: { value: available } })
}

describe('商品管理', () => {
  it('單價 0、10000、1.5 在前端擋下', async () => {
    const { calls } = mockFetch(() => jsonResponse(200, []))
    render(<ProductsPage />)
    await screen.findByText('還沒有商品')
    for (const bad of ['0', '10000', '1.5']) {
      fill('蛋餅', bad)
      fireEvent.click(screen.getByRole('button', { name: '新增' }))
      expect(await screen.findByText('單價必須是 1～9999 的整數')).toBeTruthy()
    }
    expect(posts(calls)).toHaveLength(0)
  })

  it('有效資料送出正確內容並顯示在列表', async () => {
    const { calls } = mockFetch((req) =>
      req.method === 'POST' ? jsonResponse(201, prod(9, { name: '蛋餅', unitPrice: 35, available: 3 })) : jsonResponse(200, []),
    )
    render(<ProductsPage />)
    await screen.findByText('還沒有商品')
    fill(' 蛋餅 ', '35')
    fireEvent.click(screen.getByRole('button', { name: '新增' }))
    expect(await screen.findByText('已新增商品')).toBeTruthy()
    expect(posts(calls)[0].path).toBe('/merchant/products')
    expect(posts(calls)[0].body).toEqual({ name: '蛋餅', unitPrice: 35, available: 3, listed: true })
    expect(screen.getByText('蛋餅')).toBeTruthy()
  })

  it('名稱超過 50 字被擋下', async () => {
    const { calls } = mockFetch(() => jsonResponse(200, []))
    render(<ProductsPage />)
    await screen.findByText('還沒有商品')
    fill('x'.repeat(51), '10')
    fireEvent.click(screen.getByRole('button', { name: '新增' }))
    expect(await screen.findByText('商品名稱不可超過 50 字')).toBeTruthy()
    expect(posts(calls)).toHaveLength(0)
  })

  it('內嵌編輯只送有變的欄位', async () => {
    const { calls } = mockFetch((req) =>
      req.method === 'PATCH' ? jsonResponse(200, prod(1, { unitPrice: 60 })) : jsonResponse(200, [prod(1)]),
    )
    render(<ProductsPage />)
    await screen.findByText('餐點1')
    fireEvent.click(screen.getByRole('button', { name: '編輯' }))
    fireEvent.change(screen.getByLabelText('編輯單價'), { target: { value: '60' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    expect(await screen.findByText('NT$ 60')).toBeTruthy()
    expect(posts(calls, 'PATCH')[0].path).toBe('/merchant/products/1')
    expect(posts(calls, 'PATCH')[0].body).toEqual({ unitPrice: 60 })
  })

  it('可用量超過上限時仍可改價，修改可用量仍須符合上限', async () => {
    const product = prod(1, { available: 10000 })
    const { calls } = mockFetch((req) =>
      req.method === 'PATCH' ? jsonResponse(200, { ...product, unitPrice: 60 }) : jsonResponse(200, [product]),
    )
    render(<ProductsPage />)
    await screen.findByText('餐點1')
    fireEvent.click(screen.getByRole('button', { name: '編輯' }))
    fireEvent.change(screen.getByLabelText('編輯單價'), { target: { value: '60' } })
    fireEvent.change(screen.getByLabelText('編輯可用量'), { target: { value: '10001' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    expect(screen.getByText('可用量必須是 0～9999 的整數')).toBeTruthy()
    expect(posts(calls, 'PATCH')).toHaveLength(0)
    fireEvent.change(screen.getByLabelText('編輯可用量'), { target: { value: '10000' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    await screen.findByText('NT$ 60')
    expect(posts(calls, 'PATCH').map((req) => req.body)).toEqual([{ unitPrice: 60 }])
  })

  it('可用量歸零後仍是上架', async () => {
    const { calls } = mockFetch((req) =>
      req.method === 'PATCH' ? jsonResponse(200, prod(1, { available: 0 })) : jsonResponse(200, [prod(1, { available: 1 })]),
    )
    render(<ProductsPage />)
    await screen.findByText('餐點1')
    fireEvent.click(screen.getByRole('button', { name: '餐點1 可用量減 1' }))
    expect(await screen.findByText('可用量 0')).toBeTruthy()
    expect(posts(calls, 'PATCH')[0].body).toEqual({ available: 0 })
    const rowEl = screen.getByText('餐點1').closest('tr') as HTMLElement
    expect(within(rowEl).getByText('上架')).toBeTruthy()
    expect(within(rowEl).queryByText('下架')).toBeNull()
  })
})
