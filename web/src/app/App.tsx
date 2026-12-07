import { useMemo } from 'react'
import type { ReactNode } from 'react'
import { LoginPage } from '../auth/LoginPage'
import { AuthProvider, useAuth } from '../auth/AuthProvider'
import { Layout } from '../ui/Layout'
import { areaOf, homeFor, roleArea } from './roles'
import { Redirect, matchRoute, useRoute } from './router'
import type { RouteDef } from './router'
import { allRoutes } from './routes'

export function AppRoutes({ routes = allRoutes }: { routes?: readonly RouteDef[] }): ReactNode {
  const auth = useAuth()
  const { path, query } = useRoute()
  const matched = useMemo(() => matchRoute(routes, path), [routes, path])

  if (auth.status === 'loading') {
    return (
      <Layout area="public">
        <p className="status status--loading" role="status">
          載入中…
        </p>
      </Layout>
    )
  }

  if (auth.status === 'anonymous' || !auth.account) {
    if (path !== '/login') return <Redirect to="/login" />
    return (
      <Layout area="public">
        <LoginPage />
      </Layout>
    )
  }

  const role = auth.account.role
  const home = homeFor(role)
  // 已登入者不需要登入頁；未知路徑或別的角色的區域一律回自己的首頁
  if (path === '/login' || !matched || areaOf(path) !== roleArea[role]) {
    return <Redirect to={home} />
  }
  return (
    <Layout area={roleArea[role]}>
      <div key={path}>{matched.route.render({ params: matched.params, query })}</div>
    </Layout>
  )
}

export function App() {
  return (
    <AuthProvider>
      <AppRoutes />
    </AuthProvider>
  )
}
