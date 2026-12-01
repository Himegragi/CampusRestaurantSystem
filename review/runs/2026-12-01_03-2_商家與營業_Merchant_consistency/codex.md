<!-- 工具：Codex（模型未記錄）｜第 1 輪一致性審查｜審查對象 commit 405d0e3｜prompt 未存檔，本檔為使用者在對話中貼上的完整輸出 -->

Important 10 則、Nit 1 則、Pre-existing 1 則

已逐節對照 SDS 3.2、SRS、決議紀錄、`CONTEXT.md` 與類別圖。未修改任何檔案。

### C1 [Important] §3.2.3 停用與恢復的 PATCH 規則互相矛盾

端點表要求停用送出 `status`、`confirmed`、`confirmationToken`，恢復送出 `status`、`expectedVersion`。表下卻說 `status` 和其他欄位一起送就拒絕。照字面實作，兩種合法請求都會失敗。建議把三種 PATCH 的完整路徑、必填欄位與禁止混送的欄位各自列出，並驗證合法請求能分派到正確方法。[SDS §3.2.3](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:209) · [SAD 11 端點索引](D:/Projects/CampusRestaurantSystem/docs/SAD/11_共用API與錯誤契約.md:53)

### C2 [Important] §3.2.2、§3.2.3、§3.2.5、§3.2.6 停用重送有兩種預期錯誤碼

停用成功後原封重送，流程 3 會先看到 `DISABLED`，回 `INVALID_MERCHANT_TRANSITION`。重複送出段落、介面安全段落及圖 3.2-B 註解則預期 `VERSION_CONFLICT`。§3.2.6 的「停用已停用的商家」也沒說使用哪一次的 token。建議確認版本與狀態的檢查優先序，分別寫出「成功後重送同一請求」與「對已停用商家重新發起停用」的預期結果。[SDS §3.2.2 流程 3](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:176) · [圖 3.2-B 決定註解](D:/Projects/CampusRestaurantSystem/docs/diagrams/sds-3-2-merchantlifecycle-class.mmd:19)

### C3 [Important] §3.2.1、§3.2.2、§3.2.6 批次取消缺少取鎖與重驗契約

流程 3 先讀取訂單版本並驗證 token，之後才逐筆呼叫 `applyOrderCommand` 取鎖。SAD 06 要求全域鎖順序，圖 3.2-B 註解則寫「取得全部鎖後再讀一次」。讀完集合到實際鎖住訂單之間若有另一筆狀態操作成功，正文沒交代哪一步一定會發現版本變化。逐筆取鎖也未說明如何避免第一張已鎖住時段，第二張才回頭鎖學生帳號。建議寫明整批鎖定與版本重驗的位置，再驗證多筆訂單的鎖順序、競爭失敗方與整筆回滾結果。[SDS §3.2.2 流程 3](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:176) · [圖 3.2-B 第 17、22 行](D:/Projects/CampusRestaurantSystem/docs/diagrams/sds-3-2-merchantlifecycle-class.mmd:17) · [SAD 06 共用鎖順序](D:/Projects/CampusRestaurantSystem/docs/SAD/06_訂單與交易_Orders.md:344)

### C4 [Important] §3.2.1、§3.2.2、§3.2.3 新建商家的資料和初始狀態不完整

流程 1 把 `createMerchant` 納入「鎖商家、重驗版本」，但新增時沒有既有資料列，介面也沒有 `expectedVersion`。圖 3.2-A 的 `Merchant` 實體只畫出狀態相關欄位，FR-004 所需的名稱、位置、聯絡方式與取餐說明沒有標示存放處。建議補上新增分支、欄位歸屬、初始狀態與版本，並說明 Identity 尚未建立對應商家帳號時，停用流程如何處理。[SDS §3.2.2 流程 1](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:126) · [圖 3.2-A `Merchant`](D:/Projects/CampusRestaurantSystem/docs/diagrams/sds-3-2-merchant-class.mmd:75) · [SRS FR-002、FR-004](D:/Projects/CampusRestaurantSystem/docs/SRS.md:267)

### C5 [Important] §3.2.1、§3.2.3、§3.2.6 缺少管理畫面的讀取契約

前端需要載入商家清單與目前營業設定、取得 `expectedVersion`，也要能在建立或編輯後讀回資料。§3.2.3 只列寫入、停用預覽，以及學生用的 `GET /merchants`。另外，營業設定畫面少列「資料為空」，管理員的商家管理畫面少列「網路中斷」，EI-002 要求各資料畫面分別呈現這些情境。建議補上讀取入口、回傳版本及畫面狀態，讓 AC-004 的讀回測試有可呼叫的介面。[SDS §3.2.1 GUI](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:90) · [SDS §3.2.3 對外介面](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:207) · [SRS EI-002](D:/Projects/CampusRestaurantSystem/docs/SRS.md:175)

### C6 [Important] §3.2.2、§3.2.3 停用回應與結果待確認無法寫成 API 測試

流程 3 要求 `VERSION_CONFLICT` 帶最新受影響數量，但錯誤格式沒指定數量放哪裡。成功回應在正文寫「取消的訂單」，圖 3.2-D 則寫「取消訂單數」。遇到提交後回應遺失，正文只要求前端重讀。若這段期間另一位管理員也操作過，讀到目前狀態仍無法判斷原請求的結果。建議定義成功與衝突的回應欄位，以及如何查到該次操作的結果，並以遺失回應的情境驗證。[SDS §3.2.3 錯誤處理](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:236) · [圖 3.2-D 成功回應](D:/Projects/CampusRestaurantSystem/docs/diagrams/merchant-disable.mmd:81) · [SRS EI-002](D:/Projects/CampusRestaurantSystem/docs/SRS.md:175)

### C7 [Important] §3.2.2、§3.2.3、§3.2.6 營業設定與取餐時段的邊界尚未落到介面

正文定義了區段的分鐘範圍，圖 3.2-A 也有 `Weekday` 和整數欄位，但 HTTP 介面未交代星期的合法值與 `weeklyHours` 每筆的 JSON 格式。`getBusinessSections` 只寫回傳當日區段，沒說遇到例外休息日應回空清單或另由哪個判斷處理。建議補上資料格式與讀取語意，並依 FR-006、R-08 驗證兩個情境：跨過相鄰兩個營業區段的取餐時段不能選用；縮短營業時間後，原時段在列出與送單保留時都會重驗，既有訂單的取餐時間仍維持原快照。[SDS §3.2.2 營業設定驗證](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:139) · [圖 3.2-A `BusinessSection`](D:/Projects/CampusRestaurantSystem/docs/diagrams/sds-3-2-merchant-class.mmd:88) · [SRS FR-006](D:/Projects/CampusRestaurantSystem/docs/SRS.md:292) · [決議 R-08](D:/Projects/CampusRestaurantSystem/docs/SRS_決議紀錄.md:38)

### C8 [Important] §3.2.2、§3.2.6 等鎖跨過營業邊界時，沒有指定判定時間

§3.2.6 有 `13:59:59` 成功與 `14:00:00` 拒絕的測試，但 §3.2.2 沒寫 `serverNow` 是收到請求時取得，還是取得商家共享鎖後才取樣。若請求於 `13:59:59` 到達、`14:00:00` 才取得鎖，兩種實作會給出不同結果。建議依 FR-005 的「建立訂單時」明定取樣點，並補上跨邊界等鎖的案例。[SDS §3.2.2 流程 2](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:149) · [SRS FR-005](D:/Projects/CampusRestaurantSystem/docs/SRS.md:280)

### C9 [Important] §3.2.2、§3.2.4、§3.2.6 停用與恢復缺少完整的操作紀錄和交易驗證

SRS FR-026 明列連動停用及恢復的**帳號異動**也要記錄。正文只明寫商家側的操作紀錄，圖 3.2-D 也只畫出「商家停用」的 `appendAuditEvent`，讀者無法判斷哪個介面負責帳號紀錄。§3.2.6 目前也驗不到 AC-027 要求的通知與資源釋回差異。建議明列各元件負責的紀錄，並在停用測試檢查待商家確認訂單釋回庫存與容量，製作中及可取餐訂單只釋回容量。另加入後段取消失敗的案例，驗證先前異動、紀錄與待投遞事件一併回滾。[SDS §3.2.4](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:275) · [圖 3.2-D 寫入與回滾](D:/Projects/CampusRestaurantSystem/docs/diagrams/merchant-disable.mmd:70) · [SRS AC-027](D:/Projects/CampusRestaurantSystem/docs/SRS.md:483) · [SRS FR-026](D:/Projects/CampusRestaurantSystem/docs/SRS.md:591)

### C10 [Important] §3.2.3 效能段落漏了 SRS 的驗收口徑

CAP-003 的 3 秒是使用者端操作的第 95 百分位，還有錯誤率低於 1% 的要求。`canAcceptOrders` 是送單交易中的內部呼叫，只量它無法驗收送單。NFR-003 也指定從狀態變更成功量到前景畫面顯示，正常連線時以 95% 的狀態變更在 10 秒內可見為目標。建議引用完整量測口徑，並指出商家清單與接單判定分別納入哪個端到端案例。[SDS §3.2.3 效能](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:256) · [SRS CAP-003、NFR-003](D:/Projects/CampusRestaurantSystem/docs/SRS.md:673)

### C11 [Nit] §3.2.1、§3.2.3、§3.2.5 「商家」有時指營業實體，有時指操作方

例如「合法呼叫者｜所屬商家」看不出是在說操作者、登入帳號，還是可修改的資料範圍。建議依 `CONTEXT.md` 寫成「商家人員以商家帳號登入，操作該帳號所屬商家的設定」。同一表也可直接列 HTTP 端點，讓讀者看出瀏覽器經 `MerchantController` 呼叫後端介面。[SDS §3.2.5](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:294) · [CONTEXT.md 商家、商家帳號、商家人員](D:/Projects/CampusRestaurantSystem/CONTEXT.md:59) · [圖 3.2-A 呼叫關係](D:/Projects/CampusRestaurantSystem/docs/diagrams/sds-3-2-merchant-class.mmd:126)

### C12 [Pre-existing] §3.2.1、§3.2.3 跨元件圖與共用契約已有待同步項目

Merchant 類別圖與正文的 `getBusinessSections` 都帶 `tx`，Resources 類別圖仍是兩參數。`INVALID_MERCHANT_TRANSITION` 也尚未收錄於 SAD 11。工作追蹤 G6、G7 已列出這些差異及 Orders、Identity 類別圖待補的介面。[Resources 類別圖](D:/Projects/CampusRestaurantSystem/docs/diagrams/sds-3-5-resources-class.mmd:142) · [SDS 工作追蹤 G6、G7](D:/Projects/CampusRestaurantSystem/docs/SDS_工作追蹤.md:38)
