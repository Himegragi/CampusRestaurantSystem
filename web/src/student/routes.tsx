import type { RouteDef } from '../app/router'
import { CartPage } from './CartPage'
import { MenuPage } from './MenuPage'
import { MerchantListPage } from './MerchantListPage'
import { OrderDetailPage } from './OrderDetailPage'
import { OrdersPage } from './OrdersPage'

// 學生區的路由表。路徑一律以 /student 開頭；只改這個資料夾內的檔案。
export const studentRoutes: RouteDef[] = [
  { path: '/student', render: () => <MerchantListPage /> },
  { path: '/student/merchants/:id', render: ({ params }) => <MenuPage merchantId={params.id} /> },
  { path: '/student/cart', render: () => <CartPage /> },
  {
    path: '/student/orders',
    render: ({ query }) => {
      const n = Number(query.get('page'))
      return <OrdersPage page={Number.isInteger(n) && n >= 1 ? n : 1} />
    },
  },
  { path: '/student/orders/:id', render: ({ params }) => <OrderDetailPage orderId={params.id} /> },
]
