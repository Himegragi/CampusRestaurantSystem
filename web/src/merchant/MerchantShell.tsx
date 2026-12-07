import type { ReactNode } from 'react'
import { Link } from '../app/router'
import './merchant.css'

const items = [
  { to: '/merchant', label: '訂單' },
  { to: '/merchant/products', label: '商品' },
  { to: '/merchant/settings', label: '店家設定' },
]

/** 商家區共用外框：導覽列加頁面標題 */
export function MerchantShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="merchant">
      <nav className="subnav" aria-label="商家選單">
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
