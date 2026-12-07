import type { RouteDef } from '../app/router'

// 商家區的路由表。路徑一律以 /merchant 開頭；只改這個資料夾內的檔案。
export const merchantRoutes: RouteDef[] = [
  { path: '/merchant', render: () => <p>商家首頁（建置中）</p> },
]
