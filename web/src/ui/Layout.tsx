import type { ReactNode } from 'react'
import { useAuth } from '../auth/AuthProvider'
import type { Area } from '../app/roles'
import { ActionStatus } from './ActionStatus'
import { roleLabel } from './format'
import { useAction } from './useAction'

/**
 * 共用外框：標題列（校園點餐、目前帳號與角色、登出）加上內容區。
 * area 決定版面：student 針對手機（≥360 px），merchant／admin 針對桌機（≥1024 px）。
 */
export function Layout({ area, children }: { area: Area | 'public'; children: ReactNode }) {
  const auth = useAuth()
  const logout = useAction(() => auth.logout())
  const account = auth.account
  return (
    <div className={`app app--${area}`}>
      <header className="app__header">
        <div className="app__header-inner">
          <span className="app__brand">校園點餐</span>
          {account && (
            <div className="app__user">
              <span className="app__account">
                <span className="app__email">{account.email}</span>
                <span className="badge">{roleLabel[account.role]}</span>
              </span>
              <button
                className="btn btn--small"
                type="button"
                onClick={() => void logout.run()}
                disabled={logout.pending}
              >
                登出
              </button>
            </div>
          )}
        </div>
        <ActionStatus state={logout.state} />
      </header>
      <main className="app__content">{children}</main>
    </div>
  )
}
