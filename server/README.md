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

## 驗證

啟動時需要環境變數 `DATABASE_URL`。啟動後 `GET /health` 應回傳 `{"status":"ok","db":"ok"}`，資料庫連不上時回 503 `DB_UNAVAILABLE`。錯誤一律回傳 JSON：`{ code, message, details? }`。

## 資料庫與測試

- `Db.transaction(fn)` 依 SDS §2.2：`fn` 回傳 `{ commit, value }` 決定提交或回滾，拋出例外則回滾後往外拋；`Tx` 離開 `fn` 後不能再用。
- Migration 是 `migrations/NNNN_說明.sql`，依檔名順序各自在一個交易內套用，紀錄在 `schema_migrations`，見 [migrations/README.md](migrations/README.md)。
- `npm test` 忽略繼承的 `DATABASE_URL`，預設啟動內嵌 PostgreSQL 17（`embedded-postgres`），測試結束後關閉並刪除資料。若要使用外部資料庫，請以 `TEST_DATABASE_URL` 指定專用資料庫，名稱須以 `_test` 結尾。測試會清除該資料庫中的表格或資料。
- Windows 上專案路徑含中文時，`initdb` 無法處理該路徑，測試會把 PostgreSQL 執行檔複製到 `%TEMP%\campus-pg-test` 再啟動（第一次約 100 MB）。
