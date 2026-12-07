# 端對端驗收（e2e）

以 Playwright 在真實瀏覽器操作執行中的系統，對應 `mvp/需求.md` §7 的五個驗收展示。

## 前置條件

- Node.js 24、Docker Desktop（Compose 2）。
- 本機 `127.0.0.1:80` 若被其他程式佔用，一律使用 `https://localhost`（443），測試也是如此。
- 第一次使用：`cd e2e && npm ci && npx playwright install chromium webkit`。

## 執行

- 一鍵（建議）：`e2e/run.ps1`。會建立 `.env`（隨機 `LOGIN_CODE_SECRET`）、`docker compose down -v`、`up --build -d --wait`、跑完整測試，結束後關閉系統並刪除自己建立的 `.env`。加 `-Keep` 可保留系統。
- 手動：先 `cp .env.example .env`（換掉 `LOGIN_CODE_SECRET`）、`docker compose up --build -d --wait`，再在 `e2e/` 執行 `npm test`。`globalSetup` 會檢查 `/health`、Mailpit，並執行 `seed-admin`（可重複執行）。
- 只跑某個環境：`npx playwright test --project=mobile-webkit`。

## 測試環境（NFR-004）

| project | 引擎／裝置 | 用途 |
| --- | --- | --- |
| `desktop-chromium` | Chromium 1280×800（Chrome 與 Edge 同引擎） | 情境 1；情境 2～5 的商家與管理端 |
| `mobile-chromium` | Pixel 5 設定檔，寬 360 | 情境 2～5 的學生端 |
| `mobile-webkit` | iPhone 12 設定檔（Safari 引擎），寬 360 | 情境 2～5 的學生端 |

每次測試使用帶時間戳的信箱與商家名稱，不需重置資料庫；同一信箱 60 秒內不會重寄驗證碼。

## 證據

- 截圖：`mvp/acceptance/2026-12-07/screenshots/<情境>-<環境>-<序號>-<步驟>.png`
- 結果：`mvp/acceptance/2026-12-07/results.json`（通過與否、耗時、FR-023 量測毫秒、備註；同一情境與環境只保留最新一筆）
