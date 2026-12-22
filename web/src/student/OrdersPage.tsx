import { Link, navigate } from '../app/router'
import type { OrderView } from '../api/types'
import { api } from '../api/client'
import { StaleNotice } from '../ui/StaleNotice'
import { formatMoney, formatTime, orderStatusLabel } from '../ui/format'
import { usePolling, type PollingResult } from '../ui/usePolling'
import { StudentShell } from './StudentShell'
import { errorMessage } from './useFetch'

export const ORDERS_PAGE_SIZE = 20

export function OrdersPage({ page }: { page: number }) {
  const polling = usePolling<OrderView[]>(`orders:${page}`, (signal) => api.get<OrderView[]>(`/orders?page=${page}`, { signal }))
  const orders = polling.data
  const go = (p: number) => navigate(p <= 1 ? '/student/orders' : `/student/orders?page=${p}`)
  return (
    <StudentShell>
      <h1>我的訂單</h1>
      <StaleNotice stale={polling.stale} />
      {orders && orders.length > 0 ? (
        <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
          {orders.map((o) => (
            <li key={o.id}>
              <Link to={`/student/orders/${o.id}`} className="card student-link-card">
                <div className="student-item">
                  <strong>{o.merchantName}</strong>
                  <span className="badge">{orderStatusLabel[o.status]}</span>
                </div>
                <div className="student-item">
                  <span className="muted">{formatTime(o.createdAt)}</span>
                  <span className="money">{formatMoney(o.total)}</span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <OrderListStatus polling={polling} page={page} />
      )}
      <div className="student-pager">
        <button className="btn" type="button" disabled={page <= 1} onClick={() => go(page - 1)}>
          上一頁
        </button>
        <span className="muted">第 {page} 頁</span>
        <button
          className="btn"
          type="button"
          disabled={!orders || orders.length < ORDERS_PAGE_SIZE}
          onClick={() => go(page + 1)}
        >
          下一頁
        </button>
      </div>
    </StudentShell>
  )
}

/** 沒有訂單可列時顯示的狀態：載入中、載入失敗，或這一頁沒有訂單 */
function OrderListStatus({ polling, page }: { polling: PollingResult<OrderView[]>; page: number }) {
  if (polling.loading) {
    return (
      <p className="status status--loading" role="status">
        載入中…
      </p>
    )
  }
  if (!polling.data) {
    return (
      <p className="status status--error" role="alert">
        {errorMessage(polling.error)}
      </p>
    )
  }
  return <p className="muted">{page > 1 ? '這一頁沒有訂單' : '還沒有訂單'}</p>
}
