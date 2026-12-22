import { useState } from 'react'
import type { FormEvent } from 'react'
import { api } from '../api/client'
import type { CreateMerchantResult, MenuView, Merchant, MerchantPatch, MerchantSummary } from '../api/types'
import { ActionStatus } from '../ui/ActionStatus'
import { useAction } from '../ui/useAction'
import { AdminShell } from './AdminShell'
import { useLoad } from '../ui/useLoad'
import { checkOptional, checkRequired } from './validation'

interface Draft {
  name: string
  location: string
  pickupInstructions: string
}
const emptyDraft: Draft = { name: '', location: '', pickupInstructions: '' }

function checkDraft(d: Draft): string | null {
  return (
    checkRequired(d.name, '商家名稱', 30) ??
    checkOptional(d.location, '位置', 100) ??
    checkOptional(d.pickupInstructions, '取餐說明', 100)
  )
}

function DraftFields({ draft, onChange }: { draft: Draft; onChange: (d: Draft) => void }) {
  return (
    <>
      <label className="field">
        <span>名稱</span>
        <input value={draft.name} onChange={(e) => onChange({ ...draft, name: e.target.value })} />
      </label>
      <label className="field">
        <span>位置</span>
        <input
          value={draft.location}
          onChange={(e) => onChange({ ...draft, location: e.target.value })}
        />
      </label>
      <label className="field">
        <span>取餐說明</span>
        <input
          value={draft.pickupInstructions}
          onChange={(e) => onChange({ ...draft, pickupInstructions: e.target.value })}
        />
      </label>
    </>
  )
}

export function MerchantsPage() {
  const list = useLoad((signal) => api.get<MerchantSummary[]>('/merchants', { signal }))
  const [editingId, setEditingId] = useState<number | null>(null)

  return (
    <AdminShell title="商家">
      <CreateMerchant onCreated={list.reload} />
      {editingId !== null && (
        <EditMerchant
          key={editingId}
          id={editingId}
          onClose={() => setEditingId(null)}
          onSaved={() => {
            setEditingId(null)
            list.reload()
          }}
        />
      )}
      {list.loading && !list.data && (
        <p className="status status--loading" role="status">
          載入中…
        </p>
      )}
      {list.error && !list.data && (
        <p className="status status--error" role="alert">
          {list.error}
        </p>
      )}
      {list.data && list.data.length === 0 && <p className="muted">還沒有商家</p>}
      {list.data && list.data.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>編號</th>
              <th>名稱</th>
              <th>位置</th>
              <th>接單狀態</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {list.data.map((m) => (
              <tr key={m.id}>
                <td>{m.id}</td>
                <td>{m.name}</td>
                <td>{m.location ?? '—'}</td>
                <td>
                  <span className={`badge ${m.accepting ? 'badge--success' : 'badge--warning'}`}>
                    {m.accepting ? '接單中' : '暫停接單'}
                  </span>
                </td>
                <td>
                  <button
                    type="button"
                    className="btn btn--small"
                    aria-label={`編輯 ${m.name}`}
                    onClick={() => setEditingId(m.id)}
                  >
                    編輯
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </AdminShell>
  )
}

function CreateMerchant({ onCreated }: { onCreated: () => void }) {
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const [formError, setFormError] = useState<string | null>(null)
  const create = useAction((body: MerchantPatch) =>
    api.post<CreateMerchantResult>('/admin/merchants', body),
  )

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const err = checkDraft(draft)
    if (err) {
      setFormError(err)
      return
    }
    setFormError(null)
    const body: MerchantPatch = { name: draft.name.trim() }
    if (draft.location.trim()) body.location = draft.location.trim()
    if (draft.pickupInstructions.trim()) body.pickupInstructions = draft.pickupInstructions.trim()
    const r = await create.run(body)
    if (r.ok) {
      setDraft(emptyDraft)
      onCreated()
    }
  }

  return (
    <form className="card" noValidate onSubmit={(e) => void submit(e)}>
      <h2>新增商家</h2>
      <div className="admin-form">
        <DraftFields draft={draft} onChange={setDraft} />
        <button type="submit" className="btn btn--primary" disabled={create.pending}>
          新增商家
        </button>
      </div>
      <p className="hint">新商家預設為暫停接單，由商家自行開啟。</p>
      {formError && (
        <p className="status status--error" role="alert">
          {formError}
        </p>
      )}
      <ActionStatus state={create.state} successMessage="已新增商家" />
    </form>
  )
}

function EditMerchant({
  id,
  onClose,
  onSaved,
}: {
  id: number
  onClose: () => void
  onSaved: () => void
}) {
  const current = useLoad((signal) => api.get<MenuView>(`/merchants/${id}/menu`, { signal }))
  const [draft, setDraft] = useState<Draft | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const save = useAction((patch: MerchantPatch) => api.patch<Merchant>(`/admin/merchants/${id}`, patch))

  const m = current.data
  const base: Draft | null = m
    ? { name: m.name, location: m.location ?? '', pickupInstructions: m.pickupInstructions ?? '' }
    : null
  const shown = draft ?? base

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!shown || !base) return
    const err = checkDraft(shown)
    if (err) {
      setFormError(err)
      return
    }
    const patch: MerchantPatch = {}
    if (shown.name.trim() !== base.name) patch.name = shown.name.trim()
    if (shown.location.trim() !== base.location) patch.location = shown.location.trim()
    if (shown.pickupInstructions.trim() !== base.pickupInstructions) {
      patch.pickupInstructions = shown.pickupInstructions.trim()
    }
    if (Object.keys(patch).length === 0) {
      setFormError('沒有變更')
      return
    }
    setFormError(null)
    const r = await save.run(patch)
    if (r.ok) onSaved()
  }

  return (
    <form className="card" noValidate onSubmit={(e) => void submit(e)}>
      <h2>編輯商家 #{id}</h2>
      {current.loading && !m && (
        <p className="status status--loading" role="status">
          載入中…
        </p>
      )}
      {current.error && !m && (
        <p className="status status--error" role="alert">
          {current.error}
        </p>
      )}
      {shown && (
        <div className="admin-form">
          <DraftFields draft={shown} onChange={setDraft} />
          <div className="row">
            <button type="submit" className="btn btn--primary" disabled={save.pending}>
              儲存
            </button>
            <button type="button" className="btn" disabled={save.pending} onClick={onClose}>
              取消
            </button>
          </div>
        </div>
      )}
      {!shown && (
        <button type="button" className="btn" onClick={onClose}>
          取消
        </button>
      )}
      {formError && (
        <p className="status status--error" role="alert">
          {formError}
        </p>
      )}
      <ActionStatus state={save.state} />
    </form>
  )
}
