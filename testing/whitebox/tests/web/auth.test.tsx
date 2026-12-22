import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ACCOUNTS, deferred, FakeApi, json, LOADING, mountApp, netFail, NETWORK, tick } from '../../support/web/fake-api'
import { cart, seedCart, storedCart, storedPending } from '../../support/web/student'

// C：登入頁與路由守衛（web/src/auth/LoginPage.tsx、web/src/app/App.tsx）

beforeEach(() => {
  vi.useFakeTimers()
})

const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement

async function toCodeStep(api: FakeApi, address = 'stu@campus.test') {
  mountApp('#/login')
  await tick()
  fireEvent.change(screen.getByLabelText('電子郵件'), { target: { value: `  ${address} ` } })
  fireEvent.click(button('寄送驗證碼'))
  await tick()
  return api
}

describe('TC-002-01 未登入不能使用受保護功能（畫面）', () => {
  it.each(['#/student', '#/student/cart', '#/student/orders/5', '#/merchant', '#/merchant/products', '#/admin', '#/admin/accounts', '#/nowhere'])(
    '%s 導向 #/login，除了 /auth/me 不呼叫其他 API',
    async (hash) => {
      const api = new FakeApi(null)
      mountApp(hash)
      await tick()
      expect(window.location.hash).toBe('#/login')
      expect(screen.getByRole('heading', { name: '登入' })).toBeTruthy()
      expect(api.calls.map((c) => c.path)).toEqual(['/auth/me'])
    },
  )

  it('Session 失效時（/auth/me 401）不顯示錯誤訊息；其他錯誤（500）才顯示伺服器訊息', async () => {
    new FakeApi(null)
    const first = mountApp('#/login')
    await tick()
    expect(screen.queryByRole('alert')).toBeNull()
    first.unmount()
    new FakeApi(null).on('GET', '/auth/me', () => json(500, { code: 'INTERNAL_ERROR', message: '系統發生錯誤，請稍後再試' }))
    mountApp('#/student')
    await tick()
    expect(window.location.hash).toBe('#/login')
    expect(screen.getByRole('alert').textContent).toBe('系統發生錯誤，請稍後再試')
  })

  it('登出：送出 POST /auth/logout 後回到登入頁', async () => {
    const api = new FakeApi('STUDENT').on('GET', '/merchants', []).on('POST', '/auth/logout', () => new Response(null, { status: 204 }))
    mountApp('#/student')
    await tick()
    fireEvent.click(button('登出'))
    await tick()
    expect(api.writes().map((c) => [c.method, c.path, c.body])).toEqual([['POST', '/auth/logout', {}]])
    expect(window.location.hash).toBe('#/login')
  })
})

describe('TC-002-01 使用中 Session 失效（畫面）', () => {
  const expired = () => json(401, { code: 'UNAUTHENTICATED', message: '請先登入' })
  const expectLoginPage = () => {
    expect(window.location.hash).toBe('#/login')
    expect(screen.getByRole('heading', { name: '登入' })).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe('登入已失效，請重新登入')
  }

  it.each([
    ['STUDENT', '#/student/orders'],
    ['MERCHANT', '#/merchant'],
    ['MERCHANT', '#/merchant/products'],
    ['MERCHANT', '#/merchant/settings'],
    ['ADMIN', '#/admin'],
    ['ADMIN', '#/admin/accounts'],
  ] as const)('%s 在 %s 查詢時收到 401：導回登入頁並說明，之後不再查詢', async (role, hash) => {
    const api = new FakeApi(role).on('GET', /^\/(merchants|merchant|admin|orders)/, expired)
    mountApp(hash)
    await tick()
    expectLoginPage()
    const calls = api.calls.length
    await tick(30_000)
    expect(api.calls.length).toBe(calls)
  })

  it('訂單頁開著時失效：下一次輪詢收到 401 就導回登入頁', async () => {
    let valid = true
    new FakeApi('STUDENT').on('GET', /^\/orders/, () => (valid ? json(200, []) : expired()))
    mountApp('#/student/orders')
    await tick()
    expect(window.location.hash).toBe('#/student/orders')
    valid = false
    await tick(5_000)
    expectLoginPage()
  })

  it.each([
    ['確認帳號時', '/auth/me', 0],
    ['送出訂單時', '/orders', 1],
  ])('送單在%s收到 401：導回登入頁，購物車保留、沒有待確認的送單', async (_label, failing, posts) => {
    seedCart(cart())
    const api = new FakeApi('STUDENT').on('POST', '/orders', expired)
    mountApp('#/student/cart')
    await tick()
    if (failing === '/auth/me') api.on('GET', '/auth/me', expired)
    fireEvent.click(button('送出訂單'))
    await tick()
    expectLoginPage()
    expect(api.writes()).toHaveLength(posts)
    expect(storedCart()).toEqual(cart())
    expect(storedPending()).toBeNull()
  })

  it('403 不算登入失效，留在原頁顯示伺服器訊息', async () => {
    new FakeApi('MERCHANT').on('GET', /^\/merchant/, () => json(403, { code: 'FORBIDDEN', message: '沒有權限' }))
    mountApp('#/merchant/settings')
    await tick()
    expect(window.location.hash).toBe('#/merchant/settings')
    expect(screen.getByRole('alert').textContent).toBe('沒有權限')
  })
})

describe('TC-002-02 各角色只能進自己的區域（畫面）', () => {
  it.each([
    ['STUDENT', '#/admin', '#/student'],
    ['STUDENT', '#/merchant/products', '#/student'],
    ['MERCHANT', '#/student/cart', '#/merchant'],
    ['MERCHANT', '#/admin/accounts', '#/merchant'],
    ['ADMIN', '#/merchant', '#/admin'],
    ['ADMIN', '#/login', '#/admin'],
  ] as const)('%s 開 %s → %s', async (role, hash, home) => {
    new FakeApi(role).on('GET', /^\/(merchants|merchant|admin|orders)/, [])
    mountApp(hash)
    await tick()
    expect(window.location.hash).toBe(home)
  })
})

describe('TC-001-03 60 秒內不能重寄（畫面依 Retry-After 倒數）', () => {
  it('寄出成功：顯示已寄出，重寄按鈕停用 60 秒，滿 60 秒才可按', async () => {
    const api = new FakeApi(null).on('POST', '/auth/code', () => new Response(null, { status: 202 }))
    await toCodeStep(api)
    expect(api.writes()[0].body).toEqual({ email: 'stu@campus.test' })
    expect(screen.getByText('驗證碼已寄出，請到信箱查看')).toBeTruthy()
    expect(screen.getByText('60 秒後可重寄')).toBeTruthy()
    await tick(59_000)
    expect(button('重新寄送驗證碼').disabled).toBe(true)
    await tick(1_000)
    expect(button('重新寄送驗證碼').disabled).toBe(false)
  })

  it('429 Retry-After: 37：進入輸入驗證碼步驟，倒數 37 秒，歸零後可重寄並送出請求', async () => {
    const api = new FakeApi(null).on('POST', '/auth/code', () =>
      json(429, { code: 'RESEND_TOO_SOON', message: '請稍後再重新寄送驗證碼' }, { 'Retry-After': '37' }),
    )
    await toCodeStep(api)
    expect(screen.getByText('37 秒後可重寄')).toBeTruthy()
    expect(screen.getAllByText('請稍後再重新寄送驗證碼').length).toBeGreaterThan(0)
    expect(button('重新寄送驗證碼').disabled).toBe(true)
    await tick(36_000)
    expect(screen.getByText('1 秒後可重寄')).toBeTruthy()
    expect(button('重新寄送驗證碼').disabled).toBe(true)
    await tick(1_000)
    expect(screen.queryByText(/秒後可重寄/)).toBeNull()
    fireEvent.click(button('重新寄送驗證碼'))
    await tick()
    expect(api.count('POST', '/auth/code')).toBe(2)
  })

  it('503 寄信失敗：留在輸入信箱步驟，依 Retry-After 倒數，期間不能再寄', async () => {
    const api = new FakeApi(null).on('POST', '/auth/code', () =>
      json(503, { code: 'EMAIL_SEND_FAILED', message: '驗證碼寄送失敗，請稍後再試' }, { 'Retry-After': '30' }),
    )
    await toCodeStep(api)
    expect(screen.getByText('驗證碼寄送失敗，請稍後再試')).toBeTruthy()
    expect(screen.getByText('請於 30 秒後再試')).toBeTruthy()
    expect(button('寄送驗證碼').disabled).toBe(true)
    await tick(30_000)
    expect(button('寄送驗證碼').disabled).toBe(false)
  })
})

describe('TC-001-01 登入成功後依角色進入首頁', () => {
  it.each([
    ['STUDENT', '#/student'],
    ['MERCHANT', '#/merchant'],
    ['ADMIN', '#/admin'],
  ] as const)('%s 登入 → %s', async (role, home) => {
    let loggedIn = false
    const api = new FakeApi(null)
      .on('POST', '/auth/code', () => new Response(null, { status: 202 }))
      .on('POST', '/auth/login', () => {
        loggedIn = true
        return json(200, { role })
      })
      .on('GET', '/auth/me', () => (loggedIn ? json(200, ACCOUNTS[role]) : json(401, { code: 'UNAUTHENTICATED', message: '請先登入' })))
      .on('GET', /^\/(merchants|merchant|admin)/, [])
    await toCodeStep(api)
    fireEvent.change(screen.getByLabelText('驗證碼'), { target: { value: ' 012345 ' } })
    fireEvent.click(button('登入'))
    await tick()
    expect(api.writes().at(-1)).toMatchObject({ path: '/auth/login', body: { email: 'stu@campus.test', code: '012345' } })
    expect(window.location.hash).toBe(home)
  })
})

describe('TC-N06-01 登入顯示處理中，伺服器確認前不進入系統', () => {
  it('登入請求未回應：顯示處理中、按鈕停用、仍在登入頁；回應 200 後才進入', async () => {
    const pending = deferred()
    let loggedIn = false
    const api = new FakeApi(null)
      .on('POST', '/auth/code', () => new Response(null, { status: 202 }))
      .on('POST', '/auth/login', () => pending.promise)
      .on('GET', '/auth/me', () => (loggedIn ? json(200, ACCOUNTS.STUDENT) : json(401, { code: 'UNAUTHENTICATED', message: '請先登入' })))
      .on('GET', '/merchants', [])
    await toCodeStep(api)
    fireEvent.change(screen.getByLabelText('驗證碼'), { target: { value: '123456' } })
    fireEvent.click(button('登入'))
    await tick()
    expect(screen.getByText(LOADING)).toBeTruthy()
    expect(button('登入').disabled).toBe(true)
    await tick(5_000)
    expect(window.location.hash).toBe('#/login')
    loggedIn = true
    pending.resolve(json(200, { role: 'STUDENT' }))
    await tick()
    expect(window.location.hash).toBe('#/student')
  })

  it('422 顯示伺服器訊息；斷線顯示「連線中斷，結果未確認」；都留在登入頁', async () => {
    const api = new FakeApi(null)
      .on('POST', '/auth/code', () => new Response(null, { status: 202 }))
      .sequence('POST', '/auth/login', [() => json(422, { code: 'CODE_INVALID', message: '驗證碼錯誤或已失效' }), netFail])
    await toCodeStep(api)
    fireEvent.change(screen.getByLabelText('驗證碼'), { target: { value: '123456' } })
    fireEvent.click(button('登入'))
    await tick()
    expect(screen.getByRole('alert').textContent).toBe('驗證碼錯誤或已失效')
    fireEvent.click(button('登入'))
    await tick()
    expect(screen.getByText(NETWORK)).toBeTruthy()
    expect(window.location.hash).toBe('#/login')
  })
})
