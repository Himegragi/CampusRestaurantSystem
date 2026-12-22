# 白箱測試（whitebox）

依 [STS](../../mvp/STS.md) §2 的 56 個測試案例，直接呼叫後端與前端程式、連測試用的 PostgreSQL，逐一判定每個案例並產生報告。和 [黑箱測試](../blackbox/README.md) 互補：黑箱只看執行中系統的對外行為，白箱看程式與資料庫內部。

本套件不修改 `server/`、`web/` 的任何檔案：以相對路徑引用 `server/src`、`web/src`，套件裝在本資料夾，不需要先在 `server/`、`web/` 執行 `npm ci`。`server/test`、`web/src/**/*.test.*` 是開發時寫的測試（STS 列的自動化測試），本套件是另外重寫的一套，彼此不共用程式。

## 白箱的範圍

| 層級 | 測試檔 | 怎麼測 |
| --- | --- | --- |
| U 單元 | `tests/server/unit/` | 直接呼叫純函式：驗證碼檢查、狀態機（108 種組合逐格比對）、取餐碼產生器（mock 亂數）、cookie、白名單 View；另檢查部署與樣式設定檔 |
| I 整合 | `tests/server/integration/` | 完整的 `AppModule` + 真實 PostgreSQL（每個測試檔一個資料庫，由伺服器自己的 migration 建立），經 HTTP 呼叫，再直接查資料表核對寫入結果 |
| C 元件 | `tests/web/` | jsdom 掛載整個前端 `App`，以假的 `fetch` 回應 API，用 fake timers 控制輪詢、倒數與逾時 |

整合測試只替換三樣東西：時鐘（`TestClock`，可凍結、快轉）、寄信（`RecordingEmailSender`）、日誌（`LogCapture`，收集後檢查有沒有洩漏）。其餘都是正式程式。

黑箱做不到、白箱補上的部分：

- **時間**：Session 恰好 24 小時到期、驗證碼恰好 10 分鐘逾期、第 59.5 秒重寄，都用凍結的伺服器時鐘精準測到。
- **並行的先後順序**：用一條測試連線先持有列鎖，讓請求依指定順序排隊，或用 `vi.spyOn` 讓送單交易停在中間。送單與暫停的兩種先後、同一送單識別的兩條路徑（檢查失敗、違反唯一限制）、接單與取消誰先到，都能確定地走到。
- **資料庫內部**：CHECK 限制、`cancelled_by`、輸錯次數、各時間欄位只寫一次、連線時區、加鎖的 SQL 順序。
- **例外**：注入資料庫錯誤，確認 500 不洩漏內部訊息、扣減一起回滾。
- **原始碼**：前端不使用 `dangerouslySetInnerHTML` 等把資料當 HTML 插入的寫法。

白箱無法驗證、由黑箱補上的條件寫在 [support/cases.ts](support/cases.ts)：TC-015-04、TC-023-02、TC-N01-04、TC-N04-01 這 4 個案例需要執行中的系統與真實瀏覽器，報告會標為「通過（部分條件未驗證）」並列出原因。

## 執行

需要 Node.js 24 以上，不需要 Docker。PostgreSQL 17 由 `embedded-postgres` 套件自動啟動，測試結束後關閉並刪除。

```powershell
cd testing/whitebox
npm ci                              # 第一次（含約 100 MB 的 PostgreSQL 執行檔）
npm test                            # 全部，約 30 秒
npm run test:server                 # 只跑後端（U、I）
npm run test:web                    # 只跑前端（C）
npx vitest run -t "TC-016-03"       # 只跑某個案例
npm run typecheck                   # 型別檢查（含受測的 server/src、web/src）
```

| 環境變數 | 用途 |
| --- | --- |
| `WHITEBOX_DATABASE_URL` | 改用現有的 PostgreSQL（需要能 `CREATE DATABASE` 的帳號，例如 `postgres://postgres:pw@127.0.0.1:5432/postgres`）；不設時自動啟動內嵌的 PostgreSQL |

Windows 上專案路徑含非 ASCII 字元時，PostgreSQL 的 `initdb` 會失敗，測試會自動把執行檔複製到 `%TEMP%\campus-whitebox-pg` 再啟動。

## 結果

每次執行寫在 `results/<時間>_<commit>/`，不覆蓋舊結果：

- `report.md`：整體結果、56 個案例的結果與各層級的測試數、失敗原因、未驗證的條件、每個測試的耗時。
- `results.json`：同樣的內容，含受測 commit、`server/`、`web/` 等是否有未提交的修改。

| 結果 | 意思 |
| --- | --- |
| 通過 | 所有對應測試都通過，沒有白箱無法驗證的條件 |
| 通過（部分條件未驗證） | 執行的測試都通過，但有白箱無法驗證的條件（由黑箱補上） |
| 失敗 | 至少一個對應測試失敗 |
| 未執行 | 這次沒有選到對應的測試（只跑部分測試時） |

只跑部分測試時，沒選到的案例會是「未執行」，整體結果不會是「通過」。

## 檔案

| 位置 | 內容 |
| --- | --- |
| `support/server/global-setup.ts` | 啟動 PostgreSQL，用伺服器的 migration 建立範本資料庫 |
| `support/server/harness.ts` | 每個測試檔的後端：新資料庫 + `AppModule` + 替換的時鐘、寄信、日誌；直接查詢、持有鎖、等待排隊的工具 |
| `support/server/seed.ts` | 準備商家、商品、帳號與 Session，送單、推進訂單狀態 |
| `support/web/fake-api.tsx` | 假的後端（取代 `fetch`）、掛載 `App`、推進 fake timers |
| `support/web/student.ts` | 學生端的購物車、待確認送單與訂單資料 |
| `support/cases.ts` | 白箱無法驗證的條件（案例清單在 `../shared/sts-cases.ts`） |
| `reporter.ts` | 依案例彙整結果，產生 `report.md` 與 `results.json` |

## 新增測試

測試名稱（含 `describe`）裡寫 TC 編號，報告就會把它算進該案例；一個測試可以寫多個編號：

```ts
describe('TC-018-02 重複或同時取消只加回一次', () => {
  it('兩個學生取消排在同一個鎖後：一個 200、一個 409，只加回一次', async () => { … })
})
```

- 每個測試自己建立帳號、商家與商品（名稱帶流水號），不依賴其他測試；每個測試檔有自己的資料庫，所以測試檔可以並行。
- 測試中發現某個條件這次無法驗證，或要記下量測值時，呼叫 `annotate('TC-xxx-yy 說明', 'limit')` 或 `'note'`，報告會列出。
- 受測程式的檔案搬移或改名時，修改測試裡的 `@server/...`、`@web/...` 路徑；STS 新增或刪除案例時，修改 `../shared/sts-cases.ts`。
