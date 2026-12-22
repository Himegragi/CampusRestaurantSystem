import { STALE_MESSAGE } from './usePolling'

/** 輪詢連續失敗時顯示：`<StaleNotice stale={polling.stale} />` */
export function StaleNotice({ stale }: { stale: boolean }) {
  if (!stale) return null
  return (
    <p className="status status--network" role="alert">
      {STALE_MESSAGE}
    </p>
  )
}
