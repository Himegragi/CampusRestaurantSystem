工具與模型：Codex（GPT-6）
審查時的 commit：f5c835900fa7a0abd22043a0d197fdc475ade341

# 一致性審查

審查日期：2026-12-03。依 [一致性審查 prompt](../../審查.md#一致性審查修改-sds-後可選)，對照 [MVP 需求](../../需求.md) 與 [SDS](../../SDS.md) 全文及六張 Mermaid 圖。審查開始時工作目錄乾淨；本次只新增完整輸出，未修改需求、SDS 或審查決定。

## 1. 商家資料的歸屬條件引用不存在的欄位

- **位置**：SDS §3.2.1 的 `merchants` 欄位（第 353 行）、§3.2.2「商家與商品維護」（第 462 行）、§3.2.4 第一點（第 486 行）；受影響介面為 §3.2.3 的 `GET /merchant/me` 與 `PATCH /merchant/accepting`。
- **依據**：FR-002 要求依資料歸屬授權；FR-005 要求商家能切換接單開關；需求 §7 第 1 項須展示商家開啟接單。
- **問題與影響**：§3.2.2、§3.2.4 要求所有 `/merchant/*` 查詢都加上 `merchant_id = actor.merchantId`，但 `merchants` 表只有 `id`，沒有 `merchant_id`。此條件可用於 `products`，不能直接用於商家本身的資料。若依本文對 `merchants` 套用該 SQL 條件，讀取自身資料與切換接單開關都會因欄位不存在而失敗，無法完成 FR-005 與展示流程。
- **修正方向**：明定查詢或更新 `merchants` 時使用 `id = actor.merchantId`；查詢或更新 `products` 時才使用 `merchant_id = actor.merchantId`。兩者的商家編號都取自可信任的 `MerchantActor`。驗證商家能讀取自身資料、切換自身接單開關，且不能藉請求參數操作其他商家。
