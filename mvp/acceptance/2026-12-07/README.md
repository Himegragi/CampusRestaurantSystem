# MVP 驗收展示結果（2026-12-07）

依[需求 §7](../../需求.md#7-驗收展示)的五個展示情境，以 Playwright 在真實瀏覽器操作完整系統（`docker compose up`：Caddy、NestJS、PostgreSQL 17、Mailpit），**9 次執行全部通過**。逐筆紀錄見 [results.json](./results.json)，截圖在 [screenshots/](./screenshots/)。重跑方式見 [e2e/README.md](../../../e2e/README.md)（`e2e/run.ps1` 會從空資料庫重新啟動系統）。

## 測試環境（NFR-004）

| 角色 | 環境 | 寬度 |
| --- | --- | --- |
| 學生 | 手機版 Chromium（Pixel 5 設定檔）、手機版 WebKit（iPhone 12 設定檔，Safari 引擎） | 360 px |
| 商家、管理員 | 桌面版 Chromium（Chrome 與 Edge 同引擎） | 1280 px |

情境 2～5 的學生端在兩種手機引擎各跑一次，商家端在同一個測試中以桌面 Chromium 操作。

## 結果

| 情境 | 手機 Chromium | 手機 WebKit | 代表截圖 |
| --- | --- | --- | --- |
| 1 管理員建立商家與商家帳號；商家新增商品、設定可用量、開啟接單（桌面） | 通過 | — | [商品頁](./screenshots/s1-admin-merchant-desktop-chromium-03-merchant-products.png)、[開啟接單](./screenshots/s1-admin-merchant-desktop-chromium-04-merchant-accepting-on.png) |
| 2 學生送單；商家 10 秒內看到新訂單，接單、備妥；學生看到可取餐；商家輸入取餐碼完成 | 通過 | 通過 | [商家看到新訂單](./screenshots/s2-order-flow-mobile-chromium-04-merchant-new-order.png)、[學生可取餐](./screenshots/s2-order-flow-mobile-webkit-06-student-order-ready.png) |
| 3 兩位學生同時搶最後 1 份，只有一位成功 | 通過 | 通過 | [落敗者看到可用量不足](./screenshots/s3-race-mobile-webkit-05-student-loser-insufficient.png) |
| 4 同一次送單連點兩下，只成立一張訂單 | 通過 | 通過 | [回應遺失後結果待確認](./screenshots/s4-double-submit-mobile-webkit-04-c-response-dropped.png)、[重新整理後找到原單](./screenshots/s4-double-submit-mobile-webkit-05-c-reload-finds-order.png) |
| 5 學生取消待商家確認的訂單，可用量加回 | 通過 | 通過 | [可用量加回](./screenshots/s5-cancel-mobile-chromium-05-merchant-available-restored.png) |

**FR-023 自動更新**（頁面不重新整理，只靠每 5 秒輪詢；上限 10 秒）：

| 方向 | 手機 Chromium | 手機 WebKit |
| --- | --- | --- |
| 學生送單（201）→ 商家看板出現新訂單 | 2,660 ms | 1,222 ms |
| 商家接單（200）→ 學生訂單頁顯示製作中 | 1,873 ms | 3,425 ms |

## 各情境另外確認的事項

- **情境 2**：先輸入錯誤的取餐碼，畫面顯示伺服器訊息、狀態維持可取餐；正確取餐碼由學生畫面讀出後輸入才完成（FR-019）。商家看板三個階段的文字與 API 回應都不含取餐碼。
- **情境 3**：兩個 `POST /orders` 一個 201、一個 409 `INSUFFICIENT_STOCK`；伺服器只有 1 張訂單，可用量為 0（NFR-002）。
- **情境 4**：連點（`dblclick`）與連按兩次都只送出 1 個 POST（送出期間按鈕停用）。伺服器端的去重另以同一 `Idempotency-Key` 並行送兩次驗證，得到 201 與 200、同一張訂單。POST 已到伺服器但回應被中斷時，畫面顯示「連線中斷，結果未確認」並鎖定購物車；重新整理後只發 `GET /orders/by-submission/:key`、沒有 POST，並找到原單（FR-015）。
- **情境 5**：可用量 5 → 送單 2 份後 3 → 學生取消後 5（FR-018）。
- **NFR-001**：備註 `<script>alert(1)</script>` 在學生與商家畫面都照原字顯示，沒有觸發任何對話框。
- **NFR-006**：送單、接單、備妥、取消、建立商家、建立帳號、切換接單開關都先顯示「處理中…」，伺服器回應後才顯示成功（測試刻意把請求延遲 0.7 秒，讓中間狀態看得到）。
- **NFR-004**：學生端 360 px 寬時購物車與訂單頁沒有橫向捲動。

## 驗收時發現並已修正

- **畫面用語與 [CONTEXT.md](../../../CONTEXT.md) 不符**：「店家」改為「商家」、「可供應量」改為「可用量」、「總額」改為「合計」、「品項」改為「餐點明細」、「無庫存」改為「可用量 0」；學生導覽列的「待確認」改為「結果待確認」。
- **360 px 寬時導覽列擠壓**：改為「結果待確認」後標記較長，把「購物車」擠成直排；改成標記換到下一行，文字不拆字。
- **`e2e/run.ps1`**：Windows PowerShell 5.1 在輸出被重新導向時會中止，且產生的 `.env` 中文註解變成亂碼；已改為逐一檢查結束碼並以 UTF-8 讀檔。

## 限制

- 沒有在實體 iPhone 與 Edge 上操作；Safari 以 WebKit 引擎模擬，Edge 與 Chrome 同為 Chromium。
- 情境 3 每種引擎只搶一次；更大量的並行由後端整合測試涵蓋（10 筆搶 1 份、20 對反向鎖序）。
- 情境 2～5 的商家與商品以 API 建立；以畫面建立的流程由情境 1 驗證。
