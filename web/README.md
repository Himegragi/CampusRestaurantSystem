# 校園點餐系統前端（web）

React 19 + TypeScript（strict）+ Vite 7。正式相依套件只有 `react`、`react-dom`；沒有路由、UI、狀態或資料查詢套件。測試用 Vitest 3、jsdom、Testing Library（只在開發時使用）。需要 Node.js 24 以上。

## 指令

- `npm ci`：安裝（版本全部固定，`.npmrc` 設定 `save-exact=true`）
- `npm run dev`：開發伺服器（http://localhost:5173）。API 路徑 `/auth`、`/admin`、`/merchant`、`/merchants`、`/orders`、`/health` 會代理到 `http://localhost:3000`，所以要先啟動後端（`server/`，見 [server/README.md](../server/README.md)）。
- `npm test`：Vitest
- `npm run typecheck`：型別檢查
- `npm run build`：輸出到 `dist/`。後端會從 `server/public`（可用環境變數 `WEB_ROOT` 指定）提供這些檔案；Docker 映像在建置時自動完成，見 [server/Dockerfile](../server/Dockerfile)。

## 資料夾

| 路徑 | 內容 |
| --- | --- |
| `src/app/` | hash 路由（`router.tsx`）、角色導向（`App.tsx`、`roles.ts`）、路由總表（`routes.ts`） |
| `src/api/` | `client.ts`（`api.get/post/patch`、`ApiError`、`NetworkError`）與 `types.ts`（後端回應型別） |
| `src/auth/` | `AuthProvider`、`useAuth()`、登入頁 |
| `src/ui/` | 共用元件與工具：`Layout`、`useAction`、`ActionStatus`、`usePolling`、`StaleNotice`、`format.ts` |
| `src/student/`、`src/merchant/`、`src/admin/` | 各角色的畫面，各自匯出 `routes.tsx` |
| `src/styles.css` | 全部樣式（CSS 變數與共用 class） |
| `src/test-utils.ts` | 測試用 `mockFetch`、`jsonResponse` |

## 區域資料夾規則

- 路由是 `#/student/...`、`#/merchant/...`、`#/admin/...`、`#/login`。每個區域只在自己的 `routes.tsx` 匯出 `RouteDef[]`（`{ path, render({ params, query }) }`，路徑以區域名稱開頭，`:id` 為參數）；角色與區域不符時自動導向自己的首頁。
- 只修改自己資料夾內的檔案；需要共用元件、型別或樣式有缺時，另外提出。
- 所有會改資料的按鈕都用 `useAction()` 搭配 `<ActionStatus>`（NFR-006）；定時更新的資料用 `usePolling`（SDS 3.3.2）。
- 使用者輸入的文字（商品名稱、備註、原因）一律用 React 文字節點顯示，禁止 `dangerouslySetInnerHTML`（有測試掃描 `src/`，檔案內連這個字串都不能出現）。
