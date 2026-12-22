import { useState } from 'react'
import { Link } from '../app/router'
import type { MenuProduct, MenuView } from '../api/types'
import { ApiError } from '../api/client'
import { useAuth } from '../auth/AuthProvider'
import { formatMoney } from '../ui/format'
import { addToCart } from './cart'
import { StudentShell } from './StudentShell'
import { errorMessage, useFetch, type FetchState } from './useFetch'

interface PendingAdd {
  product: MenuProduct
  quantity: string
}

export function MenuPage({ merchantId }: { merchantId: string }) {
  const auth = useAuth()
  const accountId = auth.account?.accountId
  const menu = useFetch<MenuView>(`/merchants/${encodeURIComponent(merchantId)}/menu`)
  const [quantities, setQuantities] = useState<Record<number, string>>({})
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const [confirmAdd, setConfirmAdd] = useState<PendingAdd | null>(null)
  const view = menu.data

  const add = (product: MenuProduct, quantity: string, replace: boolean) => {
    if (!view || accountId === undefined) return
    const r = addToCart(accountId, { id: view.id, name: view.name }, product, quantity, replace)
    if (r.ok) {
      setConfirmAdd(null)
      setMessage({ tone: 'success', text: `已加入購物車：${product.name}` })
    } else if (r.reason === 'OTHER_MERCHANT') {
      setMessage(null)
      setConfirmAdd({ product, quantity })
    } else {
      setConfirmAdd(null)
      setMessage({ tone: 'error', text: r.message })
    }
  }

  return (
    <StudentShell>
      <p>
        <Link to="/student">← 回商家列表</Link>
      </p>
      {view ? (
        <>
          <h1>{view.name}</h1>
          {view.location ? <p className="muted">{view.location}</p> : null}
          {view.pickupInstructions ? (
            <div className="card">
              <strong>取餐說明</strong>
              <p className="student-note">{view.pickupInstructions}</p>
            </div>
          ) : null}
          {!view.accepting ? (
            <p className="status status--network" role="alert">
              商家目前不接單
            </p>
          ) : null}
          {confirmAdd ? (
            <div className="card" role="alertdialog" aria-label="更換商家">
              <p>購物車已有其他商家的商品，要清空後改加這項嗎？</p>
              <div className="row">
                <button
                  className="btn btn--primary"
                  type="button"
                  onClick={() => add(confirmAdd.product, confirmAdd.quantity, true)}
                >
                  清空並加入
                </button>
                <button className="btn" type="button" onClick={() => setConfirmAdd(null)}>
                  取消
                </button>
              </div>
            </div>
          ) : null}
          {message ? (
            <p
              className={`status ${message.tone === 'success' ? 'status--success' : 'status--error'}`}
              role={message.tone === 'success' ? 'status' : 'alert'}
            >
              {message.text}
            </p>
          ) : null}
          {view.products.length === 0 ? <p className="muted">目前沒有商品</p> : null}
          <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
            {view.products.map((p) => {
              const soldOut = p.available <= 0
              const qty = quantities[p.id] ?? '1'
              return (
                <li key={p.id} className="card">
                  <div className="student-item">
                    <strong>{p.name}</strong>
                    <span className="money">{formatMoney(p.unitPrice)}</span>
                  </div>
                  <p className="muted">{soldOut ? <span className="badge badge--danger">售完</span> : `剩 ${p.available} 份`}</p>
                  <div className="row">
                    <input
                      className="input student-qty"
                      inputMode="numeric"
                      aria-label={`${p.name} 數量`}
                      value={qty}
                      disabled={soldOut}
                      onChange={(e) => setQuantities((q) => ({ ...q, [p.id]: e.target.value }))}
                    />
                    <button
                      className="btn btn--primary"
                      type="button"
                      disabled={soldOut}
                      aria-label={`加入購物車：${p.name}`}
                      onClick={() => add(p, qty, false)}
                    >
                      加入購物車
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
          <Link to="/student/cart" className="btn btn--block">
            前往購物車
          </Link>
        </>
      ) : (
        <MenuLoadStatus menu={menu} />
      )}
    </StudentShell>
  )
}

/** 菜單還沒載入時顯示的狀態：載入中，或載入失敗（可重新載入） */
function MenuLoadStatus({ menu }: { menu: FetchState<MenuView> }) {
  if (menu.loading) {
    return (
      <p className="status status--loading" role="status">
        載入中…
      </p>
    )
  }
  return (
    <div>
      <p className="status status--error" role="alert">
        {menuErrorMessage(menu.error)}
      </p>
      <button className="btn" type="button" onClick={menu.reload}>
        重新載入
      </button>
    </div>
  )
}

function menuErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.status === 404) return '找不到這家店'
  return errorMessage(error)
}
