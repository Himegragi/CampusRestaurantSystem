import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse, mockFetch } from '../test-utils'
import { MerchantsPage } from './MerchantsPage'

afterEach(() => vi.unstubAllGlobals())

const summary = { id: 3, name: '早餐店', location: '一樓', accepting: false }

describe('管理端商家', () => {
  it('名稱 31 字被擋下，不送請求', async () => {
    const { calls } = mockFetch(() => jsonResponse(200, []))
    render(<MerchantsPage />)
    await screen.findByText('還沒有商家')
    fireEvent.change(screen.getByLabelText('名稱'), { target: { value: 'x'.repeat(31) } })
    fireEvent.click(screen.getByRole('button', { name: '新增商家' }))
    expect(await screen.findByText('商家名稱不可超過 30 字')).toBeTruthy()
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0)
  })

  it('新增商家只送有填的欄位，之後重新載入並顯示暫停接單', async () => {
    let list: unknown[] = []
    const { calls } = mockFetch((req) => {
      if (req.method === 'POST') {
        list = [summary]
        return jsonResponse(201, { merchantId: 3 })
      }
      return jsonResponse(200, list)
    })
    render(<MerchantsPage />)
    await screen.findByText('還沒有商家')
    fireEvent.change(screen.getByLabelText('名稱'), { target: { value: ' 早餐店 ' } })
    fireEvent.change(screen.getByLabelText('位置'), { target: { value: '一樓' } })
    fireEvent.click(screen.getByRole('button', { name: '新增商家' }))
    expect(await screen.findByText('已新增商家')).toBeTruthy()
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ name: '早餐店', location: '一樓' })
    expect(await screen.findByText('暫停接單')).toBeTruthy()
  })

  it('編輯會載入目前的值，只送有變的欄位', async () => {
    const { calls } = mockFetch((req) => {
      if (req.method === 'PATCH') return jsonResponse(200, { ...summary, name: '新早餐店', pickupInstructions: '櫃台' })
      if (req.path === '/merchants/3/menu') {
        return jsonResponse(200, { ...summary, pickupInstructions: '櫃台', products: [] })
      }
      return jsonResponse(200, [summary])
    })
    render(<MerchantsPage />)
    fireEvent.click(await screen.findByRole('button', { name: '編輯 早餐店' }))
    const name = (await screen.findByDisplayValue('早餐店')) as HTMLInputElement
    expect((screen.getByDisplayValue('一樓') as HTMLInputElement).value).toBe('一樓')
    expect((screen.getByDisplayValue('櫃台') as HTMLInputElement).value).toBe('櫃台')
    fireEvent.change(name, { target: { value: '新早餐店' } })
    fireEvent.click(screen.getByRole('button', { name: '儲存' }))
    await vi.waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    const patch = calls.find((c) => c.method === 'PATCH')!
    expect(patch.path).toBe('/admin/merchants/3')
    expect(patch.body).toEqual({ name: '新早餐店' })
  })
})
