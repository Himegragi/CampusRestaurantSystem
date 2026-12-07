import type { RouteDef } from '../app/router'
import { AccountsPage } from './AccountsPage'
import { MerchantsPage } from './MerchantsPage'

// 管理端的路由表。路徑一律以 /admin 開頭；只改這個資料夾內的檔案。
export const adminRoutes: RouteDef[] = [
  { path: '/admin', render: () => <MerchantsPage /> },
  { path: '/admin/accounts', render: () => <AccountsPage /> },
]
