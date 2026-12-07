import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { AnchorHTMLAttributes, ReactNode } from 'react'

// 極簡 hash router：路徑放在 `#/...`，所以畫面路由不會和後端 API 路徑衝突，
// 伺服器也不需要 SPA fallback。路徑以 `:name` 表示參數，例如 `/student/orders/:id`。

export interface RouteContext {
  params: Record<string, string>
  query: URLSearchParams
}

export interface RouteDef {
  /** 完整路徑，必須以所屬區域開頭：`/student`、`/merchant`、`/admin` */
  path: string
  render: (ctx: RouteContext) => ReactNode
}

export interface MatchedRoute {
  route: RouteDef
  params: Record<string, string>
}

export interface ParsedLocation {
  path: string
  query: URLSearchParams
}

export function parseHash(hash: string): ParsedLocation {
  let h = hash.startsWith('#') ? hash.slice(1) : hash
  const q = h.indexOf('?')
  const search = q >= 0 ? h.slice(q + 1) : ''
  if (q >= 0) h = h.slice(0, q)
  if (!h.startsWith('/')) h = '/' + h
  if (h.length > 1 && h.endsWith('/')) h = h.slice(0, -1)
  return { path: h, query: new URLSearchParams(search) }
}

export function matchRoute(table: readonly RouteDef[], path: string): MatchedRoute | null {
  const segs = path.split('/').filter(Boolean)
  for (const route of table) {
    const pat = route.path.split('/').filter(Boolean)
    if (pat.length !== segs.length) continue
    const params: Record<string, string> = {}
    let ok = true
    for (let i = 0; i < pat.length; i++) {
      const p = pat[i]
      if (p.startsWith(':')) {
        try {
          params[p.slice(1)] = decodeURIComponent(segs[i])
        } catch {
          ok = false
          break
        }
      } else if (p !== segs[i]) {
        ok = false
        break
      }
    }
    if (ok) return { route, params }
  }
  return null
}

function subscribe(cb: () => void): () => void {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}
const getHash = (): string => window.location.hash

/** 目前的路徑與查詢字串（隨 hash 變化重新渲染） */
export function useRoute(): ParsedLocation {
  const hash = useSyncExternalStore(subscribe, getHash, () => '')
  return useMemo(() => parseHash(hash), [hash])
}

/** 跳到 `path`（例如 `/student/orders/3?x=1`）；replace 為 true 時不留歷史紀錄 */
export function navigate(path: string, opts: { replace?: boolean } = {}): void {
  const target = '#' + (path.startsWith('/') ? path : '/' + path)
  if (window.location.hash === target) return
  if (opts.replace) {
    window.history.replaceState(null, '', target)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  } else {
    window.location.hash = target
  }
}

export function Redirect({ to }: { to: string }): ReactNode {
  useEffect(() => {
    navigate(to, { replace: true })
  }, [to])
  return null
}

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { to: string }

/** 站內連結；目前路徑相符時帶 aria-current="page" */
export function Link({ to, children, ...rest }: LinkProps) {
  const { path } = useRoute()
  const current = parseHash(to).path === path
  return (
    <a href={'#' + (to.startsWith('/') ? to : '/' + to)} aria-current={current ? 'page' : undefined} {...rest}>
      {children}
    </a>
  )
}
