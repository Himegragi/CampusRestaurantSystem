import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse, mockFetch } from '../test-utils'
import { AppRoutes } from './App'
import { AuthProvider } from '../auth/AuthProvider'
import { matchRoute, parseHash } from './router'
import type { RouteDef } from './router'

const account = (role: string) => ({ accountId: 1, email: 'x@school.edu', role, merchantId: null })

const routes: RouteDef[] = [
  { path: '/student', render: () => <p>學生首頁</p> },
  { path: '/student/orders/:id', render: ({ params }) => <p>訂單 {params.id}</p> },
  { path: '/merchant', render: () => <p>商家首頁</p> },
  { path: '/admin', render: () => <p>管理端首頁</p> },
]

async function open(role: string | null, hash: string) {
  mockFetch((req) => {
    if (req.path === '/auth/me')
      return role ? jsonResponse(200, account(role)) : jsonResponse(401, { code: 'UNAUTHENTICATED', message: '請先登入' })
    if (req.path === '/auth/logout') return jsonResponse(204)
    return jsonResponse(404, { code: 'NOT_FOUND', message: '找不到資源' })
  })
  window.location.hash = hash
  render(
    <AuthProvider>
      <AppRoutes routes={routes} />
    </AuthProvider>,
  )
  await act(async () => {})
  await act(async () => {})
}

afterEach(() => {
  vi.unstubAllGlobals()
  window.location.hash = ''
})

describe('router', () => {
  it('parseHash 與 matchRoute', () => {
    expect(parseHash('#/student/orders/12?x=1')).toMatchObject({ path: '/student/orders/12' })
    expect(parseHash('').path).toBe('/')
    expect(matchRoute(routes, '/student/orders/a%20b')?.params).toEqual({ id: 'a b' })
    expect(matchRoute(routes, '/student/nope')).toBeNull()
  })
})

describe('角色導向', () => {
  it('未登入一律到 #/login', async () => {
    await open(null, '#/student')
    expect(window.location.hash).toBe('#/login')
    expect(screen.getByRole('heading', { name: '登入' })).toBeTruthy()
  })

  it.each([
    ['STUDENT', '#/merchant', '#/student', '學生首頁'],
    ['MERCHANT', '#/admin', '#/merchant', '商家首頁'],
    ['ADMIN', '#/student', '#/admin', '管理端首頁'],
    ['STUDENT', '#/login', '#/student', '學生首頁'],
    ['MERCHANT', '#/nowhere', '#/merchant', '商家首頁'],
  ])('%s 開啟 %s 會導向 %s', async (role, from, to, text) => {
    await open(role, from)
    expect(window.location.hash).toBe(to)
    expect(screen.getByText(text)).toBeTruthy()
  })

  it('自己區域內的帶參數路徑可顯示，並在標題列顯示帳號與角色', async () => {
    await open('STUDENT', '#/student/orders/42')
    expect(screen.getByText('訂單 42')).toBeTruthy()
    expect(screen.getByText('x@school.edu')).toBeTruthy()
    expect(screen.getByText('學生')).toBeTruthy()
  })

  it('登出後回到登入頁', async () => {
    await open('STUDENT', '#/student')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '登出' }))
    })
    await act(async () => {})
    expect(window.location.hash).toBe('#/login')
  })
})
