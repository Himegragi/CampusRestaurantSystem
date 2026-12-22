# 端對端驗收（e2e）

以 Playwright 在真實瀏覽器操作執行中的系統，對應 `mvp/需求.md` §7 的五個驗收展示。

## 前置條件

- Node.js 24、Docker Desktop（Compose 2.24.4 以上，支援 `!override`）。
- 首次在 `e2e/` 執行 `npm ci` 和 `npx playwright install chromium webkit`。
- 驗收用 HTTPS 為 `https://localhost:8443`，Mailpit 為 `http://127.0.0.1:18025`。驗收環境只綁定這兩個本機連接埠。

## 執行

- 在專案根目錄執行 `.\e2e\run.ps1`，以獨立的 `campus-restaurant-e2e` Compose 專案與資料卷啟動乾淨環境，執行全部 9 項測試，並在結束時清理驗收環境。加 `-Keep` 可保留驗收環境供重跑。腳本使用 `e2e/.env`，缺少時才建立並產生隨機 `LOGIN_CODE_SECRET`。
- 手動執行時，先準備 `e2e/.env`（可依根目錄的 `.env.example` 建立，並設定 `LOGIN_CODE_SECRET`），再於專案根目錄執行 `docker compose -p campus-restaurant-e2e --env-file e2e/.env -f compose.yaml -f e2e/compose.yaml up --build -d --wait`。在 `e2e/` 執行 `npm test`。全域設定會檢查 `/health` 與 Mailpit，再執行 `seed-admin`。
- 驗收環境啟動後，可在 `e2e/` 執行 `npx playwright test --project=mobile-webkit` 只跑指定環境。手動清理時，使用相同的 Compose 參數，把 `up --build -d --wait` 換成 `down -v`。

## 測試環境（NFR-004）

| project | 引擎／裝置 | 用途 |
| --- | --- | --- |
| `desktop-chromium` | Chromium 1024×768（Chrome 與 Edge 同引擎） | 情境 1；情境 2～5 的商家與管理端 |
| `mobile-chromium` | Pixel 5 設定檔，寬 360 | 情境 2～5 的學生端 |
| `mobile-webkit` | iPhone 12 設定檔（Safari 引擎），寬 360 | 情境 2～5 的學生端 |

每次測試使用帶時間戳的信箱與商家名稱，不需重置資料庫；同一信箱 60 秒內不會重寄驗證碼。

## 證據

- 每次執行的資料位於 `e2e/evidence/<執行時間>-<程序編號>/`，內有 `results.json` 與 `screenshots/`。報告會列出完整提交雜湊、工作目錄是否有修改、所選環境、預期與實際執行數、是否完整執行、整體狀態，以及各情境的結果與 FR-023 量測。
- 完整執行的 `complete` 為 `true`。驗收通過還需 `status` 為 `passed` 且對應受驗收的提交。局部重跑與全域設定失敗各自留下報告。
