Claude Code（Claude Opus 5.5）
2ad9d58

Important 1 則、Nit 1 則、Pre-existing 1 則

待審範圍：`git diff main...feat/mvp-runtime-db`（PR #19）。依據：SDS 2.2 共用基礎設施、2.3 執行環境、4 SOUP 識別。

## Important

**P1｜Important｜`server/src/shared/db.ts:21`**

- 問題：`new Pool(...)` 沒有註冊 `error` 事件。node-postgres 的連線池在閒置連線斷線（資料庫重啟、網路中斷）時會對 pool 發出 `error`；沒有監聽者時，Node 會把它當成未捕捉的例外，整個 app 程序結束。前端每 5 秒輪詢，池裡幾乎隨時有閒置連線，所以資料庫一重啟，app 就會跟著結束，`/health` 不會回 503。compose 的 `restart: unless-stopped` 會把 app 拉起來，但這段時間 Caddy 回 502，送單中的請求被切斷。
- 依據：SDS 2.2 `Db`（連線或 SQL 錯誤要回滾並往外拋，交由錯誤格式處理）；本 PR 說明「`/health` 連不上時回傳 503」。現有測試 `server/test/app.e2e.test.ts:81` 用 mock 取代 `Db`，沒有測到真實連線池的行為。
- 建議：在建構子加上 `this.pool.on('error', (err) => logger.warn(...))`（只記訊息，不中止程序），並補一個整合測試：先跑一次查詢讓連線回到池中，再用 `pg_terminate_backend` 終止那條閒置連線，確認程序仍在、下一次 `db.query` 成功。

## Nit

**P2｜Nit｜`server/test/global-setup.ts:101`、`server/test/migrate.test.ts:30`**

- 問題：只要環境裡有 `DATABASE_URL`，測試就直接使用那個資料庫。`migrate.test.ts` 會 `DROP TABLE schema_migrations`，#17 起的 `server/test/helpers.ts` 會 `TRUNCATE` 全部資料表。開發者若為了 `npm start` 設了 `DATABASE_URL`，接著在同一個 shell 跑 `npm test`，會清掉那個資料庫，而且之後 migration 會因為表已存在而失敗。`server/README.md` 只寫「有設定時直接使用該資料庫」，沒有警告。
- 建議：改讀專用的 `TEST_DATABASE_URL`，或要求資料庫名稱以 `_test` 結尾才執行。

## Pre-existing

**P3｜Pre-existing｜SDS 4 SOUP 識別**

- 問題：SDS 4 把 Vitest 列為 SOUP，但沒有說測試用的工具是否都要列。本 PR 加入的 `embedded-postgres`、`supertest`、`@swc/core`、`unplugin-swc`（devDependencies），以及 #23 的 Playwright，都不在表中。
- 建議：由人決定是否補進 SDS 4，或在 SDS 4 註明「只列執行期與 Vitest，其他測試工具以 `package.json` 為準」。SDS 已定版，這屬於文件決策。

## 驗證表對應

本 PR 對應 SDS 2.3「共通需求對應」：DR-002 有時區測試（`server/test/db.test.ts`）。NFR-004、NFR-006、DR-001、DC-001／002 屬於之後的階段。沒有缺漏的列。

## 其他檢查項目

- 交易：`Db.transaction` 的提交、回滾、拋例外、`Tx` 離開 `fn` 後失效都符合 SDS 2.2，並有測試；COMMIT 失敗時會走 catch 回滾後再拋出，行為正確。
- 錯誤格式：`AllExceptionsFilter` 對未預期的例外回 500 `INTERNAL_ERROR`，不回顯內部訊息；只記錄 stack，不含 pg 錯誤的 `detail`（不會帶出參數值）。
- 權限、模組越界：本階段沒有業務端點，不適用。
