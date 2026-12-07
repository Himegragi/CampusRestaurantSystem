# 校園點餐系統後端（server）

NestJS 11 + TypeScript，需要 Node.js 24 以上。

## 安裝

```
npm ci
```

## 常用指令

- `npm run typecheck`：型別檢查
- `npm run build`：編譯到 `dist/`
- `npm test`：執行 Vitest（`src/**/*.test.ts` 與 `test/**/*.test.ts`）
- `npm start`：啟動已編譯的伺服器（預設埠 3000，可用 `PORT` 環境變數調整）
- `npm run migrate`：執行資料庫 migration（需先 build）
- `npm run seed:admin`：以 `FIRST_ADMIN_EMAIL` 建立第一位管理員（需先 build 並完成 migration；已存在則不動作，該信箱屬於非管理員帳號時失敗）

## 驗證

啟動時需要環境變數 `DATABASE_URL`。啟動後 `GET /health` 應回傳 `{"status":"ok","db":"ok"}`，資料庫連不上時回 503 `DB_UNAVAILABLE`。錯誤一律回傳 JSON：`{ code, message, details? }`。

## 環境變數

- `DATABASE_URL`：PostgreSQL 連線字串。
- `LOGIN_CODE_SECRET`：驗證碼 HMAC 密鑰，至少 32 個字元（`openssl rand -hex 32`），缺少或過短時啟動失敗。
- `MAILPIT_URL`：Mailpit 的 HTTP 位址（例如 `http://mailpit:8025`），以其 `/api/v1/send` 寄信。
- `MAIL_FROM`：寄件人信箱。
- `FIRST_ADMIN_EMAIL`：只有 `seed:admin` 使用。

## 資料庫與測試

- `Db.transaction(fn)` 依 SDS §2.2：`fn` 回傳 `{ commit, value }` 決定提交或回滾，拋出例外則回滾後往外拋；`Tx` 離開 `fn` 後不能再用。
- Migration 是 `migrations/NNNN_說明.sql`，依檔名順序各自在一個交易內套用，紀錄在 `schema_migrations`，見 [migrations/README.md](migrations/README.md)。
- `npm test` 沒有設定 `DATABASE_URL` 時，會自動啟動內嵌的 PostgreSQL 17（`embedded-postgres`），測試結束後關閉並刪除資料；有設定時直接使用該資料庫。
- Windows 上專案路徑含中文時，`initdb` 無法處理該路徑，測試會把 PostgreSQL 執行檔複製到 `%TEMP%\campus-pg-test` 再啟動（第一次約 100 MB）。

## 身分 API（階段 2）

所有寫入請求（POST/PUT/PATCH/DELETE）的 `Content-Type` 必須是 `application/json`，否則回 415；登出也要送 `{}`。Session 放在 cookie `sid`（`HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=86400`），編號不會出現在回應主體。

| 端點 | 角色 | 回應 |
| --- | --- | --- |
| `POST /auth/code` `{ email }` | 任何人 | 202；429 `RESEND_TOO_SOON`、503 `EMAIL_SEND_FAILED` 都帶 `Retry-After`（秒） |
| `POST /auth/login` `{ email, code }` | 任何人 | 200 `{ role }` 並設定 cookie；422 `CODE_INVALID` |
| `POST /auth/logout` | 已登入 | 204，清除 cookie |
| `GET /auth/me` | 已登入 | `{ accountId, email, role, merchantId }` |
| `GET /admin/accounts` | ADMIN | 商家與管理員帳號 |
| `POST /admin/accounts` `{ email, role, merchantId? }` | ADMIN | 201 `{ accountId }`；400、404、409 |

其他模組用 `@UseGuards(AuthGuard) @Roles('MERCHANT')` 保護端點、`@CurrentActor()` 取得 `Actor`，並匯入 `IdentityModule`。

## 商家與菜單 API（階段 3）

| 端點 | 角色 | 回應 |
| --- | --- | --- |
| `POST /admin/merchants` `{ name, location?, pickupInstructions? }` | ADMIN | 201 `{ merchantId }`；400 |
| `PATCH /admin/merchants/:id` | ADMIN | 200 商家；400、404 |
| `GET /merchant/me` | MERCHANT | 所屬商家 |
| `PATCH /merchant/accepting` `{ accepting }` | MERCHANT | 200 商家；400 |
| `GET /merchant/products` | MERCHANT | 所屬商品（含下架） |
| `POST /merchant/products` `{ name, unitPrice, available, listed? }` | MERCHANT | 201 商品；400 |
| `PATCH /merchant/products/:id` | MERCHANT | 200 商品；400、404 |
| `GET /merchants` | 任何人 | `[{ id, name, location, accepting }]` |
| `GET /merchants/:id/menu` | 任何人 | 商家資料與上架商品；404 |

商家端點的商家編號只取自 Session；`:id` 不是正整數時回 404。PATCH 只更新有提供的欄位。

## MenuForOrders（階段 3，僅內部使用）

`MenuForOrders`（注入 token `MENU_FOR_ORDERS`，實作為 `StockReservation`）是 Orders 在送單交易內呼叫的「檢查並保留」介面，不對外提供 HTTP。`reserveForOrder(tx, request)` 依序鎖商家（共享鎖）與商品（依編號排序），成功時扣減可用量並回傳商家名稱與商品快照；業務拒絕（`MERCHANT_NOT_ACCEPTING`、`PRODUCT_UNAVAILABLE`、`PRICE_CHANGED`、`INSUFFICIENT_STOCK`）以回傳值表示，由呼叫端決定提交或回滾。`releaseForOrder(tx, lines)` 把數量加回（含下架商品，不受 9999 上限限制）。

## 訂單 API（階段 4a：送單與學生查詢）

學生端點（`@Roles('STUDENT')`）；商家與管理員回 403。時間欄位為 ISO 字串或 `null`。

| 端點 | 回應 |
| --- | --- |
| `POST /orders`，標頭 `Idempotency-Key`（UUID），主體 `{ merchantId, lines: [{ productId, quantity, note?, expectedName, expectedUnitPrice }] }` | 201 新訂單、200 同識別的原訂單（皆為 `OrderView`，含 `pickupCode`）；400；409 `MERCHANT_NOT_ACCEPTING`、`PRODUCT_UNAVAILABLE`、`PRICE_CHANGED`、`INSUFFICIENT_STOCK`（後三者 `details` 見 SDS 3.3.3） |
| `GET /orders/by-submission/:key` | 200 `OrderView`；400（非 UUID）；404（尚未查到）。所有回應（含 401/403）都帶 `Cache-Control: no-store` |
| `GET /orders?page=` | 自己的訂單，新到舊，每頁 20 筆；`page` 預設 1，不合法回 400 |
| `GET /orders/:id` | 200 `OrderView`；他人或不存在的編號回 404 |

金額一律由伺服器依商品快照計算，前端送來的金額欄位會被忽略。同一學生同一識別最多一張訂單（唯一限制 `orders_student_submission_key`）。

送單日誌：`StudentOrderController.submit` 在 `finally` 寫一行 JSON（Nest `Logger`，context `OrderSubmission`）：`time`、`studentId`、`merchantId`、`submissionKey`、`status`、`orderId`（201/200）或 `code`（400/409；5xx 為 `INTERNAL_ERROR`），缺少的欄位為 `null`。不含取餐碼與電子郵件。守衛擋下的 401/403 不會進入處理函式，不記錄。
