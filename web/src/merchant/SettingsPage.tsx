import { api } from '../api/client'
import type { Merchant } from '../api/types'
import { ActionStatus } from '../ui/ActionStatus'
import { useAction } from '../ui/useAction'
import { MerchantShell } from './MerchantShell'
import { useLoad } from '../ui/useLoad'

export function SettingsPage() {
  const me = useLoad((signal) => api.get<Merchant>('/merchant/me', { signal }))
  // 開關只依伺服器回應更新：網路錯誤或失敗時維持原狀
  const toggle = useAction((accepting: boolean) =>
    api.patch<Merchant>('/merchant/accepting', { accepting }),
  )
  const m = me.data

  const onToggle = async () => {
    if (!m) return
    const r = await toggle.run(!m.accepting)
    if (r.ok) me.setData(r.data)
  }

  return (
    <MerchantShell title="店家設定">
      {me.loading && !m && (
        <p className="status status--loading" role="status">
          載入中…
        </p>
      )}
      {me.error && !m && (
        <p className="status status--error" role="alert">
          {me.error}
        </p>
      )}
      {m && (
        <div className="card stack">
          <h2>{m.name}</h2>
          <dl>
            <dt className="muted">位置</dt>
            <dd>{m.location ?? '—'}</dd>
            <dt className="muted">取餐說明</dt>
            <dd>{m.pickupInstructions ?? '—'}</dd>
          </dl>
          <p className="hint">店家名稱、位置與取餐說明由管理員維護。</p>
          <div className="switch">
            <button
              type="button"
              role="switch"
              aria-checked={m.accepting}
              aria-label="接單開關"
              className="switch__btn"
              disabled={toggle.pending}
              onClick={() => void onToggle()}
            />
            <strong>{m.accepting ? '接單中' : '暫停接單'}</strong>
          </div>
          <ActionStatus
            state={toggle.state}
            successMessage={
              toggle.state.phase === 'success'
                ? (toggle.state.data as Merchant).accepting
                  ? '已開始接單'
                  : '已暫停接單'
                : undefined
            }
          />
        </div>
      )}
    </MerchantShell>
  )
}
