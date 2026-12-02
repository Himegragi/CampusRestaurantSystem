工具與模型：Claude Code（Claude Opus 5.5）
審查時的 commit：cb8f943（分支 docs/mvp-baseline）

# SDS 設計原則審查

範圍：`mvp/SDS.md` 第 2、3 章，含圖 2-A、3.1-A、3.2-A、3.3-A；需求依據 `mvp/需求.md`。依 `mvp/審查.md` 的設計原則審查 prompt 執行，未修改任何檔案。

## P1 狀態轉換的規則分散在四個地方

- **位置**：3.3.1 `OrderStateMachine`、3.3.2 `applyCommand` 步驟 3～5、`OrderRepository.updateStatus`
- **原則**：資訊隱藏、內聚、deep module
- **問題**：3.3.1 的轉換表一列描述了一個轉換的全部規則，但實作時被拆成四處：`next()` 決定目標狀態；`releasesStock(from, to)` 另外決定是否加回；「`reject` 與商家 `cancel` 要填原因」「`complete` 要比對取餐碼」寫死在 `applyCommand` 步驟 3；要寫哪個時間欄位則落在 `updateStatus(tx, id, status, at, reason)` 裡。新增或修改一個轉換要同時改四處，而且 `updateStatus` 的參數沒有 `cancelled_by`，看不出由誰寫入 `orders.cancelled_by`——這正是規則分散後容易漏掉的東西。
- **建議**：把 `next()` 與 `releasesStock()` 合併成 `transition(status, action, role)`，回傳 `Transition | null`，`Transition` 包含 `to`、`releasesStock`、`timestampField`、`requires`（`'reason' | 'pickupCode' | null`）、`cancelledBy`。`applyCommand` 只依 `Transition` 執行，`updateStatus` 改收 `Transition` 與 `at`。轉換表的每一列直接對應一筆常數資料，單元測試可以逐列比對。
- **代價**：`OrderStateMachine` 的回傳型別變大；仍然是純函式，但測試要改寫。圖 3.3-A 要改方法簽名。

## P2 商家端拿到的是完整的 `Order`，取餐碼靠 controller 濾掉

- **位置**：3.3.1 `OrderService.listForMerchant`、`applyCommand`；3.3.4
- **原則**：資訊隱藏（最小揭露）
- **問題**：圖 3.3-A 中 `listForMerchant` 與 `applyCommand` 都回傳 `Order`，再由 `MerchantOrderController` 轉成不含取餐碼與學生資料的 `MerchantOrderView`。FR-019、NFR-007 的保證因此取決於每個商家端 controller 方法都記得轉換；之後新增一個商家端端點時忘了轉，取餐碼就外洩，而且型別檢查抓不到。
- **建議**：讓 Orders 對商家端只回傳 `MerchantOrderView`：`listForMerchant` 的 SQL 根本不選 `pickup_code`、`student_id`；`applyCommand` 依角色回傳 `OrderView` 或 `MerchantOrderView`（或拆成 `applyStudentCommand`／`applyMerchantCommand` 兩個入口）。取餐碼比對留在 `applyCommand` 內部完成，不離開服務層。
- **代價**：`OrderService` 要知道兩種回應形狀，View 的對應從 controller 移到服務層；`applyCommand` 的回傳型別變成聯集或拆成兩個方法，與 DD-1「只有兩個寫入方法」的說法要一起調整。

## P3 `Actor.merchantId` 可為空，資料歸屬靠每個呼叫端記得

- **位置**：3.1.1 `Actor`；3.2.4、3.3.4 的「所有查詢加上 `merchant_id = actor.merchantId`」
- **原則**：資訊隱藏、ISP、KISS（讓錯誤的寫法無法編譯）
- **問題**：`Actor` 是一個帶可為空 `merchantId` 的扁平物件，`@Roles('MERCHANT')` 只在執行時保證它有值。商家端的每個 service 與 repository 方法都收原始的 `merchantId: string`，歸屬檢查要靠每個 SQL 自己加條件。只要有一處把 `null` 傳進去、或把請求中的 `:id` 當成 `merchantId`，FR-002 就破了，而型別不會提醒。
- **建議**：把 `Actor` 改成依 `role` 區分的聯集型別（`StudentActor`、`MerchantActor`、`AdminActor`），`MerchantActor.merchantId` 不可為空；提供 `@CurrentMerchant()` 參數裝飾器，在角色不符時回 403。商家端 service 方法只收 `MerchantActor`（或品牌型別 `OwnedMerchantId`），請求中的編號無法直接傳入。
- **代價**：要寫一個自訂裝飾器與幾個型別；`AuthGuard` 產生 `Actor` 的程式稍長。執行時行為不變。

## P4 `ReserveResult` 在類別圖中是五個欄位攤平的結構

- **位置**：3.2.1 圖 3.2-A `ReserveResult`；3.2.3 `reserveForOrder`
- **原則**：資訊隱藏、KISS
- **問題**：3.2.3 的文字寫的是 `{ ok: true, merchantName, items }` 或 `{ ok: false, code, products }` 兩種形狀，但圖中的 `ReserveResult` 把 `ok`、`merchantName`、`items`、`code`、`products` 放在同一個類別，等於允許「`ok = true` 卻帶 `code`」這種不合法狀態。此外 `products` 的內容依 `code` 而不同（`PRICE_CHANGED` 附最新名稱與單價、`INSUFFICIENT_STOCK` 附目前可用量），攤平後呼叫端只能猜。DD-1 已經承認「型別比較複雜」，攤平會讓它更難用。
- **建議**：在 SDS 中明訂為 TypeScript 判別聯集：`ReserveOk { ok: true; merchantName; items }` 與 `ReserveRejected { ok: false; failure }`，`failure` 再依 `code` 分成三種，各自帶自己的 `products` 形狀。圖 3.2-A 畫成兩個 `<<value>>` 類別。
- **代價**：圖多一兩個類別；Orders 對應 409 回應時要用 `switch (failure.code)`，但這本來就要做。

## P5 跨元件傳遞 `Tx`，前置條件只寫在文字裡

- **位置**：2.2 `Db`；3.2.3 `MenuForOrders.reserveForOrder(tx, …)`、`releaseForOrder(tx, …)`
- **原則**：耦合（控制耦合）、資訊隱藏
- **問題**：`reserveForOrder` 的正確性依賴「呼叫者已開交易，且在同一交易中寫入訂單」。如果呼叫端傳入的不是交易中的連線（例如直接傳連線池），`FOR UPDATE` 的鎖在單句結束就釋放，扣減與訂單寫入不再是原子操作，FR-009、FR-014 會失效。目前 `Tx` 的型別與一般連線沒有區分，這個前置條件只能靠閱讀 DD-1。
- **建議**：保留由 Orders 掌控交易的設計（這是整單原子性所必需），但讓 `Tx` 成為只能由 `Db.transaction(fn)` 產生的品牌型別，`MenuForOrders` 的兩個方法都只收 `Tx`。在 3.2.3 的介面表加一欄「前置條件：須在呼叫端的交易內」。
- **代價**：幾行型別宣告；測試時要用 `Db.transaction` 建立 `Tx`，或提供測試用的工廠。

## P6 `MenuService` 同時服務三種呼叫者、兩種資料

- **位置**：3.2.1 `MenuService`
- **原則**：內聚、SRP
- **問題**：`MenuService` 有七個方法，服務管理員（建立與編輯商家）、商家（接單開關、商品）與不需登入的學生菜單；商家欄位規則（名稱 1～30 字）與商品欄位規則（名稱 1～50 字、單價 1～9,999、可用量 0～9,999）都在同一個類別。四個 controller 全部依賴它，任何一種規則改變都會碰到同一個類別。
- **建議**：拆成 `MerchantService`（`createMerchant`、`updateMerchant`、`setAccepting`、`listMerchants`）與 `ProductService`（`createProduct`、`updateProduct`、`getMenu`）。`StockReservation` 維持獨立。
- **代價**：多一個類別、圖 3.2-A 多兩條依賴線。以 MVP 的規模，七個方法仍在可接受範圍，這則重要性不高；若團隊偏好少類別，可以不改。

## P7 `LoginService` 直接處理 `login_codes`，Identity 沒有資料存取層

- **位置**：3.1.1 `LoginService`、圖 3.1-A
- **原則**：內聚、SRP、一致性（與 Menu、Orders 的分層不同）
- **問題**：`LoginService` 要產生驗證碼、算 HMAC、執行帶 `ON CONFLICT … WHERE sent_at` 的條件寫入、以 `FOR UPDATE` 鎖列並累計錯誤次數、組信件內容、開交易、建學生帳號與 Session。Menu、Orders 都有 Repository 執行 SQL，Identity 沒有，60 秒重寄與 5 次作廢這類規則和 SQL 綁在一起。圖 3.1-A 也沒有畫出 `LoginService --> Db`，看不出交易由誰開。
- **建議**：新增 `LoginCodeStore`，提供 `issue(email, hash, now)`（回傳是否寫入，60 秒內回傳 false）與 `lockForRedeem(tx, email)`、`recordFailure(tx, email)`、`markUsed(tx, email, now)`。`LoginService` 只負責流程與雜湊。圖 3.1-A 補上 `Db` 依賴。
- **代價**：多一個類別；`requestCode` 的「判斷與寫入同一句」要保留在 `issue` 內，不能拆成先查再寫。

## P8 Identity 與 Menu 之間有未列在依賴表的反向依賴

- **位置**：2.1 依賴表與圖 2-A；3.1.1 `accounts.merchant_id`、`Actor.merchantId`
- **原則**：耦合（依賴方向）
- **問題**：依賴表寫 Identity 不依賴任何元件，2.1 本文也把外鍵列為例外；但 Identity 實際上還用了 Menu 的概念：`Actor` 帶 `merchantId`、建立商家帳號時靠 `merchants` 的外鍵判斷 404。加上 Menu 依賴 `AuthGuard`，兩者在資料庫遷移與測試上形成循環：Identity 的整合測試需要先建 `merchants` 表，`merchants` 卻屬於依賴 Identity 的元件。
- **建議**：不必改設計（把綁定移到 Menu 會讓 `AuthGuard` 反過來呼叫 Menu，更糟），而是在依賴表與圖 2-A 明確畫出這條「Identity → Menu（僅資料表外鍵）」虛線，並寫明遷移順序：`merchants` 先於 `accounts`。
- **代價**：只改文件；依賴圖不再是嚴格的單向，但與實作一致。

## P9 `OrderRepository.lockForActor` 依賴 Identity 的 `Actor`

- **位置**：3.3.1 圖 3.3-A `OrderRepository`
- **原則**：耦合、DIP
- **問題**：資料存取層直接收 `Actor`，代表 repository 要知道角色語意（學生比對 `student_id`、商家比對 `merchant_id`），也讓 repository 依賴 Identity 的型別。角色判斷應該停在服務層。
- **建議**：改成 `lockOwned(tx, id, owner)`，`owner` 為 `{ studentId } | { merchantId }`，由 `OrderService` 從 `Actor` 轉換。
- **代價**：服務層多一行轉換。若採用 P3 的聯集型別，轉換會更直接。

## P10 `SessionStore.resolve` 回傳 `Actor`，讀帳號的職責有兩處（待確認）

- **位置**：3.1.1 `SessionStore`、`AccountService`；圖 3.1-A `AuthController --> SessionStore`
- **原則**：內聚、Law of Demeter（分層一致性）
- **問題**：`resolve(sessionId)` 回傳含 `role`、`merchantId` 的 `Actor`，代表 `SessionStore` 要 join `accounts`；讀帳號的邏輯因此分散在 `SessionStore` 與 `AccountService`。另外 `AuthController` 的登入走 `LoginService`，登出卻直接呼叫 `SessionStore.revoke`，同一個 controller 跨了兩層。
- **建議**：讓 `resolve` 只回傳 `accountId`，由 `AuthGuard` 透過 `AccountService.getActor(accountId)` 組 `Actor`；登出改為 `LoginService.logout(sessionId)`。
- **代價**：每個受保護請求可能多一次查詢（或在 `AccountService` 內維持一句 join）。**待確認**：SDS 沒寫 `resolve` 是否以一句 join 完成；如果是，為了每個請求少一次查詢而維持現狀也合理，那這則只剩登出的分層問題，重要性很低。

## 考慮過但不提出

- **`MenuForOrders` 只有一個實作**：不算 YAGNI。介面讓 Orders 依賴抽象（DIP），單元測試可以替換，也是 DD-1 的主體。
- **`PickupCodeGenerator` 是很淺的類別**：保留成可注入的類別，測試才能固定取餐碼；代價很小。
- **組合優於繼承**：設計中沒有任何繼承關係，元件都以介面與依賴注入組合，沒有問題。
- **DD-2 列鎖、DD-5 輪詢、DD-4 唯一限制**：取捨已寫明，符合 KISS／YAGNI，且與需求 §2 延後負載驗收一致。
- **送單時不鎖商家（3.2.2 步驟 1）**：已在 SDS 說明並接受，商家仍可拒單；屬於範圍內可接受的風險。
