import { Link } from '../app/router'
import type { MerchantSummary } from '../api/types'
import { StudentShell } from './StudentShell'
import { errorMessage, useFetch, type FetchState } from './useFetch'

export function MerchantListPage() {
  const merchants = useFetch<MerchantSummary[]>('/merchants')
  return (
    <StudentShell>
      <h1>商家</h1>
      {merchants.data && merchants.data.length > 0 ? (
        <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
          {merchants.data.map((m) => (
            <li key={m.id}>
              <Link to={`/student/merchants/${m.id}`} className="card student-link-card">
                <div className="student-item">
                  <div>
                    <strong>{m.name}</strong>
                    <div className="muted">{m.location ?? '未提供位置'}</div>
                  </div>
                  <span className={`badge ${m.accepting ? 'badge--success' : 'badge--warning'}`}>
                    {m.accepting ? '接單中' : '暫停接單'}
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <MerchantListStatus merchants={merchants} />
      )}
    </StudentShell>
  )
}

/** 沒有商家可列時顯示的狀態：載入中、載入失敗，或目前沒有商家 */
function MerchantListStatus({ merchants }: { merchants: FetchState<MerchantSummary[]> }) {
  if (merchants.loading) {
    return (
      <p className="status status--loading" role="status">
        載入中…
      </p>
    )
  }
  if (merchants.error !== undefined) {
    return (
      <div>
        <p className="status status--error" role="alert">
          {errorMessage(merchants.error)}
        </p>
        <button className="btn" type="button" onClick={merchants.reload}>
          重新載入
        </button>
      </div>
    )
  }
  return <p className="muted">目前沒有商家</p>
}
