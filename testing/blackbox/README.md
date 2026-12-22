# 黑箱系統測試（blackbox）

對執行中的系統，逐一判定 [STS](../../mvp/STS.md) §2 的 56 個測試案例，產生每個案例的通過與否報告。不讀、不改後端與前端程式，只看系統對外的行為。

## 黑箱的範圍

| 可以使用 | 不使用 |
| --- | --- |
| `https://localhost` 的 HTTP API 與網頁（Playwright 操作真實瀏覽器） | 資料庫（不查詢、不寫入） |
| Mailpit 收到的驗證碼信 | 後端或前端的程式、函式、內部類別 |
| `docker compose logs app`：系統運作日誌是系統的輸出 | `FixedClock` 等測試替身（伺服器時鐘無法快轉） |
| `docker compose exec app node dist/identity/seed-admin.js`：部署時建立第一位管理員的步驟 | |

因此有些條件原理上無法黑箱驗證，例如 Session 24 小時到期、資料庫 CHECK、`cancelled_by`。這些條件寫在 [lib/cases.ts](lib/cases.ts)，報告會列出來，該案例標為「通過（部分條件未驗證）」，不會標成「通過」。

## 執行

需要 Node.js 24 以上、Docker Desktop（Compose 2）。第一次執行會自動 `npm ci` 並下載 Chromium 與 WebKit。

```powershell
cd testing/blackbox
.\run.ps1                 # 從乾淨狀態重建系統 → 全部測試 → 關閉系統（約 5 分鐘）
.\run.ps1 -Slow           # 另外執行要等 10 分鐘的測試（驗證碼逾期）；正式結果要用這個
.\run.ps1 -Keep           # 測完保留系統，方便查看
.\run.ps1 -NoRebuild      # 不重建，直接測目前執行中的系統
.\run.ps1 -NoRebuild -- --project=api        # 只跑 API 測試
.\run.ps1 -NoRebuild -- --grep "TC-016-03"   # 只跑某個案例
```

`run.ps1` 沒有 `.env` 時會依 `.env.example` 建立一份（隨機 `LOGIN_CODE_SECRET`），結束時刪除。系統已經在執行時，也可以直接 `npm test`。

> 重建系統會執行 `docker compose down -v`，刪除本機系統的資料庫內容（和平常 `docker compose up` 是同一套）。本機有要保留的資料時，先不要執行；`-NoRebuild` 不刪資料，但會在資料庫新增測試資料。

| 環境變數 | 預設 | 用途 |
| --- | --- | --- |
| `BLACKBOX_BASE_URL` | `https://localhost` | 系統網址 |
| `BLACKBOX_MAILPIT_URL` | `http://127.0.0.1:8025` | Mailpit 網址 |
| `BLACKBOX_WORKERS` | `4` | 同時執行的測試數 |
| `BLACKBOX_SLOW` | 不設 | 設為 `1` 時執行驗證碼逾期測試 |
| `BLACKBOX_DOCKER_BIN` | 不設 | `docker` 不在 PATH 時，指定所在資料夾 |
| `BLACKBOX_JS_COVERAGE` | 不設 | 指定資料夾時收集 Chromium 執行前端程式的覆蓋率（由 [../coverage](../coverage/README.md) 設定，平常不用） |

## 結果

每次執行寫在 `results/<時間>_<commit>/`，不覆蓋舊結果：

- `report.md`：整體結果、56 個案例的結果、失敗原因、未驗證的條件、每個測試的耗時。
- `results.json`：同樣的內容，含受測 commit、`server/`、`web/` 等是否有未提交的修改、執行參數。

判定方式依 STS §4.1：案例對應的每個測試在每個執行環境都通過才算通過，任一個失敗就失敗，有測試被略過就不算通過。

| 結果 | 意思 |
| --- | --- |
| 通過 | 所有對應測試都通過，沒有無法驗證的條件 |
| 通過（部分條件未驗證） | 所有對應測試都通過，但有黑箱無法驗證的條件 |
| 失敗 | 至少一個對應測試失敗 |
| 未完整執行 | 執行的測試都通過，但有測試被略過（例如沒加 `-Slow` 的 TC-001-02） |
| 未執行 | 這次沒有選到對應的測試（只跑部分測試時），或系統沒有啟動 |

有案例是「未執行」或「未完整執行」時，整體結果不會是「通過」。

## 執行環境

| project | 內容 |
| --- | --- |
| `api` | 只打 HTTP API，不開瀏覽器 |
| `desktop-chromium` | 商家與管理端畫面，1024×768（NFR-004 的最小寬度；Chrome 與 Edge 同為 Chromium）；驗收展示 1 另以 1280×800 執行 |
| `mobile-chromium` | 學生端畫面，Pixel 5 設定檔、寬 360 |
| `mobile-webkit` | 學生端畫面，iPhone 12 設定檔、寬 360（Safari 引擎的模擬，不是實機） |

HTTPS 使用 Caddy 的內部 CA，測試忽略憑證錯誤，只驗證服務經 HTTPS 提供與 HTTP 會轉向 HTTPS。

## 檔案

| 位置 | 內容 |
| --- | --- |
| `tests/api/` | API 測試：帳號、菜單、點餐與送單、訂單處理、非功能需求 |
| `tests/ui/*.mobile.spec.ts` | 學生端畫面測試（兩個手機環境各跑一次） |
| `tests/ui/*.desk.spec.ts` | 商家與管理端畫面測試 |
| `lib/cases.ts` | 黑箱無法驗證的條件（56 個案例的清單在 `../shared/sts-cases.ts`，與白箱共用） |
| `lib/sys.ts`、`lib/orders.ts` | 登入、準備商家與商品、送單、推進訂單狀態 |
| `lib/coverage.ts` | 量測覆蓋率時收集瀏覽器的覆蓋率（只有設定 `BLACKBOX_JS_COVERAGE` 時啟用） |
| `reporter.ts` | 依案例彙整結果，產生 `report.md` 與 `results.json` |

## 新增測試

測試用標籤對應案例，一個測試可以對應多個案例：

```ts
test('重複取消只加回一次', tc('TC-018-02'), async ({ sys }) => { … })
```

- 每個測試自己建立帳號、商家與商品（信箱與名稱帶亂數），不依賴其他測試或資料庫的初始狀態，所以可以並行。
- 測試中發現某個條件這次無法驗證時，呼叫 `sys.limit('TC-xxx-yy', '原因')`，報告會列出。
- STS 新增或刪除案例時，同步修改 `../shared/sts-cases.ts`。
