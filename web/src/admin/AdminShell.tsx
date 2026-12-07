import type { ReactNode } from 'react'
import { Link } from '../app/router'
import './admin.css'

const items = [
  { to: '/admin', label: '商家' },
  { to: '/admin/accounts', label: '帳號' },
]

/** 管理端共用外框：導覽列加頁面標題 */
export function AdminShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="admin">
      <nav className="subnav" aria-label="管理選單">
        {items.map((i) => (
          <Link key={i.to} to={i.to}>
            {i.label}
          </Link>
        ))}
      </nav>
      <h1>{title}</h1>
      {children}
    </div>
  )
}
