Codex（GPT-6.2 Sol）
f5c835900fa7a0abd22043a0d197fdc475ade341

# PR #13 一致性審查修訂追溯

以下為依 M-02 修訂的三項文件契約，組員的審查決定仍以審查紀錄為準。驗收案例已寫入 SDS，供後續實作驗證。

| 對應 | 修訂 | SDS |
| --- | --- | --- |
| P11、R3；[Sol 1](./gpt-6.2-sol.md)、[Astra 1](./gpt-6.2-astra.md)、[Gemini I2](./gemini-4-neon.md) | 同帳號各分頁共用一次送單的識別。重新整理與重新登入只查已提交的訂單，查到 404 時保留識別；未滿 10 分鐘可經確認重試，恰滿後只查詢。登出撤下舊帳號畫面，原帳號可接續查證。 | DD-3、DD-4、圖 3.3-A、§3.3.2～3.3.6 |
| P8、P20；[Sol 5](./gpt-6.2-sol.md)、[Astra 2](./gpt-6.2-astra.md)、[Gemini I1](./gemini-4-neon.md) | 以 `INVALID`、`MISMATCH`、`MATCH` 區分缺列或無效、有效但輸錯，以及成功，逐一指定寫入與交易結果。 | 圖 3.1-A、§3.1.2、§3.1.6 |
| P9、P10；[Astra 4](./gpt-6.2-astra.md)、[Gemini I4](./gemini-4-neon.md) | 寄碼取得鎖後以 `Clock` 判斷冷卻；429 與 503 回應前讀取最新已提交的 `sent_at` 並重新取時，前端依 `Retry-After` 倒數。 | 圖 3.1-A、§3.1.2～3.1.4、§3.1.6 |

## 複審後修訂

依 M-02 修訂 HEAD `f5c8359` 的工作樹 SDS（修改前 blob `7cab398298ccf512555eadbdd8e166a56545483b`）。以下為四項文件修訂的追溯。

| 複審意見 | 修訂 | SDS |
| --- | --- | --- |
| [Astra 兩版本問題 1](./recheck/gpt-6.2-astra.md) | 逐商品扣減及加回都加 `WHERE id = $id`。驗收確認同一商家及其他商家的商品維持原值。 | §3.2.2、§3.2.6、圖 3.3-C、§3.3.6 |
| [Astra 兩版本問題 2](./recheck/gpt-6.2-astra.md) | 商家自身資料依 `merchants.id`，商品列表與更新依 `products.merchant_id`，更新還需比對商品 `id`。新增的商家編號取自 `MerchantActor`，訂單依 `orders.merchant_id` 限定歸屬。 | §3.2.1～3.2.6、§3.3.2～3.3.6 |
| [Sol 工作樹問題 1](./recheck/gpt-6.2-sol.md)、[Gemini 訂單查證](./recheck/gemini-4-neon.md) | IndexedDB 只以目前購物車綁定的紀錄決定是否可送單。另購時在同一交易解除 K1 的綁定並建立新車。K1 保留供查詢，即使持續 404，K2 仍可送出；舊回應僅能處理舊紀錄。 | DD-3、DD-4、§3.3.2、§3.3.6 |
| [Gemini B-1](./recheck/gemini-4-neon.md) | `SubmitOrderResult` 區分新建、既有及拒絕；初查命中與回滾後重查命中均回 `EXISTING`。Controller 依結果回 201 或 200，回應主體均為 `OrderView`。 | 圖 3.3-A、圖 3.3-C、§3.3.1～3.3.3、§3.3.6 |

`python scripts/check_mvp.py`、`node --test mvp/orders/order-state-machine.test.ts`（3 項）及 `git diff --check` 均通過。以記憶體 SQLite 執行從 SDS 取出的兩條 `UPDATE`，目標商品可用量為 8 → 5 → 8，每句各更新一列，同一商家與其他商家未出現在訂單的商品維持原值。SDS 的 PostgreSQL、HTTP 與瀏覽器 IndexedDB 整合情境列為實作後驗收，現有單元測試涵蓋訂單狀態轉換。
