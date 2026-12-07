Claude Code（Claude Opus 5.5）
7cd38d9

Important 0 則、Nit 2 則、Pre-existing 0 則

待審範圍：`git diff feat/mvp-menu...feat/mvp-orders`（PR #21）。依據：SDS 3.3 訂單元件、需求 5.3、5.4。

沒有 Important。`submitOrder` 依 3.3.2 步驟 1～5 實作：先查識別；檢查失敗或違反 `orders_student_submission_key` 時回滾，再用原識別查詢，查到回 `EXISTING`。並行測試用閘門讓兩個請求都先通過第一次查詢，真的測到了剩 1 份與剩 2 份兩條路徑。`applyCommand` 先鎖訂單列，再依狀態機判斷，`complete` 的取餐碼比對排在狀態判斷之後，只有待商家確認改成已取消時才加回。鎖的順序（送單：商家 → 商品 → 新訂單列；狀態操作：訂單 → 商品）不會形成循環。商家回應以白名單組成，不含 `pickupCode`、`studentId`、`cancelledBy`。

## Nit

**P1｜Nit｜`server/src/orders/orders.module.ts:16`**

- 問題：匯出 `OrderService`、`OrderRepository`，但沒有其他模組使用。與 #20 P1 相同，匯出 repository 會讓之後的元件可以直接讀寫 `orders`。
- 建議：拿掉 `exports`。

**P2｜Nit｜`server/src/orders/order.repository.ts:87-93`**

- 問題：`listForMerchant` 沒有筆數上限。商家勾選「已完成」「已取消」「未取」時，每 5 秒輪詢都會回傳該商家全部歷史訂單與明細，資料越多越慢。
- 依據：SDS 3.3.2 只為學生列表規定每頁 20 筆，商家列表沒有規定。MVP 不做負載驗收，所以列為 Nit。
- 建議：終止狀態只回傳最近 N 筆（例如 100 筆），或比照學生列表分頁。

## 驗證表對應（SDS 3.3.6）

| 列 | 測試 |
| --- | --- |
| FR-010、FR-012 | `orders.http.test.ts`「FR-010 快照」「FR-012 金額」 |
| FR-014 | 四種失敗原因各一個，確認可用量不變、日誌一行；資料庫錯誤記 `INTERNAL_ERROR` 與原識別 |
| FR-015 同時送單、已成立的送單 | 剩 1 份／剩 2 份兩個並行案例；重送 200、主體相同、只扣一次 |
| FR-015 結果查證（伺服器部分） | 交易未提交 404、提交後 200；`no-store` 含 401／403／400／404 |
| FR-016～021 | `order-commands.http.test.ts` 與 `order-state-machine.test.ts`，並行案例以 `pg_stat_activity` 確認等鎖 |
| NFR-002、NFR-007 | 同 FR-009／FR-015 並行測試；遞迴檢查商家回應欄位 |

FR-011、FR-013、FR-015 的前端列與 FR-023 屬於 #22、#23。本 PR 範圍內沒有缺少測試的列。

## 其他檢查項目

- 權限：學生端點 `@Roles('STUDENT')`，商家端點 `@Roles('MERCHANT')`；他人的訂單一律 404；查證端點同時比對 `student_id` 與 `submission_key`。
- 洩漏：送單日誌只有時間、`studentId`、`merchantId`、`submissionKey`、狀態碼、訂單編號或錯誤碼；取餐碼錯誤的訊息不含取餐碼。
- 錯誤處理：守衛的 401／403 與 JSON 解析錯誤發生在 controller 之前，不會寫送單日誌。SDS 要求日誌「由 `StudentOrderController` 在回應前寫入」，這兩種情況沒有學生身分或沒進到 controller，可以接受。
