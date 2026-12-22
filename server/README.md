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
- `npm test` 忽略繼承的 `DATABASE_URL`，預設啟動內嵌 PostgreSQL 17（`embedded-postgres`），測試結束後關閉並刪除資料。若要使用外部資料庫，請以 `TEST_DATABASE_URL` 指定專用資料庫，名稱須以 `_test` 結尾。測試會清除該資料庫中的表格或資料。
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
