工具與模型：Antigravity（Gemini 4 Neon）
審查時的 commit：7983805e101315be2ec0c33d84901af82da3dfbf（分支 `docs/mvp-baseline`，PR #14）

# MVP SDS v1.1 第三輪一致性審查

依 [審查方法](../../審查.md)「一致性審查」三項準則，對照 [mvp/需求.md](../../需求.md) 檢查 [mvp/SDS.md](../../SDS.md) 與內嵌的 6 張 Mermaid 圖。需求 §2「不做」項目均未引入；其餘查出 **3 則**會影響實作或驗收的一致性問題。

## C1：FR-013 商品改名或改價後，HTTP 錯誤回應未定義 `details`，且前端缺少「顯示最新資料、確認後更新購物車再送」流程與驗證

- **位置**：`mvp/SDS.md` 3.2.2（`reserveForOrder` 步驟 4）、3.3.2（前端恢復送單最後一點）、3.3.3（`POST /orders` 錯誤欄）、3.3.6（無 FR-013 前端驗證，僅 3.2.6 驗伺服器）。
- **依據**：`mvp/需求.md` FR-013（§5.3）：「送單時，如果商品名稱或單價和學生看到的不同，就不成立訂單，並回傳最新資料，學生確認後再送出。」驗收：「商品改價後用舊價格送單被拒，畫面顯示新價格；學生確認後可以送出」。
- **問題**：
  1. 3.2.2 規定 `reserveForOrder` 遇價格或名稱變動時回傳 `PRICE_CHANGED` 並附上最新名稱與商品單價（`ReserveRejected.products`），但 3.3.3 `POST /orders` 的錯誤欄只列出 `409 PRICE_CHANGED`，未定義 2.2 錯誤格式中的 `details` 應回傳哪些欄位（同欄的 `PRODUCT_UNAVAILABLE`、`INSUFFICIENT_STOCK` 也未定義 `details` 結構），前後端契約不明確。
  2. 3.3.2「前端恢復送單」對首次收到 409 只規定「清除識別、保留購物車供修正，再送時產生新識別」，沒有規定畫面顯示最新商品名稱與商品單價，也沒有規定學生確認後要改寫 localStorage 購物車中該商品各筆餐點明細的 `expectedName` 與 `expectedUnitPrice`。若照文實作，購物車內各筆明細仍保有舊的預期值，學生確認後再次送出仍會持續得到 `409 PRICE_CHANGED`，必須刪除重加才能送單，無法通過 FR-013 驗收。3.3.6 亦未涵蓋此前端驗證。
- **建議**：
  - 在 3.3.3 `POST /orders` 錯誤欄補齊 `PRICE_CHANGED` 的 `details` 格式（例如 `[{ productId, name, unitPrice }]`，並一併明定 `INSUFFICIENT_STOCK` 與 `PRODUCT_UNAVAILABLE` 的 `details`）。
  - 在 3.3.2「前端恢復送單」補充：收到 `PRICE_CHANGED` 時顯示最新名稱與商品單價，學生確認後以最新值更新購物車內該商品各筆餐點明細的 `expectedName`、`expectedUnitPrice`，再以新送單識別送出。
  - 在 3.3.6 補上 FR-013 前端元件測試：商品改價後以舊價送出得 409、畫面顯示新價格，學生確認後重送攜帶新價格並成功成立訂單。

## C2：FR-016 狀態衝突回應未規定 `message` 須為「訂單狀態已改變」，且驗證未檢核訊息文字

- **位置**：`mvp/SDS.md` 2.2（錯誤格式）、3.3.2（狀態操作步驟 2）、3.3.3（`POST /orders/:id/cancel`、`POST /merchant/orders/:id/:action` 錯誤欄）、3.3.6（FR-016）。
- **依據**：`mvp/需求.md` FR-016（§5.4）：「兩個操作同時發生時，只有先成功的一方生效，另一方收到『訂單狀態已改變』。」
- **問題**：2.2 規定錯誤回應格式為 `{ code, message, details? }` 且「前端直接顯示 `message`」。3.3.3 對同樣有指定文字的 FR-005 已標明 `409 MERCHANT_NOT_ACCEPTING（message 為「商家目前不接單」）`，但對 `409 ORDER_STATE_CHANGED` 未規定 `message` 必為「訂單狀態已改變」，也未於 3.3.3 說明 3.3.2 步驟 2 提到的「與目前狀態」如何放在 `details` 中；3.3.6 FR-016 的驗證也只檢查「另一方收到 409」，實作者若自訂其他提示文字不會被攔下，可能違反 FR-016。
- **建議**：在 3.3.3 兩個端點的錯誤欄寫明 `409 ORDER_STATE_CHANGED（message 為「訂單狀態已改變」，details 含目前狀態）`，並在 3.3.6 FR-016 加上驗證失敗一方收到的 `message` 為「訂單狀態已改變」。

## C3：圖 3.1-A 中 `AuthController.login` 回傳型別標為 `LoginResult`，與 3.1.1、3.1.3、3.1.5 規格衝突

- **位置**：`mvp/SDS.md` 3.1.1（`LoginService` 職責與圖 3.1-A `AuthController.login`）、3.1.3（`POST /auth/login` 輸出欄）、3.1.5（竊取 Session 防護）。
- **依據**：一致性審查準則 3（圖與本文的類別、方法一致）與 `mvp/需求.md` NFR-001。
- **問題**：3.1.1 定義 `LoginResult` 包含「Session 與角色」（由 `LoginService.login` 回傳），而 3.1.3 規定 `POST /auth/login` 的 HTTP 輸出僅為 `200 { role }` 並設定 `HttpOnly`、`Secure`、`SameSite=Lax` cookie（3.1.5）。但圖 3.1-A 將 `AuthController.login(body)` 的回傳型別直接標為 `LoginResult`（對照同圖 `requestCode(body) HttpResponse` 與圖 3.3-A `submit`／`getBySubmission` 回傳 `HttpResponse`）。在 NestJS 中若依圖讓 Controller 直接回傳 `LoginResult`，框架會將其中的 `Session`（含 session id）直接序列化進 JSON 回應主體，違反 3.1.3 介面契約並破壞 3.1.5 以 `HttpOnly` cookie 保護 Session 的設計。
- **建議**：將圖 3.1-A 的 `AuthController.login(body)` 回傳型別改為 `HttpResponse`（或不含 Session 的公開檢視型別並由回應物件設定 cookie），與 `requestCode` 一致。
