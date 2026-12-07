Claude Code（Claude Opus 5.5）
38e573c

Important 0 則、Nit 1 則、Pre-existing 0 則

待審範圍：`git diff feat/mvp-identity-login-rules...feat/mvp-menu`（PR #20）。依據：SDS 3.2 菜單元件、需求 5.2。

沒有 Important。`StockReservation` 先以 `FOR SHARE` 鎖商家、再依編號 `FOR UPDATE` 鎖商品；檢查順序為 `PRODUCT_UNAVAILABLE` → `PRICE_CHANGED`（逐筆原始明細比對）→ `INSUFFICIENT_STOCK`（合併數量），全部通過才依合併數量扣減；`releaseForOrder` 依合併數量、編號排序加回，下架商品也加回。都和 SDS 3.2.2 一致。商家端點的商家編號都取自 `MerchantActor`，更新商品同時比對 `id` 與 `merchant_id`。

## Nit

**P1｜Nit｜`server/src/menu/menu.module.ts:25`**

- 問題：`MenuModule` 匯出 `MerchantRepository`、`ProductRepository`。Orders 匯入 `MenuModule` 後就能注入這兩個 repository，直接讀寫 `products`。目前 Orders 沒有使用（已搜尋 `server/src`），但邊界沒有擋住。
- 依據：DD-1「Menu 只提供 Orders 兩個方法……Orders 也不讀寫 `products` 表」。
- 建議：`exports` 只留 `MENU_FOR_ORDERS`。

## 驗證表對應（SDS 3.2.6）

| 列 | 測試 |
| --- | --- |
| FR-002 商家資料歸屬 | `menu.http.test.ts`「FR-002 歸屬」四個案例 |
| FR-004 | 建立後讀回、空白與 31 字、新商家不接單 |
| FR-005 | `stock-reservation.test.ts` 兩個方向的鎖競爭，以 `pg_stat_activity` 確認等待。反向案例在 `reserveForOrder` 層驗證「被拒、庫存不變」；SDS 寫的「該筆得到 409、訂單數不變」要到 #21 才有 Orders，#21 只有一般的 `MERCHANT_NOT_ACCEPTING` HTTP 測試，沒有在鎖競爭下檢查 HTTP 409 與訂單數。機制已有測試，風險低 |
| FR-007 | 單價 0／-1／10000／1.5、下架不在菜單、`PRODUCT_UNAVAILABLE` |
| FR-009 | `mergeLines` 單元測試、10 筆搶 1 份、(A,B)／(B,A) 不死結、其他商品不變、10000／9999 |
| FR-013 | 預期單價 50／60 整單 `PRICE_CHANGED`、兩筆皆 60 成功、名稱變更 |

## 其他檢查項目

- 權限：`/admin/merchants` 為管理員；`/merchant/*` 為商家；`/merchants` 不需登入，只回傳上架商品。`:id` 非正整數一律 404。
- 錯誤處理：業務拒絕以回傳值表示，資料庫錯誤照常拋出，符合 3.2.3。
