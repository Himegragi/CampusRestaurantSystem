import { ApiError, api } from '../api/client'
import type { OrderView } from '../api/types'
import { Link } from '../app/router'
import { ActionStatus } from '../ui/ActionStatus'
import { StaleNotice } from '../ui/StaleNotice'
import { formatMoney, formatTime, orderStatusLabel } from '../ui/format'
import { useAction } from '../ui/useAction'
import { usePolling, type PollingResult } from '../ui/usePolling'
import { StudentShell } from './StudentShell'
import { errorMessage } from './useFetch'

export function OrderDetailPage({ orderId }: { orderId: string }) {
  const polling = usePolling<OrderView>(`order:${orderId}`, (signal) =>
    api.get<OrderView>(`/orders/${encodeURIComponent(orderId)}`, { signal }),
  )
  const order = polling.data
  const cancel = useAction(async (expectedStatus: OrderView['status']) => {
    try {
      return await api.post<OrderView>(`/orders/${encodeURIComponent(orderId)}/cancel`, { expectedStatus })
    } catch (e) {
      // 狀態已改變（或回應遺失後重送）：重新載入，顯示實際狀態
      if (e instanceof ApiError && e.status === 409) polling.refresh()
      throw e
    }
  })

  const doCancel = async () => {
    if (!order) return
    const r = await cancel.run(order.status)
    if (r.ok) polling.refresh()
  }

  const times: Array<[string, string | null]> = order
    ? [
        ['下單時間', order.createdAt],
        ['商家接單', order.acceptedAt],
        ['可取餐', order.readyAt],
        ['完成', order.completedAt],
        ['取消', order.cancelledAt],
        ['未取', order.uncollectedAt],
      ]
    : []

  return (
    <StudentShell>
      <p>
        <Link to="/student/orders">← 我的訂單</Link>
      </p>
      <StaleNotice stale={polling.stale} />
      {order ? (
        <>
          <div className="row row--between">
            <h1>{order.merchantName}</h1>
            <span className="badge" data-testid="order-status">
              {orderStatusLabel[order.status]}
            </span>
          </div>
          {order.status !== 'CANCELLED' ? (
            <>
              <p className="muted">取餐碼</p>
              <p className="student-pickup" aria-label="取餐碼">
                {order.pickupCode}
              </p>
            </>
          ) : null}
          {order.status === 'CANCELLED' ? (
            <p className="status status--error">已取消{order.cancelReason ? `：${order.cancelReason}` : ''}</p>
          ) : null}
          <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
            {order.items.map((it) => (
              <li key={`${it.productId}-${it.note}`} className="card">
                <div className="student-item">
                  <strong>
                    {it.name} × {it.quantity}
                  </strong>
                  <span className="money">{formatMoney(it.subtotal)}</span>
                </div>
                <p className="muted">單價 {formatMoney(it.unitPrice)}</p>
                {it.note ? <p className="student-note">備註：{it.note}</p> : null}
              </li>
            ))}
          </ul>
          <div className="card row row--between">
            <strong>合計</strong>
            <strong className="money">{formatMoney(order.total)}</strong>
          </div>
          <dl className="muted">
            {times
              .filter(([, v]) => v !== null)
              .map(([label, v]) => (
                <div key={label} className="row row--between">
                  <dt>{label}</dt>
                  <dd style={{ margin: 0 }}>{formatTime(v)}</dd>
                </div>
              ))}
          </dl>
          {order.status === 'PENDING_ACCEPTANCE' ? (
            <button className="btn btn--danger btn--block" type="button" disabled={cancel.pending} onClick={() => void doCancel()}>
              取消訂單
            </button>
          ) : null}
          <ActionStatus state={cancel.state} successMessage="訂單已取消" />
        </>
      ) : (
        <OrderLoadStatus polling={polling} />
      )}
    </StudentShell>
  )
}

/** 訂單還沒載入時顯示的狀態：載入中，或載入失敗 */
function OrderLoadStatus({ polling }: { polling: PollingResult<OrderView> }) {
  if (polling.loading) {
    return (
      <p className="status status--loading" role="status">
        載入中…
      </p>
    )
  }
  return (
    <p className="status status--error" role="alert">
      {orderErrorMessage(polling.error)}
    </p>
  )
}

function orderErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 404) return '找不到訂單'
  return errorMessage(error)
}
