import type { RouteDef } from '../app/router'

// 學生區的路由表。路徑一律以 /student 開頭；只改這個資料夾內的檔案。
export const studentRoutes: RouteDef[] = [
  { path: '/student', render: () => <p>學生首頁（建置中）</p> },
]
