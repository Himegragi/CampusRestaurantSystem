import { useState } from 'react'
import type { FormEvent } from 'react'
import { api } from '../api/client'
import type { Account, CreateAccountRequest, CreateAccountResult, MerchantSummary } from '../api/types'
import { ActionStatus } from '../ui/ActionStatus'
import { roleLabel } from '../ui/format'
import { useAction } from '../ui/useAction'
import { AdminShell } from './AdminShell'
import { useLoad } from '../ui/useLoad'

export function AccountsPage() {
  const accounts = useLoad((signal) => api.get<Account[]>('/admin/accounts', { signal }))
  const merchants = useLoad((signal) => api.get<MerchantSummary[]>('/merchants', { signal }))
  const nameOf = (id: number | null): string => {
    if (id === null) return '—'
    return merchants.data?.find((m) => m.id === id)?.name ?? `#${id}`
  }

  return (
    <AdminShell title="帳號">
      <CreateAccount merchants={merchants.data ?? []} onCreated={accounts.reload} />
      {accounts.loading && !accounts.data && (
        <p className="status status--loading" role="status">
          載入中…
        </p>
      )}
      {accounts.error && !accounts.data && (
        <p className="status status--error" role="alert">
          {accounts.error}
        </p>
      )}
      {accounts.data && (
        <table className="table">
          <thead>
            <tr>
              <th>電子郵件</th>
              <th>角色</th>
              <th>商家</th>
            </tr>
          </thead>
          <tbody>
            {accounts.data.map((a) => (
              <tr key={a.accountId}>
                <td>{a.email}</td>
                <td>{roleLabel[a.role]}</td>
                <td>{nameOf(a.merchantId)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </AdminShell>
  )
}

function CreateAccount({
  merchants,
  onCreated,
}: {
  merchants: MerchantSummary[]
  onCreated: () => void
}) {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'MERCHANT' | 'ADMIN'>('MERCHANT')
  const [merchantId, setMerchantId] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const create = useAction((body: CreateAccountRequest) =>
    api.post<CreateAccountResult>('/admin/accounts', body),
  )

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (email.trim() === '') {
      setFormError('請輸入電子郵件')
      return
    }
    const body: CreateAccountRequest = { email: email.trim(), role }
    if (role === 'MERCHANT') {
      if (merchantId === '') {
        setFormError('商家帳號必須選擇商家')
        return
      }
      body.merchantId = Number(merchantId)
    }
    setFormError(null)
    const r = await create.run(body)
    if (r.ok) {
      setEmail('')
      setMerchantId('')
      onCreated()
    }
  }

  return (
    <form className="card" noValidate onSubmit={(e) => void submit(e)}>
      <h2>新增帳號</h2>
      <div className="admin-form">
        <label className="field">
          <span>電子郵件</span>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          <span>角色</span>
          <select value={role} onChange={(e) => setRole(e.target.value as 'MERCHANT' | 'ADMIN')}>
            <option value="MERCHANT">商家</option>
            <option value="ADMIN">管理員</option>
          </select>
        </label>
        {role === 'MERCHANT' ? (
          <label className="field">
            <span>所屬商家</span>
            <select value={merchantId} onChange={(e) => setMerchantId(e.target.value)}>
              <option value="">請選擇</option>
              {merchants.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div />
        )}
        <button type="submit" className="btn btn--primary" disabled={create.pending}>
          新增帳號
        </button>
      </div>
      {formError && (
        <p className="status status--error" role="alert">
          {formError}
        </p>
      )}
      <ActionStatus state={create.state} successMessage="已新增帳號" />
    </form>
  )
}
