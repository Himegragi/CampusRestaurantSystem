# 系統測試（testing）

依 [STS](../mvp/STS.md) §2 的 56 個測試案例，用三種方式各自判定一次，各自產生報告。三套測試都不修改 `server/`、`web/`、`mvp/` 的任何檔案。

| | [白箱（whitebox）](whitebox/README.md) | [黑箱（blackbox）](blackbox/README.md) | [無框架（noframework）](noframework/README.md) |
| --- | --- | --- | --- |
| 測什麼 | 程式與資料庫內部 | 執行中系統的對外行為 | 執行中系統的對外行為，加上資料庫內部 |
| 怎麼測 | Vitest 直接呼叫 `server/src`、`web/src`；真實 PostgreSQL；jsdom 畫面 | Playwright 對 `https://localhost` 打 API、操作 Chromium 與 WebKit；讀 Mailpit 的信 | 只用 Node.js 內建模組與自己寫的執行器：`node:https` 打 API、經 app 容器查資料庫、直接執行 `server/src` 純函式與 `web/src` 不碰 React 的模組 |
| 測試框架 | Vitest | Playwright | 無（不需要 `npm install`） |
| 需要 | Node.js 24 | Node.js 24、Docker Desktop | Node.js 24、Docker Desktop |
| 時間 | 約 30 秒 | 約 2～5 分鐘（含重建系統） | 約 1～3 分鐘（含重建系統） |
| 補其他套件的缺 | 時間邊界、並行的先後順序、資料庫 CHECK、`cancelled_by`、例外不洩漏、原始碼檢查、元件畫面 | 真實瀏覽器、HTTPS、360 px 與 1024 px 版面、兩個頁面之間 10 秒內同步、整套系統串起來 | 在執行中的系統上排定並行的先後順序、改時間、查內部狀態 |
| 部分條件未驗證的案例 | 4 個（需要執行中的系統與真實瀏覽器） | 10 個（需要看內部）；沒加 `-Slow` 時，其中 TC-001-02 改標「未完整執行」，不算通過 | 20 個（畫面的部分），另有 2 個不在範圍（輪詢 hook、版面） |

三套都通過，才代表該案例在內部、外部與實際部署的系統上都成立。

## 執行

```powershell
cd testing
.\run-all.ps1              # 依序跑白箱、黑箱（重建系統）、無框架（重建系統），最後列出三份報告
.\run-all.ps1 -Whitebox    # 只跑白箱
.\run-all.ps1 -Blackbox    # 只跑黑箱
.\run-all.ps1 -NoFramework # 只跑無框架
```

也可以進各自的資料夾執行，見各自的 README。

白箱另外由 GitHub Actions（[check.yml](../.github/workflows/check.yml)）在每次 PR 與 push 到 main 時執行，56 個案例的結果寫在該次執行的摘要頁；黑箱與無框架只在本機執行。

> **會清空本機系統的資料**：黑箱、無框架、覆蓋率重建系統時會執行 `docker compose down -v`，和平常 `docker compose up` 是同一套系統（專案名稱 `campus-restaurant`）。資料庫內容會被刪除，測完也會關閉系統。本機系統有要保留的資料時，先不要執行。

## 覆蓋率

[coverage/](coverage/README.md) 量測三套各自執行到多少受測程式，並比較有測試框架（白箱 ＋ 黑箱）與沒有測試框架（無框架）的差異。三套用同一份項目清單、同一種方法計算，數字可以直接比較。

| | 後端 敘述 | 後端 分支 | 前端 敘述 | 前端 分支 |
| --- | ---: | ---: | ---: | ---: |
| 有框架合計 | 92.8% | 86.4% | 92.0% | 84.5% |
| 無框架 | 89.9% | 81.3% | 26.2% | 21.2% |

（2026-12-22，受測程式 commit beba1e3，測試含對齊 STS v0.3 的修改）後端相近；前端差距來自畫面元件：無框架沒有瀏覽器與 jsdom，執行不到 React 元件。

```powershell
cd testing/coverage
npm ci
node run.mjs               # 依序跑三套測試並收集覆蓋率，約 4～10 分鐘
```

## 檔案

| 位置 | 內容 |
| --- | --- |
| `shared/sts-cases.ts` | 56 個案例的編號、需求、標題、STS 層級（三套共用；STS 修改案例時同步修改） |
| `whitebox/` | 白箱測試，結果在 `whitebox/results/` |
| `blackbox/` | 黑箱測試，結果在 `blackbox/results/` |
| `noframework/` | 無框架測試，結果在 `noframework/results/` |
| `coverage/` | 三套測試的覆蓋率比較，結果在 `coverage/results/` |
