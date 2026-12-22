import type { ReactNode } from 'react'
import { Link } from '../app/router'
import { useAuth } from '../auth/AuthProvider'
import { cartCount } from './storage'
import { useStored } from './useStored'
import './student.css'

/** 學生導覽列：商家／購物車（數量）／我的訂單 */
export function StudentShell({ children }: { children: ReactNode }) {
  const auth = useAuth()
  const accountId = auth.account?.accountId
  return (
    <div className="student">
      <nav className="student-nav" aria-label="學生功能">
        <Link to="/student" className="student-nav__link">
          商家
        </Link>
        {accountId !== undefined ? <CartLink accountId={accountId} /> : null}
        <Link to="/student/orders" className="student-nav__link">
          我的訂單
        </Link>
      </nav>
      {children}
    </div>
  )
}

function CartLink({ accountId }: { accountId: number }) {
  const { cart, pending } = useStored(accountId)
  const n = cartCount(cart)
  return (
    <Link to="/student/cart" className="student-nav__link">
      <span className="student-nav__label">購物車</span>{n > 0 ? <span className="badge student-nav__count"> {n}</span> : null}
      {pending ? <span className="badge badge--warning student-nav__count">結果待確認</span> : null}
    </Link>
  )
}
