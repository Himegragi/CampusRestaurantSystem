Codex（GPT-6）
2ad9d58

Important 2 則、Nit 0 則、Pre-existing 1 則

PR #19「執行環境與資料庫」。以 WSL `gh` 核對 GitHub 基準及最新提交，待審範圍為 `git diff f73994b...2ad9d58`，共 31 個變更檔案。

## 規範

### P1 [Important] 後端測試可清除部署資料庫

測試沿用部署環境的 `DATABASE_URL` 時會跳過內嵌 PostgreSQL。遷移測試會刪除該資料庫的 `schema_migrations`，使後續遷移失去已執行的紀錄。#17 起沿用同一設定的測試還會清空帳號與商家資料。測試預設應使用可丟棄的獨立資料庫；若允許指定外部測試庫，應使用專用設定並在執行清除前確認隔離。修正應由 #19 起向上傳遞。 [測試啟動](https://github.com/Himegragi/CampusRestaurantSystem/blob/2ad9d58/server/test/global-setup.ts#L99-L105)、[遷移測試](https://github.com/Himegragi/CampusRestaurantSystem/blob/2ad9d58/server/test/migrate.test.ts#L28-L35)、[#17 測試清除](https://github.com/Himegragi/CampusRestaurantSystem/blob/b0955f4/server/test/helpers.ts#L9-L12)

### P3 [Pre-existing] SOUP 表的測試工具收錄範圍未定

SDS §4 已列 Vitest，但未定義測試工具的納入範圍。#19 的內嵌 PostgreSQL 與 #23 的 Playwright 因此無法依表判斷是否該列。若團隊採用同一準則，請在後續文件版本註明範圍。 [SDS §4](https://github.com/Himegragi/CampusRestaurantSystem/blob/2ad9d58/mvp/SDS.md#L822)

## 需求

### P2 [Important] 閒置連線出錯可讓後端程序退出

`Db` 建立 PostgreSQL 連線池後未監聽 `error`。資料庫重啟或連線中斷時，閒置連線的背景錯誤可讓 Node.js 程序退出，屆時 `/health` 無法依 PR 承諾回 503。現有健康檢查測試替換了 `Db`。依 SDS §2.2 的資料庫錯誤處理與 PR 健康檢查契約，建議註冊連線池錯誤處理，並用獨立測試庫驗證斷線時程序存活、健康檢查回 503、恢復後回 200。 [Db 建構式](https://github.com/Himegragi/CampusRestaurantSystem/blob/2ad9d58/server/src/shared/db.ts#L15-L22)、[node-postgres 文件](https://node-postgres.com/apis/pool#events)

其餘交易提交、回滾、交易物件離開回呼後失效及時區皆有對應測試。未執行會清除資料的測試。
