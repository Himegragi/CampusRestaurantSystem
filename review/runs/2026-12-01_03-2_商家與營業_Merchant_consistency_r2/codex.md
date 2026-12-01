<!-- 工具：Codex（模型未記錄）｜第 2 輪一致性審查｜prompt 為本資料夾的 prompt.md（commit abd0214）｜本檔為使用者在對話中貼上的完整輸出 -->

Important 8 則、Nit 2 則、Pre-existing 1 則

以目前工作區的 3.2 正文為準，逐節核對 SRS、決議紀錄、`CONTEXT.md` 與圖 3.2-A～D。未修改檔案。

### C1 [Important] §3.2.2、§3.2.6 帳號在停用途中才建立，可能留下啟用中的帳號

停用先用 `lockMerchantAccount` 判斷帳號是否存在，再鎖商家。若前一步回 `false`，而另一筆交易在這段空檔建立帳號，停用流程仍會略過帳號連動。FR-004 要求有帳號時兩者狀態一致，R-09 則允許商家暫時沒有帳號。建議明定建立帳號與停用／恢復如何排序及重驗，再測兩種提交順序。[SDS 流程 3](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:177) · [SRS FR-004](D:/Projects/CampusRestaurantSystem/docs/SRS.md:267) · [決議 R-09](D:/Projects/CampusRestaurantSystem/docs/SRS_決議紀錄.md:39)

### C2 [Important] §3.2.1、§3.2.2、§3.2.3 回應遺失後，操作紀錄無法辨識「該次」停用

正文指示到 `GET /admin/audit-events` 查結果。共用契約只能依操作者、對象、動作與日期篩選。若同一管理員短時間內對同一商家停用、恢復、再停用，畫面沒有欄位能將遺失的請求和某筆紀錄配對。其他寫入只要求重讀，也有同樣問題。建議補上可對應原操作的查詢契約，並測試期間已有後續異動的情境。[SDS 回應遺失分支](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:196) · [SAD 09 查詢契約](D:/Projects/CampusRestaurantSystem/docs/SAD/09_操作紀錄_Audit.md:11) · [SRS EI-002](D:/Projects/CampusRestaurantSystem/docs/SRS.md:175)

### C3 [Important] §3.2.2、§3.2.4、§3.2.5 營業設定寫入只重驗商家版本，未交代如何重驗帳號

流程 1 先驗角色及歸屬，進交易後只寫鎖商家、重驗 `expectedVersion`。如果請求先通過授權，等待期間商家與帳號被停用，設計沒有指定交易內要從哪裡重驗帳號。SAD 01 明定停用與寫入須依帳號列鎖排序。建議明列 `updateBusinessSchedule` 的授權鎖及重驗點，驗證停用方先提交時，設定更新被拒且沒有異動。[SDS 流程 1](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:126) · [SAD 01 停用與寫入競爭](D:/Projects/CampusRestaurantSystem/docs/SAD/01_身分與帳號_Identity.md:90)

### C4 [Important] §3.2.2、§3.2.3 停用交易還缺少跨元件呼叫所需的資料

圖 3.2-D 傳入 `setMerchantStatusInTransaction` 的 `expectedVersion` 沒有來源說明，停用的 HTTP 格式也明定不接受這個欄位。逐筆 `applyOrderCommand` 只畫出系統取消與原因，批次介面則要在取消前先鎖狀態操作結果。建議補上商家版本從哪裡傳入、Orders 如何以同一組穩定的狀態操作識別預鎖與執行，以及何種 `OrderResult` 會觸發整筆回滾。才能寫出重試和部分失敗的介面測試。[SDS PATCH 契約](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:232) · [圖 3.2-D 寫入流程](D:/Projects/CampusRestaurantSystem/docs/diagrams/merchant-disable.mmd:71) · [SAD 06 系統取消](D:/Projects/CampusRestaurantSystem/docs/SAD/06_訂單與交易_Orders.md:336)

### C5 [Important] §3.2.2、§3.2.4、§3.2.6 停用確認的檢查清單少了商家 ID

簽發步驟與圖 3.2-B 的 `verify` 都包含 `merchantId`，正文的確認步驟卻只列簽章、期限、管理員、商家版本與訂單集合。建議明寫確認時會比對請求路徑中的商家 ID，並測試兩個同版本、都無進行中訂單的商家，確保預覽只能用於原商家。[SDS 流程 3 確認步驟](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:173) · [圖 3.2-B `verify`](D:/Projects/CampusRestaurantSystem/docs/diagrams/sds-3-2-merchantlifecycle-class.mmd:44)

### C6 [Important] §3.2.6 `13:59:59` 成功的案例無法直接寫成整單測試

只有 `11:00–14:00` 一個營業區段時，任何合法取餐時段都必須在 `14:00` 前結束或於 `14:00` 結束。到了 `13:59:59`，這些時段均已超過預訂截止時間。建議把該案例明定為 `canAcceptOrders` 的測試，預期「商家可接單」。另為整單測試配置尚未截止的時段，並驗證真正的拒絕原因。[SDS §3.2.6 FR-005](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:355) · [SRS FR-006](D:/Projects/CampusRestaurantSystem/docs/SRS.md:292) · [CONTEXT.md 預訂截止時間](D:/Projects/CampusRestaurantSystem/CONTEXT.md:47)

### C7 [Important] §3.2.3、§3.2.6 PATCH 的「必填」還有兩種讀法

編輯格式要求送 `expectedVersion` 與「要修改的商家欄位」，下方欄位規則又寫 `name`、`location`、`contact` 必填。只改聯絡方式時，能否省略名稱與位置，正文沒有定義。也沒說如何清空選填的 `pickupInstructions`。建議分別寫清 POST 與 PATCH 的缺欄位語意，並讓「缺必要欄位」的測試指出是哪一種請求。[SDS 欄位與 PATCH 格式](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:232) · [SRS FR-004](D:/Projects/CampusRestaurantSystem/docs/SRS.md:267)

### C8 [Important] §3.2.2、§3.2.4、§3.2.6 連動帳號紀錄的操作者沒有傳遞契約

正文已指定 Identity 寫帳號紀錄，但圖 3.2-B 的 `setMerchantAccountStatusInTransaction` 只收交易、商家 ID、狀態。讀者不知道 Identity 從哪裡取得可信的操作者，也無法斷言商家異動、連動帳號異動和系統取消各應記誰。建議明定每筆紀錄的操作者及來源，讓測試除了筆數也能驗證歸屬。[圖 3.2-B `AccountStatusPort`](D:/Projects/CampusRestaurantSystem/docs/diagrams/sds-3-2-merchantlifecycle-class.mmd:60) · [SRS FR-026](D:/Projects/CampusRestaurantSystem/docs/SRS.md:591) · [CONTEXT.md 商家帳號與商家人員](D:/Projects/CampusRestaurantSystem/CONTEXT.md:63)

### C9 [Nit] §3.2.2 圖 3.2-C 的適用範圍容易讀錯

圖從提交 `expectedVersion` 開始，正文的新增商家分支沒有這個參數。建議在引用圖時標明它描述有既有版本的修改流程。[圖 3.2-C](D:/Projects/CampusRestaurantSystem/docs/diagrams/merchant-settings-update.mmd:9)

### C10 [Nit] §3.2.1 Resources 的待同步說明已過時

正文和圖 3.2-A 註解仍說 Resources 的 `getBusinessSections` 待補 `tx`，目前 Resources 類別圖已有三個參數。[SDS 待同步](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:101) · [Resources 類別圖](D:/Projects/CampusRestaurantSystem/docs/diagrams/sds-3-5-resources-class.mmd:142)

### C11 [Pre-existing] §3.2.3 SAD 11 的共用介面尚未同步

3.2 已定義三個管理讀取端點、`error.details` 與 `INVALID_MERCHANT_TRANSITION`，SAD 11 仍保留舊端點表和錯誤格式。正文已標明待同步，依共用契約實作的組員仍會看到兩份不同的介面定義。[SDS 對外介面](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:215) · [SAD 11 共用契約](D:/Projects/CampusRestaurantSystem/docs/SAD/11_共用API與錯誤契約.md:53)
