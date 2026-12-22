import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { jsonResponse, mockFetch } from '../test-utils'
import { AppRoutes } from './App'
import { api } from '../api/client'
import { AuthProvider } from '../auth/AuthProvider'
import { matchRoute, parseHash } from './router'
import type { RouteDef } from './router'
import { useEffect } from 'react'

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

const unauthenticated = () => jsonResponse(401, { code: 'UNAUTHENTICATED', message: '請先登入' })

/** 開啟時讀取 /data，按鈕送出 /save、/slow 的頁面 */
function ApiPage() {
  useEffect(() => {
    api.get('/data').catch(() => {})
  }, [])
  return (
    <>
      <p>學生首頁</p>
      <button onClick={() => void api.post('/save').catch(() => {})}>儲存</button>
      <button onClick={() => void api.post('/slow').catch(() => {})}>慢的請求</button>
    </>
  )
}

describe('使用中 Session 失效', () => {
  const flush = async () => {
    for (let i = 0; i < 3; i++) await act(async () => {})
  }
  const click = async (name: string) => {
    fireEvent.click(screen.getByRole('button', { name }))
    await flush()
  }
  /** respond 決定 /auth/* 以外的回應；state.loggedIn 決定 /auth/me */
  async function openApiPage(respond: (path: string) => Response | Promise<Response>) {
    const state = { loggedIn: true }
    mockFetch((req) => {
      if (req.path === '/auth/me') return state.loggedIn ? jsonResponse(200, account('STUDENT')) : unauthenticated()
      if (req.path === '/auth/code') return jsonResponse(202)
      if (req.path === '/auth/login') {
        state.loggedIn = true
        return jsonResponse(200, { role: 'STUDENT' })
      }
      return respond(req.path)
    })
    window.location.hash = '#/student'
    render(
      <AuthProvider>
        <AppRoutes routes={[{ path: '/student', render: () => <ApiPage /> }]} />
      </AuthProvider>,
    )
    await flush()
    return state
  }

  it.each([
    ['開啟頁面後的第一個查詢', '/data'],
    ['之後的操作', '/save'],
  ])('任何 API 回 401 就導回 #/login 並顯示登入已失效：%s', async (_label, failing) => {
    await openApiPage((path) => (path === failing ? unauthenticated() : jsonResponse(200, {})))
    if (failing === '/save') {
      expect(window.location.hash).toBe('#/student')
      await click('儲存')
    }
    expect(window.location.hash).toBe('#/login')
    expect(screen.getByRole('alert').textContent).toBe('登入已失效，請重新登入')
    expect(screen.queryByText('學生首頁')).toBeNull()
  })

  it.each([403, 404, 409, 500])('回 %i 不影響登入狀態', async (status) => {
    await openApiPage(() => jsonResponse(status, { code: 'X', message: 'x' }))
    await click('儲存')
    expect(window.location.hash).toBe('#/student')
    expect(screen.getByText('學生首頁')).toBeTruthy()
  })

  it('重新登入後，上一次登入的請求才回 401：不會再被導回登入頁', async () => {
    let finishSlow!: (r: Response) => void
    const slow = new Promise<Response>((r) => (finishSlow = r))
    const state = await openApiPage((path) => (path === '/slow' ? slow : path === '/save' ? unauthenticated() : jsonResponse(200, {})))
    await click('慢的請求')
    state.loggedIn = false
    await click('儲存')
    expect(window.location.hash).toBe('#/login')

    fireEvent.change(screen.getByLabelText('電子郵件'), { target: { value: 'x@school.edu' } })
    await click('寄送驗證碼')
    fireEvent.change(screen.getByLabelText('驗證碼'), { target: { value: '123456' } })
    await click('登入')
    expect(window.location.hash).toBe('#/student')
    finishSlow(unauthenticated())
    await flush()
    expect(window.location.hash).toBe('#/student')
    expect(screen.getByText('學生首頁')).toBeTruthy()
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
