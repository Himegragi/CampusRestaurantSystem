import { useState } from 'react'
import type { FormEvent } from 'react'
import { api } from '../api/client'
import type { Product, ProductInput, ProductPatch } from '../api/types'
import { ActionStatus } from '../ui/ActionStatus'
import { formatMoney } from '../ui/format'
import { useAction } from '../ui/useAction'
import { MerchantShell } from './MerchantShell'
import { useLoad } from '../ui/useLoad'
import { checkText, parseIntIn } from './validation'

interface Draft {
  name: string
  unitPrice: string
  available: string
  listed: boolean
}

type Validated = { ok: true; value: ProductInput } | { ok: false; message: string }

function validate(d: Draft): Validated {
  const nameErr = checkText(d.name, '商品名稱', 50)
  if (nameErr) return { ok: false, message: nameErr }
  const price = parseIntIn(d.unitPrice, '單價', 1, 9999)
  if (!price.ok) return price
  const avail = parseIntIn(d.available, '可用量', 0, 9999)
  if (!avail.ok) return avail
  return {
    ok: true,
    value: { name: d.name.trim(), unitPrice: price.value, available: avail.value, listed: d.listed },
  }
}

const emptyDraft: Draft = { name: '', unitPrice: '', available: '0', listed: true }

export function ProductsPage() {
  const list = useLoad((signal) => api.get<Product[]>('/merchant/products', { signal }))
  const products = list.data

  const replace = (p: Product) =>
    list.setData((products ?? []).map((x) => (x.id === p.id ? p : x)))

  return (
    <MerchantShell title="商品">
      <CreateForm onCreated={(p) => list.setData([...(products ?? []), p])} />
      {list.loading && !products && (
        <p className="status status--loading" role="status">
          載入中…
        </p>
      )}
      {list.error && !products && (
        <p className="status status--error" role="alert">
          {list.error}
        </p>
      )}
      {products && products.length === 0 && <p className="muted">還沒有商品</p>}
      {products && products.length > 0 && (
        <table className="table products">
          <thead>
            <tr>
              <th>名稱</th>
              <th>單價</th>
              <th>可用量</th>
              <th>狀態</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {products.map((p) => (
              <ProductRow key={p.id} product={p} onSaved={replace} />
            ))}
          </tbody>
        </table>
      )}
    </MerchantShell>
  )
}

function CreateForm({ onCreated }: { onCreated: (p: Product) => void }) {
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const [formError, setFormError] = useState<string | null>(null)
  const create = useAction((input: ProductInput) => api.post<Product>('/merchant/products', input))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const v = validate(draft)
    if (!v.ok) {
      setFormError(v.message)
      return
    }
    setFormError(null)
    const r = await create.run(v.value)
    if (r.ok) {
      onCreated(r.data)
      setDraft(emptyDraft)
    }
  }

  return (
    <form className="card" onSubmit={(e) => void submit(e)} noValidate>
      <h2>新增商品</h2>
      <div className="form-row">
        <label className="field">
          <span>名稱</span>
          <input
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
        </label>
        <label className="field">
          <span>單價</span>
          <input
            inputMode="numeric"
            value={draft.unitPrice}
            onChange={(e) => setDraft({ ...draft, unitPrice: e.target.value })}
          />
        </label>
        <label className="field">
          <span>可用量</span>
          <input
            inputMode="numeric"
            value={draft.available}
            onChange={(e) => setDraft({ ...draft, available: e.target.value })}
          />
        </label>
        <label className="chip">
          <input
            type="checkbox"
            checked={draft.listed}
            onChange={(e) => setDraft({ ...draft, listed: e.target.checked })}
          />
          上架
        </label>
        <button type="submit" className="btn btn--primary" disabled={create.pending}>
          新增
        </button>
      </div>
      {formError && (
        <p className="status status--error" role="alert">
          {formError}
        </p>
      )}
      <ActionStatus state={create.state} successMessage="已新增商品" />
    </form>
  )
}

function ProductRow({ product, onSaved }: { product: Product; onSaved: (p: Product) => void }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<Draft>(toDraft(product))
  const [formError, setFormError] = useState<string | null>(null)
  const save = useAction((patch: ProductPatch) =>
    api.patch<Product>(`/merchant/products/${product.id}`, patch),
  )

  const startEdit = () => {
    setDraft(toDraft(product))
    setFormError(null)
    save.reset()
    setEditing(true)
  }

  const submit = async () => {
    const patch: ProductPatch = {}
    const name = draft.name.trim()
    if (name !== product.name) {
      const error = checkText(name, '商品名稱', 50)
      if (error) return setFormError(error)
      patch.name = name
    }
    if (draft.unitPrice.trim() !== String(product.unitPrice)) {
      const price = parseIntIn(draft.unitPrice, '單價', 1, 9999)
      if (!price.ok) return setFormError(price.message)
      if (price.value !== product.unitPrice) patch.unitPrice = price.value
    }
    if (draft.available.trim() !== String(product.available)) {
      const avail = parseIntIn(draft.available, '可用量', 0, 9999)
      if (!avail.ok) return setFormError(avail.message)
      if (avail.value !== product.available) patch.available = avail.value
    }
    if (draft.listed !== product.listed) patch.listed = draft.listed
    if (Object.keys(patch).length === 0) {
      setFormError('沒有變更')
      return
    }
    setFormError(null)
    const r = await save.run(patch)
    if (r.ok) {
      onSaved(r.data)
      setEditing(false)
    }
  }

  const adjust = async (delta: number) => {
    const r = await save.run({ available: product.available + delta })
    if (r.ok) onSaved(r.data)
  }

  if (editing) {
    return (
      <tr>
        <td>
          <input
            className="input"
            aria-label="編輯名稱"
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
        </td>
        <td>
          <input
            className="input"
            aria-label="編輯單價"
            inputMode="numeric"
            value={draft.unitPrice}
            onChange={(e) => setDraft({ ...draft, unitPrice: e.target.value })}
          />
        </td>
        <td>
          <input
            className="input"
            aria-label="編輯可用量"
            inputMode="numeric"
            value={draft.available}
            onChange={(e) => setDraft({ ...draft, available: e.target.value })}
          />
        </td>
        <td>
          <label>
            <input
              type="checkbox"
              checked={draft.listed}
              onChange={(e) => setDraft({ ...draft, listed: e.target.checked })}
            />{' '}
            上架
          </label>
        </td>
        <td>
          <div className="orders__actions">
            <button
              type="button"
              className="btn btn--small btn--primary"
              disabled={save.pending}
              onClick={() => void submit()}
            >
              儲存
            </button>
            <button
              type="button"
              className="btn btn--small"
              disabled={save.pending}
              onClick={() => setEditing(false)}
            >
              取消
            </button>
          </div>
          {formError && (
            <p className="status status--error" role="alert">
              {formError}
            </p>
          )}
          <ActionStatus state={save.state} successMessage="已儲存" />
        </td>
      </tr>
    )
  }

  return (
    <tr>
      <td>{product.name}</td>
      <td className="money">{formatMoney(product.unitPrice)}</td>
      <td>
        <span className="products__stock">
          <button
            type="button"
            className="btn btn--small"
            aria-label={`${product.name} 可用量減 1`}
            disabled={save.pending || product.available <= 0}
            onClick={() => void adjust(-1)}
          >
            −
          </button>
          <span>{product.available}</span>
          <button
            type="button"
            className="btn btn--small"
            aria-label={`${product.name} 可用量加 1`}
            disabled={save.pending || product.available >= 9999}
            onClick={() => void adjust(1)}
          >
            ＋
          </button>
        </span>
      </td>
      <td>
        <span className={`badge ${product.listed ? 'badge--success' : 'badge--warning'}`}>
          {product.listed ? '上架' : '下架'}
        </span>
        {product.available === 0 && <span className="badge badge--danger">可用量 0</span>}
      </td>
      <td>
        <button type="button" className="btn btn--small" onClick={startEdit}>
          編輯
        </button>
        <ActionStatus state={save.state} />
      </td>
    </tr>
  )
}

function toDraft(p: Product): Draft {
  return {
    name: p.name,
    unitPrice: String(p.unitPrice),
    available: String(p.available),
    listed: p.listed,
  }
}
