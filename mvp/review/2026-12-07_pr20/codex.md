Codex（GPT-6）
38e573c

Important 0 則、Nit 1 則、Pre-existing 0 則

PR #20「商家與菜單」。以 WSL `gh` 核對 GitHub 基準及最新提交，待審範圍為 `git diff b0955f4...38e573c`，共 14 個變更檔案。

## 規範

### P1 [Nit] Menu 模組匯出兩個內部 Repository

`MenuModule` 將 `MerchantRepository` 與 `ProductRepository` 和 `MENU_FOR_ORDERS` 一起匯出。SDS §2.1、DD-1 規定 Orders 經 `MenuForOrders` 查核和處理可用量。後續 Orders 也只使用該介面。建議把兩個 Repository 留在 Menu 模組內。 [MenuModule](https://github.com/Himegragi/CampusRestaurantSystem/blob/38e573c/server/src/menu/menu.module.ts#L25)

## 需求

SDS §3.2.6 的商家歸屬、欄位界線、上下架、加回超過 9,999、並行扣量及鎖順序都有對應測試。暫停接單與送單並行已在 Menu 層驗證等待和拒絕，HTTP 回應及訂單數的同場檢查見 #21 P2。 [Menu 測試](https://github.com/Himegragi/CampusRestaurantSystem/blob/38e573c/server/test/menu.http.test.ts)、[可用量測試](https://github.com/Himegragi/CampusRestaurantSystem/blob/38e573c/server/test/stock-reservation.test.ts)
