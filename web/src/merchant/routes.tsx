import type { RouteDef } from '../app/router'
import { OrdersPage } from './OrdersPage'
import { ProductsPage } from './ProductsPage'
import { SettingsPage } from './SettingsPage'

// 商家區的路由表。路徑一律以 /merchant 開頭；只改這個資料夾內的檔案。
export const merchantRoutes: RouteDef[] = [
  { path: '/merchant', render: () => <OrdersPage /> },
  { path: '/merchant/products', render: () => <ProductsPage /> },
  { path: '/merchant/settings', render: () => <SettingsPage /> },
]
