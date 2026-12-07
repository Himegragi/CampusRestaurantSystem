import { useMemo, useSyncExternalStore } from 'react'
import { STORAGE_EVENT, parseStored, storageSnapshot } from './storage'
import type { Cart, PendingSubmission } from './storage'

function subscribe(cb: () => void): () => void {
  window.addEventListener('storage', cb) // 其他分頁的變更
  window.addEventListener(STORAGE_EVENT, cb) // 這個分頁的變更
  return () => {
    window.removeEventListener('storage', cb)
    window.removeEventListener(STORAGE_EVENT, cb)
  }
}

/** 目前帳號的購物車與待確認送單；其他分頁改動時自動更新 */
export function useStored(accountId: number): { cart: Cart | null; pending: PendingSubmission | null } {
  const snap = useSyncExternalStore(
    subscribe,
    () => storageSnapshot(accountId),
    () => '[null,null]',
  )
  return useMemo(() => {
    const [c, p] = JSON.parse(snap) as [string | null, string | null]
    return { cart: parseStored.cart(c), pending: parseStored.pending(p) }
  }, [snap])
}
