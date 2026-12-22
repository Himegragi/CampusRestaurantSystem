import { useCallback, useEffect, useState } from 'react'
import { ApiError } from '../api/client'
import type { PriceChangedDetails } from '../api/types'
import { Link, navigate } from '../app/router'
import { useAuth } from '../auth/AuthProvider'
import { ActionStatus } from '../ui/ActionStatus'
import { formatMoney } from '../ui/format'
import { useAction } from '../ui/useAction'
import { removeLine, setLineNote, setLineQuantity } from './cart'
import { StudentShell } from './StudentShell'
import { MAX_NOTE_LENGTH, cartTotal, readPending } from './storage'
import type { CartLine } from './storage'
import { RETRY_WINDOW_MS, applyNewPrices, canRetry, giveUpPending, priceDetails, queryPending, retryPending, submitCart } from './submit'
import type { SubmitOutcome } from './submit'
import { useStored } from './useStored'

type Task = 'submit' | 'retry' | 'query' | 'confirm-price'

interface Notice {
  tone: 'error' | 'info'
  message: string
  /** 受影響的明細（productId → 說明） */
  highlights?: Record<number, string>
  newPrices?: PriceChangedDetails
}

function noticeFor(error: ApiError, uncertain: boolean): Notice {
  const highlights: Record<number, string> = {}
  if (Array.isArray(error.details)) {
    for (const d of error.details as unknown[]) {
      if (typeof d !== 'object' || d === null) continue
      const { productId, available } = d as { productId?: unknown; available?: unknown }
      if (typeof productId !== 'number') continue
      if (error.code === 'INSUFFICIENT_STOCK') highlights[productId] = `可用量只剩 ${String(available)} 份`
      else if (error.code === 'PRODUCT_UNAVAILABLE') highlights[productId] = '已下架或不存在'
    }
  }
  const notice: Notice = { tone: 'error', message: error.message, highlights }
  if (error.code === 'PRICE_CHANGED') notice.newPrices = priceDetails(error.details)
  if (uncertain) {
    notice.message = `${error.message}。原本的送單結果還不確定，系統保留原識別並繼續查詢；若要改用新的內容或價格，請先放棄這次送單。`
  }
  return notice
}

export function CartPage() {
  const auth = useAuth()
  const accountId = auth.account?.accountId
  if (accountId === undefined) return null
  return (
    <StudentShell>
      <CartView accountId={accountId} />
    </StudentShell>
  )
}

function CartView({ accountId }: { accountId: number }) {
  const { cart, pending } = useStored(accountId)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [priceChange, setPriceChange] = useState<PriceChangedDetails | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [invalidLines, setInvalidLines] = useState<ReadonlySet<number>>(() => new Set())
  const lines = cart?.lines ?? []
  const hasInvalidLine = lines.some((line) => invalidLines.has(line.productId))
  const reportInvalid = useCallback((productId: number, invalid: boolean) => {
    setInvalidLines((previous) => {
      if (previous.has(productId) === invalid) return previous
      const next = new Set(previous)
      if (invalid) next.add(productId)
      else next.delete(productId)
      return next
    })
  }, [])
  const [, setTick] = useState(0)

  const handle = useCallback((o: SubmitOutcome) => {
    switch (o.kind) {
      case 'created':
        navigate(`/student/orders/${o.order.id}`)
        break
      case 'storage-unavailable':
        setNotice({ tone: 'error', message: '無法儲存送單識別，訂單尚未送出。請檢查瀏覽器儲存空間或設定後再試。' })
        break
      case 'reloading':
        break
      case 'empty':
        setInfo('購物車已經是空的（可能已在其他分頁送出），沒有重複送單。請到「我的訂單」確認。')
        break
      case 'not-found':
        setInfo('目前查不到這筆訂單；原請求可能還在處理，請稍後再查詢。')
        break
      case 'expired':
        setInfo('首次送出已超過 10 分鐘，只能查詢結果，不能重送。')
        setTick((t) => t + 1)
        break
      case 'price-changed':
        setPriceChange(o.products)
        break
      case 'rejected':
        setNotice(noticeFor(o.error, false))
        break
      case 'rejected-uncertain':
        setNotice(noticeFor(o.error, true))
        break
    }
  }, [])

  const task = useAction(async (kind: Task): Promise<void> => {
    if ((kind === 'submit' || kind === 'confirm-price') && hasInvalidLine) return
    setNotice(null)
    setInfo(null)
    let outcome: SubmitOutcome
    if (kind === 'submit') outcome = await submitCart(accountId)
    else if (kind === 'retry') outcome = await retryPending(accountId)
    else if (kind === 'query') outcome = await queryPending(accountId)
    else {
      if (priceChange) applyNewPrices(accountId, priceChange)
      setPriceChange(null)
      outcome = await submitCart(accountId) // 送出前才重讀；沒有待確認識別，所以是新識別
    }
    handle(outcome)
  })
  const { run } = task

  // 重新整理或重新登入後、以及恢復連線時：只查詢，不自動重送
  useEffect(() => {
    if (readPending(accountId)) void run('query')
    const onOnline = () => {
      if (readPending(accountId)) void run('query')
    }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [accountId, run])

  const locked = pending !== null
  const busy = task.pending
  const retryOk = pending ? canRetry(pending) : false

  return (
    <>
      <h1>購物車</h1>

      {pending ? (
        <section className="card" aria-label="結果待確認">
          <h2>結果待確認</h2>
          <p>
            {pending.uncertain
              ? '上一次送出訂單的結果還不確定，訂單可能已經成立。購物車已鎖定，請先查詢結果。'
              : '訂單送出中，購物車已鎖定。'}
          </p>
          <div className="stack">
            <button className="btn btn--block" type="button" disabled={busy} onClick={() => void run('query')}>
              查詢結果
            </button>
            <RetryOption
              retryOk={retryOk}
              uncertain={pending.uncertain}
              busy={busy}
              onRetry={() => void run('retry')}
            />
            <button
              className="btn btn--block"
              type="button"
              disabled={busy}
              onClick={() => {
                if (!giveUpPending(accountId)) {
                  setNotice({ tone: 'error', message: '無法清除送單識別，請檢查瀏覽器儲存設定後再試。' })
                  return
                }
                setNotice(null)
                setInfo('已放棄這次送單，購物車可以修改。請到「我的訂單」確認原本的訂單是否已成立。')
              }}
            >
              放棄這次送單
            </button>
          </div>
        </section>
      ) : null}

      {notice ? (
        <div className="status status--error" role="alert">
          <p>{notice.message}</p>
          {notice.newPrices && notice.newPrices.length > 0 ? (
            <ul>
              {notice.newPrices.map((p) => (
                <li key={p.productId}>
                  {p.name}：{formatMoney(p.unitPrice)}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {info ? (
        <p className="status status--loading" role="status">
          {info}
        </p>
      ) : null}

      {priceChange ? (
        <section className="card" role="alertdialog" aria-label="價格已變動">
          <h2>商品名稱或價格已變動</h2>
          <ul>
            {priceChange.map((p) => (
              <li key={p.productId}>
                {p.name}：{formatMoney(p.unitPrice)}
              </li>
            ))}
          </ul>
          <div className="row">
            <button className="btn btn--primary" type="button" disabled={busy || hasInvalidLine} onClick={() => void run('confirm-price')}>
              接受新價格並送出
            </button>
            <button className="btn" type="button" onClick={() => setPriceChange(null)}>
              先不送出
            </button>
          </div>
        </section>
      ) : null}

      {lines.length === 0 ? (
        <div className="card">
          <p>購物車是空的。</p>
          <Link to="/student">去逛逛商家</Link>
        </div>
      ) : (
        <>
          <p className="muted">
            商家：<strong>{cart?.merchantName}</strong>
          </p>
          {hasInvalidLine && <p className="hint">請修正明細的數量或備註後再送出訂單。</p>}
          <ul className="stack" style={{ listStyle: 'none', padding: 0 }}>
            {lines.map((l) => (
              <CartLineRow
                key={l.productId}
                line={l}
                accountId={accountId}
                locked={locked || busy}
                problem={notice?.highlights?.[l.productId]}
                onInvalid={reportInvalid}
              />
            ))}
          </ul>
          <div className="card row row--between">
            <strong>合計</strong>
            <strong className="money" data-testid="cart-total">
              {formatMoney(cartTotal(lines))}
            </strong>
          </div>
          <button
            className="btn btn--primary btn--block"
            type="button"
            disabled={busy || hasInvalidLine}
            onClick={() => void run('submit')}
          >
            送出訂單
          </button>
        </>
      )}
      <ActionStatus state={task.state} />
    </>
  )
}

/** 結果待確認時的重試選項：還能重試就給按鈕；結果不明但已超過時限就說明只能查詢；其他情況不顯示 */
function RetryOption({
  retryOk,
  uncertain,
  busy,
  onRetry,
}: {
  retryOk: boolean
  uncertain: boolean
  busy: boolean
  onRetry: () => void
}) {
  if (retryOk) {
    return (
      <button className="btn btn--block" type="button" disabled={busy} onClick={onRetry}>
        用原內容重試，可能成立訂單
      </button>
    )
  }
  if (uncertain) {
    return (
      <p className="hint">
        首次送出已超過 {RETRY_WINDOW_MS / 60000} 分鐘，只能查詢結果，不能重送。
      </p>
    )
  }
  return null
}

function CartLineRow({
  line,
  accountId,
  locked,
  problem,
  onInvalid,
}: {
  line: CartLine
  accountId: number
  locked: boolean
  problem?: string
  onInvalid: (productId: number, invalid: boolean) => void
}) {
  const [qty, setQty] = useState(String(line.quantity))
  const [note, setNote] = useState(line.note)
  const [qtyError, setQtyError] = useState<string | null>(null)
  const [noteError, setNoteError] = useState<string | null>(null)

  // 其他分頁或改價改了這一筆時同步。在 render 時比對，不用 effect：effect 較晚執行，會蓋掉剛輸入的內容與錯誤
  const [synced, setSynced] = useState({ quantity: line.quantity, note: line.note })
  if (synced.quantity !== line.quantity || synced.note !== line.note) {
    setSynced({ quantity: line.quantity, note: line.note })
    if (synced.quantity !== line.quantity) {
      setQty(String(line.quantity))
      setQtyError(null)
    }
    if (synced.note !== line.note) {
      setNote(line.note)
      setNoteError(null)
    }
  }
  useEffect(() => {
    onInvalid(line.productId, qtyError !== null || noteError !== null)
  }, [line.productId, noteError, onInvalid, qtyError])
  useEffect(() => () => onInvalid(line.productId, false), [line.productId, onInvalid])

  const changeQty = (text: string) => {
    setQty(text)
    const r = setLineQuantity(accountId, line.productId, text)
    setQtyError(r.ok ? null : r.message)
  }
  const changeNote = (text: string) => {
    setNote(text)
    const r = setLineNote(accountId, line.productId, text)
    setNoteError(r.ok ? null : r.message)
  }

  return (
    <li className={`card${problem ? ' student-line--problem' : ''}`} aria-label={line.name}>
      <div className="student-item">
        <strong>{line.name}</strong>
        <span className="money">單價 {formatMoney(line.unitPrice)}</span>
      </div>
      {problem ? (
        <p className="student-error" role="alert">
          {problem}
        </p>
      ) : null}
      <label className="field">
        <span>數量（1～20）</span>
        <input
          className="input student-qty"
          inputMode="numeric"
          value={qty}
          disabled={locked}
          aria-label={`${line.name} 數量`}
          onChange={(e) => changeQty(e.target.value)}
        />
      </label>
      {qtyError ? <p className="student-error" role="alert">{qtyError}</p> : null}
      <label className="field">
        <span>
          備註（{[...note].length}/{MAX_NOTE_LENGTH}）
        </span>
        <input
          className="input"
          value={note}
          disabled={locked}
          aria-label={`${line.name} 備註`}
          onChange={(e) => changeNote(e.target.value)}
        />
      </label>
      {noteError ? <p className="student-error" role="alert">{noteError}</p> : null}
      <div className="row row--between">
        <span className="money" aria-label={`${line.name} 小計`}>
          小計 {formatMoney(line.unitPrice * line.quantity)}
        </span>
        <button
          className="btn btn--small"
          type="button"
          disabled={locked}
          aria-label={`移除 ${line.name}`}
          onClick={() => removeLine(accountId, line.productId)}
        >
          移除
        </button>
      </div>
    </li>
  )
}
