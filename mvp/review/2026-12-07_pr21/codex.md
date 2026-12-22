Codex（GPT-6）
7cd38d9

Important 0 則、Nit 2 則、Pre-existing 0 則

PR #21「訂單交易與取餐」。以 WSL `gh` 核對 GitHub 基準及最新提交，待審範圍為 `git diff 38e573c...7cd38d9`，共 18 個變更檔案。

## 規範

### P1 [Nit] Orders 模組匯出內部 Repository

SDS §2.1、DD-1 規定其他元件透過公開介面互動。`OrdersModule` 匯出的 `OrderRepository` 沒有正式模組使用。建議由 Orders 內部保留資料存取。 [OrdersModule](https://github.com/Himegragi/CampusRestaurantSystem/blob/7cd38d9/server/src/orders/orders.module.ts#L16)

## 需求

### P2 [Nit] 暫停接單的並行驗收拆在不同測試

SDS §3.2.6 的 FR-005 要在暫停更新尚未提交時送單，驗證等待至提交後回 409、訂單數和可用量均不變。#20 的 Menu 測試涵蓋等待及可用量，#21 的 HTTP 測試涵蓋已暫停後送單。建議在 #21 加一個 HTTP 整合案例，合併驗證四項條件。 [Menu 並行測試](https://github.com/Himegragi/CampusRestaurantSystem/blob/38e573c/server/test/stock-reservation.test.ts#L141-L157)、[Orders HTTP 測試](https://github.com/Himegragi/CampusRestaurantSystem/blob/7cd38d9/server/test/orders.http.test.ts#L131-L138)

SDS §3.3.6 的訂單快照、同識別並行、交易未提交時的結果查證、狀態轉換競爭、可用量只加回一次、訂單歸屬與商家回應欄位都有對應後端案例。前端驗證在 #22、#23。
