<!-- 工具：Codex（模型未記錄）｜第 3 輪一致性審查｜審查對象 commit 93aba44｜prompt 未存檔，本檔為使用者在對話中貼上的完整輸出 -->

Important 7 則、Nit 2 則、Pre-existing 1 則

以工作區目前的版本 `93aba44` 為準。先前的 PATCH 格式、停用重送優先序與送單時間取樣點已說清楚。以下是這版仍會影響閱讀、實作或測試的地方。未修改任何檔案。

### C1 [Important] §3.2.1、§3.2.2、§3.2.3、§3.2.6｜「結果待確認」無法查到該次操作

停用回應遺失時，正文要求用商家目前狀態與最新操作紀錄推斷，並明載同一管理員短時間內反覆停用、恢復時，無法分辨哪一次請求成立。建立、編輯與營業設定也只寫重讀。SRS EI-002 要求可重新查詢**該次操作**的結果。這是正文已記載的取捨，仍需由團隊處理與需求的差異。驗收可用「停用已提交但回應遺失，隨後同一管理員又恢復商家」確認能否辨識原請求。[SDS 流程 3](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:205) · [SRS EI-002](D:/Projects/CampusRestaurantSystem/docs/SRS.md:175)

### C2 [Important] §3.2.2、§3.2.3｜批次取消的鎖順序有了，重驗失敗後怎麼走仍不清楚

`lockActiveOrdersForMerchant` 要先鎖狀態操作結果，再鎖訂單，而系統取消的狀態操作識別又取決於訂單版本。如果一張訂單在初次定位後、取得整批鎖前被接單，確認流程必須能辨識先前準備的識別已過時。正文也寫到「取得商家鎖後再查一次帳號」，但圖 3.2-B 的 `AccountStatusPort` 只有帶鎖的 `lockMerchantAccount`，找不到這個再次查詢的入口。建議在跨元件契約明定哪些讀取只用來定位、何時重驗，以及發現資料變化後如何結束或重試整筆交易。[SDS 流程 3](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:189) · [圖 3.2-B 介面](D:/Projects/CampusRestaurantSystem/docs/diagrams/sds-3-2-merchantlifecycle-class.mmd:64) · [SAD 06 共用鎖順序](D:/Projects/CampusRestaurantSystem/docs/SAD/06_訂單與交易_Orders.md:344)

### C3 [Important] §3.2.2、§3.2.4、§3.2.6｜整筆回滾時，必要的失敗操作紀錄由誰保存

正文要求任一筆 `applyOrderCommand` 回傳非成功時，操作紀錄也一併回滾。SAD 09 另外要求必要的訂單狀態操作失敗紀錄在回滾後獨立保存，或隨失敗結果的交易保存。現在的「第 3 張取消失敗」案例只寫全部回滾，沒區分先前兩張取消的成功紀錄，以及第三張若屬必須記錄的狀態操作失敗，應留下的失敗紀錄。建議分別寫出兩者的驗證結果。[SDS 流程 3 第 7 步](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:201) · [SAD 09 寫入契約](D:/Projects/CampusRestaurantSystem/docs/SAD/09_操作紀錄_Audit.md:11) · [SRS FR-026](D:/Projects/CampusRestaurantSystem/docs/SRS.md:591)

### C4 [Important] §3.2.1、§3.2.2、§3.2.3、§3.2.6｜營業設定的 PUT 只有範例，缺少欄位省略與清空的行為

讀完 JSON 範例，我仍無法判斷只送 `acceptingOrders` 和 `expectedVersion` 會被拒絕，還是會保留原有區段與例外休息日。畫面有「尚未設定任何營業區段」的空狀態，但介面也沒寫 `weeklyHours: []` 是否可用來清空既有區段。建議列出各欄位的必填、空陣列與省略語意，再用「只切換接單開關」和「清空區段後讀回」驗證。[SDS §3.2.1 GUI](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:90) · [SDS §3.2.3 營業設定](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:261) · [SRS FR-005](D:/Projects/CampusRestaurantSystem/docs/SRS.md:280)

### C5 [Important] §3.2.3｜管理員商家清單的分頁契約缺一段

HTTP 端點承諾 cursor 分頁，但圖 3.2-A 的 `listMerchants(actor, cursor)` 只回 `MerchantView[]`。SAD 11 的列表契約需要 `items` 與 `nextCursor`，目前沒說下一頁游標由誰產生，也沒說商家清單按什麼穩定順序分頁。建議補上游標的來源、排序及末頁回應，讓前後端能用同一組分頁測試。[SDS 對外介面](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:226) · [圖 3.2-A `MerchantAdministration`](D:/Projects/CampusRestaurantSystem/docs/diagrams/sds-3-2-merchant-class.mmd:48) · [SAD 11 HTTP 共通契約](D:/Projects/CampusRestaurantSystem/docs/SAD/11_共用API與錯誤契約.md:13)

### C6 [Important] §3.2.3、§3.2.6｜停用失敗的測試預期不夠精確

圖 3.2-B、3.2-D 對未帶 `confirmed` 指定 `422`，介面表卻只寫 `400／422`，測試也只斷言 `VALIDATION_ERROR`。此外，FR-004 案例 (5) 先寫新增訂單後回傳數量 `4`，接著說跨商家 token 的「結果相同」，但該案例的目標商家沒有進行中訂單，`details.activeOrderCount` 應為 `0`。建議逐案例寫出 HTTP 狀態、錯誤碼與預期欄位值。[SDS 錯誤處理](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:290) · [SDS FR-004 驗證案例](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:372) · [圖 3.2-B 錯誤約定](D:/Projects/CampusRestaurantSystem/docs/diagrams/sds-3-2-merchantlifecycle-class.mmd:30)

### C7 [Important] §3.2.4、§3.2.5、§3.2.6｜權限與資料隔離有規則，缺少對應的拒絕測試

§3.2.5 寫明營業設定依商家帳號的歸屬決定，管理端點限管理員，也列出 CSRF 防護。§3.2.6 已測停用帳號和跨商家 token，但沒有測商家人員直接呼叫管理端點、在營業設定請求夾帶其他商家的 ID，或停用請求缺少有效的 CSRF 憑證。建議為各情境補上拒絕結果，並驗證資料與操作紀錄沒有異動。[SDS 介面安全設計](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:340) · [SRS FR-002](D:/Projects/CampusRestaurantSystem/docs/SRS.md:223) · [SRS NFR-001](D:/Projects/CampusRestaurantSystem/docs/SRS.md:736)

### C8 [Nit] §3.2 導言｜「整店停用」和領域詞彙不一致

正文使用的「商家停用／恢復」可以直接沿用到導言，與 `CONTEXT.md` 的「商家」及圖 3.2-B 標題一致。[SDS 導言](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:15) · [CONTEXT.md 商家](D:/Projects/CampusRestaurantSystem/CONTEXT.md:59)

### C9 [Nit] §3.2.2｜圖 3.2-C 的適用範圍容易讀錯

正文說圖只描述帶 `expectedVersion` 的修改，但圖中仍分流到停用和恢復，其中停用走 `confirmationToken`。建議把圖名和引用說明寫清楚，讓讀者知道哪些分支要接著讀流程 3、4。[SDS 流程 1](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:126) · [圖 3.2-C](D:/Projects/CampusRestaurantSystem/docs/diagrams/merchant-settings-update.mmd:8)

### C10 [Pre-existing] §3.2.1、§3.2.3｜共用契約與追蹤表仍有同步差異

SAD 11 尚未收錄三個管理讀取端點、`details` 和 `INVALID_MERCHANT_TRANSITION`，正文已標為待同步。反過來，G7 仍列著 Resources 的 `getBusinessSections` 要補 `tx`，但 Resources 類別圖已經帶 `tx`，這一項的兩張類別圖現在一致。[SDS 待同步清單](D:/Projects/CampusRestaurantSystem/docs/SDS/03-2_商家與營業_Merchant.md:101) · [SDS 工作追蹤 G7](D:/Projects/CampusRestaurantSystem/docs/SDS_工作追蹤.md:39) · [Resources 類別圖](D:/Projects/CampusRestaurantSystem/docs/diagrams/sds-3-5-resources-class.mmd:142)
