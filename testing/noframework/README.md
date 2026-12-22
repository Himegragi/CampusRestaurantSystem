# 無框架系統測試（noframework）

這一套用 [STS](../../mvp/STS.md) §2 的 56 個測試案例測試，**不使用任何測試框架**，也不需要 `npm install`。只用 Node.js 內建的模組，加上一個自己寫的小型執行器。不修改 `server/`、`web/`、`mvp/` 的任何檔案。

## 「沒有框架」指的是什麼

| | 框架版（白箱、黑箱） | 這一套 |
| --- | --- | --- |
| 登記與執行測試 | Vitest／Playwright 的 `test()` | 自己寫的 [lib/runner.mjs](lib/runner.mjs)（約 70 行）：登記測試、同時執行、處理逾時、收集結果 |
| 判斷對錯 | `expect(...).toBe(...)` | Node 標準函式庫的 `node:assert/strict`（只有比對函式，沒有執行器） |
| 報告 | 框架的 reporter | 自己寫的 [lib/report.mjs](lib/report.mjs)，判定每個案例並輸出 `report.md` 與 `results.json` |
| 瀏覽器 | Playwright（Chromium、WebKit） | 沒有瀏覽器 |
| 相依套件 | `node_modules` 數百個套件 | 無 |

## 怎麼測

1. **HTTPS API**：用 `node:https` 對 `https://localhost` 送請求，從 Mailpit 讀驗證碼信，和使用者走的路相同。
2. **資料庫通道**：資料庫沒有對外開 port，所以在 app 容器裡啟動一個暫時的 node 程序，用 app 已經安裝的 `pg` 套件連線（[lib/docker.mjs](lib/docker.mjs)）。用途有四個：
   - 查內部狀態：輸錯次數、`cancelled_by`、Session 列、資料庫 CHECK。
   - 改時間：把 `sent_at`、`expires_at` 往前移，不必等 60 秒、10 分鐘、24 小時。
   - 排定先後順序：先拿走資料列的鎖，等系統的請求都在鎖前排隊，再放行。PostgreSQL 依排隊順序給鎖，所以「同時發生」的案例每次都照指定的順序執行，結果固定。
   - 製造未預期的例外：暫時在測試自己的商家資料列加上會丟錯的 trigger，測完立刻移除。
3. **伺服器的純函式**：直接匯入 `server/src` 的 `.ts`（狀態機、驗證碼檢查、cookie、信箱），Node 會去掉型別後執行。
4. **前端不碰 React 的模組**：直接匯入 `web/src` 的送單、購物車、API client、格式與檢查函式。全域的 `fetch` 換成模擬的瀏覽器（[lib/browser.mjs](lib/browser.mjs)），請求轉送到執行中的系統，也可以指定讓某個請求斷線、逾時或「伺服器已處理但回應遺失」。

## 做不到的部分

沒有框架就沒有瀏覽器、DOM 和 React 渲染，畫面上的顯示與操作都無法驗證：

- **部分條件未驗證（20 個）**：STS 的預期結果有一部分是畫面，例如倒數、確認對話框、「處理中…」、導向登入頁。這些案例的伺服器行為與前端模組邏輯都有驗證，畫面的部分列在 [cases.mjs](cases.mjs) 的 `LIMITS`。
- **不在範圍（2 個）**：TC-023-01（輪詢寫在 React hook 裡）與 TC-N04-01（版面需要真實瀏覽器排版）。

這些缺口由黑箱測試（真實瀏覽器）與白箱測試（jsdom 元件測試）補上。

## 執行

需要 Node.js 24 以上與 Docker Desktop。

```powershell
cd testing/noframework
node run.mjs               # 從乾淨狀態重建系統，跑全部測試，測完關閉系統
node run.mjs --keep        # 測完不關閉系統、不刪除自動建立的 .env
node run.mjs --no-rebuild  # 直接測目前執行中的系統（測完也不關閉）
node run.mjs --grep TC-015 # 只跑名稱、案例編號或檔名含有這段文字的測試
node run.mjs --jobs 3      # 同時執行的測試數（預設 6）
node run.mjs --list        # 只列出測試
```

沒有 `.env` 時會從 `.env.example` 建立一份（`LOGIN_CODE_SECRET` 隨機產生），測完刪除。

> 不加選項時會執行 `docker compose down -v`，刪除本機系統的資料庫內容（和平常 `docker compose up` 是同一套）。`--no-rebuild` 不刪資料，但會新增資料、改寫測試資料的時間，也會暫時建立 trigger。兩種都不要對保存真實資料的環境執行。

## 結果

每次執行寫在 `results/<時間>_<commit>/`：

- `report.md`：每個案例的判定、失敗的測試與錯誤訊息、未驗證的條件、量測值、全部測試的耗時。
- `results.json`：相同內容，給程式讀取。

| 判定 | 意思 |
| --- | --- |
| 通過 | 標了這個案例的測試全部通過，而且沒有未驗證的條件 |
| 通過（部分條件未驗證） | 測試全部通過，但有 `LIMITS` 列出的條件，或這次執行沒有觀察到的情況 |
| 失敗 | 至少一個測試失敗 |
| 未執行 | 沒有測試標這個案例 |
| 不在範圍 | 沒有測試，原因寫在 `OUT_OF_SCOPE` |

有測試失敗，或完整執行時有「未執行」的案例，`run.mjs` 結束碼為 1。

## 檔案

| 位置 | 內容 |
| --- | --- |
| `run.mjs` | 入口：重建系統、檢查連線、啟動資料庫通道、登入第一位管理員、執行、寫報告、關閉系統 |
| `cases.mjs` | 匯入 `../shared/sts-cases.ts` 的 56 個案例，寫這一套的 `LIMITS` 與 `OUT_OF_SCOPE` |
| `lib/runner.mjs` | 測試執行器 |
| `lib/report.mjs` | 案例判定與報告 |
| `lib/http.mjs` | HTTPS 請求與保存 cookie 的連線 |
| `lib/mail.mjs` | 讀 Mailpit |
| `lib/docker.mjs` | docker compose、系統運作日誌、資料庫通道 |
| `lib/sys.mjs` | 登入、建立商家與商品、送單與訂單操作 |
| `lib/browser.mjs` | 在 Node 執行前端模組用的 localStorage 與模擬瀏覽器 |
| `lib/check.mjs`、`lib/model.mjs` | 判斷用的小工具、狀態表與欄位白名單 |
| `tests/*.mjs` | 測試：帳號、菜單、送單、訂單處理、非功能需求、伺服器純函式、前端模組 |

## 新增測試

在 `tests/` 的檔案裡呼叫 `test(名稱, [案例編號…], async (t) => { … })`。`t.db` 是資料庫通道，`t.note(案例, 文字)` 記下量測值，`t.limit(案例, 文字)` 記下這次沒驗證到的條件。以下測試加 `{ serial: true }`，等其他測試跑完後一個一個執行：會在資料庫先拿鎖的測試（系統的連線池只有 10 條，被擋住的請求各占一條，和其他測試同時跑會互相卡住；同時被擋住的請求也不要超過 10 個）、會改資料庫結構的測試，以及使用模擬瀏覽器的前端測試（全域的 `fetch` 只有一份）。STS 新增或刪除案例時，同步修改 `../shared/sts-cases.ts`。
