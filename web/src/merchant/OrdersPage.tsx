import { useState } from 'react'
import type { ReactNode } from 'react'
import type { FormEvent } from 'react'
import { ApiError, api } from '../api/client'
import { ORDER_STATUSES } from '../api/types'
import type { MerchantAction, MerchantOrderView, OrderStatus } from '../api/types'
import { ActionStatus } from '../ui/ActionStatus'
import { StaleNotice } from '../ui/StaleNotice'
import { formatMoney, formatTime, orderStatusLabel } from '../ui/format'
import { useAction } from '../ui/useAction'
import { usePolling, type PollingResult } from '../ui/usePolling'
import { MerchantShell } from './MerchantShell'
import { checkPickupCode, checkReason } from './validation'

const DEFAULT_STATUSES: OrderStatus[] = ['PENDING_ACCEPTANCE', 'PREPARING', 'READY_FOR_PICKUP']

type Kind = 'direct' | 'reason' | 'code'
interface ActionDef {
  action: MerchantAction
  label: string
  kind: Kind
  danger?: boolean
}

// 每個狀態可用的操作（SDS 3.3.3）；送出時 expectedStatus 一律是畫面上顯示的狀態
const ACTIONS: Partial<Record<OrderStatus, ActionDef[]>> = {
  PENDING_ACCEPTANCE: [
    { action: 'accept', label: '接單', kind: 'direct' },
    { action: 'reject', label: '拒單', kind: 'reason', danger: true },
  ],
  PREPARING: [
    { action: 'ready', label: '備妥', kind: 'direct' },
    { action: 'cancel', label: '取消', kind: 'reason', danger: true },
  ],
  READY_FOR_PICKUP: [
    { action: 'complete', label: '完成', kind: 'code' },
    { action: 'uncollected', label: '未取', kind: 'direct' },
    { action: 'cancel', label: '取消', kind: 'reason', danger: true },
  ],
}

interface Pending {
  order: MerchantOrderView
  def: ActionDef
}

interface ActionArgs {
  order: MerchantOrderView
  def: ActionDef
  extra: { reason?: string; pickupCode?: string }
}

/** 第一次載入就失敗、手上還沒有任何訂單時，才顯示「將自動重試」 */
function firstLoadFailed(polling: PollingResult<MerchantOrderView[]>): boolean {
  if (polling.data) return false // 已有訂單可顯示
  if (polling.loading) return false // 還在載入
  if (polling.stale) return false // 已連續失敗，改由 StaleNotice 提示
  return polling.error !== null
}

export function OrdersPage() {
  const [selected, setSelected] = useState<OrderStatus[]>(DEFAULT_STATUSES)
  const [dialog, setDialog] = useState<Pending | null>(null)

  const query = ORDER_STATUSES.filter((s) => selected.includes(s))
    .map((s) => `status=${s}`)
    .join('&')
  const polling = usePolling(`merchant-orders:${query}`, (signal) =>
    api.get<MerchantOrderView[]>(`/merchant/orders?${query}`, { signal }),
  )

  const act = useAction(({ order, def, extra }: ActionArgs) =>
    api.post<MerchantOrderView>(`/merchant/orders/${order.id}/${def.action}`, {
      expectedStatus: order.status,
      ...extra,
    }),
  )

  const perform = async (args: ActionArgs) => {
    const r = await act.run(args)
    if (r.ok) {
      setDialog(null)
      polling.refresh()
    } else if (!r.skipped && r.error instanceof ApiError && r.error.code === 'ORDER_STATE_CHANGED') {
      setDialog(null)
      polling.refresh()
    }
  }

  const toggle = (s: OrderStatus) => {
    setSelected((cur) => {
      if (cur.includes(s)) return cur.length > 1 ? cur.filter((x) => x !== s) : cur
      return [...cur, s]
    })
  }

  const onClickAction = (order: MerchantOrderView, def: ActionDef) => {
    if (def.kind === 'direct') {
      void perform({ order, def, extra: {} })
    } else {
      act.reset()
      setDialog({ order, def })
    }
  }

  const conflict =
    act.state.phase === 'error' &&
    act.state.error instanceof ApiError &&
    act.state.error.code === 'ORDER_STATE_CHANGED'

  const orders = polling.data
    ? [...polling.data].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id)
    : undefined

  return (
    <MerchantShell title="訂單">
      <StaleNotice stale={polling.stale} />
      <div className="card">
        <fieldset className="chips">
          <legend className="hint">顯示的訂單狀態</legend>
          {ORDER_STATUSES.map((s) => (
            <label key={s} className="chip">
              <input type="checkbox" checked={selected.includes(s)} onChange={() => toggle(s)} />
              {orderStatusLabel[s]}
            </label>
          ))}
        </fieldset>
      </div>

      {!dialog &&
        (conflict ? (
          <p className="status status--error" role="alert">
            訂單狀態已改變
          </p>
        ) : (
          <ActionStatus
            state={act.state}
            successMessage={
              act.state.phase === 'success'
                ? `訂單 #${(act.state.data as MerchantOrderView).id} 已更新`
                : undefined
            }
          />
        ))}

      {polling.loading && !orders && (
        <p className="status status--loading" role="status">
          載入中…
        </p>
      )}
      {firstLoadFailed(polling) && (
        <p className="status status--network" role="alert">
          訂單載入失敗，將自動重試
        </p>
      )}
      {orders && orders.length === 0 && <p className="muted">目前沒有符合條件的訂單</p>}
      {orders && orders.length > 0 && (
        <table className="table orders">
          <thead>
            <tr>
              <th>編號</th>
              <th>時間</th>
              <th>狀態</th>
              <th>餐點明細</th>
              <th>合計</th>
              <th>取消原因</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id}>
                <td>#{o.id}</td>
                <td>{formatTime(o.createdAt)}</td>
                <td>
                  <span className="badge">{orderStatusLabel[o.status]}</span>
                </td>
                <td>
                  <ul className="orders__items">
                    {o.items.map((it, i) => (
                      <li key={i}>
                        {it.name} × {it.quantity}
                        {it.note && <div className="orders__note">備註：{it.note}</div>}
                      </li>
                    ))}
                  </ul>
                </td>
                <td className="money">{formatMoney(o.total)}</td>
                <td>{o.cancelReason ?? ''}</td>
                <td>
                  <div className="orders__actions">
                    {(ACTIONS[o.status] ?? []).map((def) => (
                      <button
                        key={def.action}
                        type="button"
                        className={`btn btn--small ${def.danger ? '' : 'btn--primary'}`}
                        disabled={act.pending}
                        onClick={() => onClickAction(o, def)}
                      >
                        {def.label}
                      </button>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {dialog && (
        <ActionDialog
          pending={dialog}
          busy={act.pending}
          status={<ActionStatus state={act.state} />}
          onCancel={() => {
            act.reset()
            setDialog(null)
          }}
          onSubmit={(extra) => void perform({ order: dialog.order, def: dialog.def, extra })}
        />
      )}
    </MerchantShell>
  )
}

function ActionDialog({
  pending,
  busy,
  status,
  onCancel,
  onSubmit,
}: {
  pending: Pending
  busy: boolean
  status: ReactNode
  onCancel: () => void
  onSubmit: (extra: { reason?: string; pickupCode?: string }) => void
}) {
  const { order, def } = pending
  const [value, setValue] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const isCode = def.kind === 'code'

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const err = isCode ? checkPickupCode(value) : checkReason(value)
    if (err) {
      setFormError(err)
      return
    }
    setFormError(null)
    onSubmit(isCode ? { pickupCode: value.trim() } : { reason: value.trim() })
  }

  return (
    <div className="modal">
      <form
        className="modal__box"
        role="dialog"
        aria-modal="true"
        aria-labelledby="order-dialog-title"
        onSubmit={submit}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !busy) onCancel()
        }}
      >
        <h2 id="order-dialog-title">
          {def.label}訂單 #{order.id}
        </h2>
        <label className="field">
          <span>{isCode ? '取餐碼（4 位數字，請向學生確認）' : '原因（1～100 字）'}</span>
          {isCode ? (
            <input
              className="input"
              inputMode="numeric"
              maxLength={4}
              autoComplete="off"
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          ) : (
            <textarea
              className="input"
              rows={3}
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          )}
        </label>
        {formError && (
          <p className="status status--error" role="alert">
            {formError}
          </p>
        )}
        {status}
        <div className="row" style={{ marginTop: 'var(--space-4)' }}>
          <button
            type="submit"
            className={`btn ${def.danger ? 'btn--danger' : 'btn--primary'}`}
            disabled={busy}
          >
            確認{def.label}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            返回
          </button>
        </div>
      </form>
    </div>
  )
}
