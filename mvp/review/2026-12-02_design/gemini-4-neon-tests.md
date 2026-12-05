工具與模型：Antigravity（Gemini 4 Neon）
追加詢問時的 commit：6a7a17021712848b8127b0085e848fe741cbacb0

# 設計原則審查追加詢問：重要性與回歸測試

原輸出：[gemini-4-neon.md](./gemini-4-neon.md)，沿用 P1～P12。以下依目前 [SDS](../../SDS.md)（v1.2）與[審查紀錄](../../審查紀錄.md) 補充，不修改任何其他檔案、不提出新建議，也不更動既有採用或拒絕的決定。

以下均為針對現行設計的測試規格，並非已新增的測試程式或執行結果；目前 `mvp/` 僅有 `OrderStateMachine.next` 的實作與測試，其餘服務尚未實作。測試替身只能驗證受測單元本身的契約與互動，真實 PostgreSQL 的鎖、外鍵、唯一限制與交易原子性仍須由整合測試驗證。

---

## P1：`OrderService` 直接回傳完整 `Order` 實體給 `MerchantOrderController`，破壞取餐碼與學生資料的資訊隱藏邊界

**現況**：已採用（審查紀錄 P4、P14）。目前 SDS §3.3.1～3.3.4 已改由 `OrderService` 依同一份白名單組成 `MerchantOrderView` 回傳給商家查詢與所有訂單狀態操作，且 `OrderRepository.listForMerchant` 不選取 `pickup_code` 與 `student_id`。

**為什麼重要**：若服務層直接回傳含 `pickup_code` 與 `student_id` 的完整 `Order` 實體並仰賴 Controller 自行過濾，日後任何商家端點漏做過濾就會直接外洩取餐碼或學生資料，違反 FR-019 與 NFR-007。

**一個能抓到回歸的單元測試**：

- **測試名稱**：`商家列表查詢與訂單狀態操作皆只回傳 MerchantOrderView 白名單欄位`
- **受測類別與函式**：`OrderService.applyCommand`、`OrderService.listForMerchant`
- **準備資料**：商家 `MerchantActor { accountId: 'A1', role: 'MERCHANT', merchantId: 'M1' }`；待商家確認訂單 O，Repository 替身回傳的內部 `Order` 含 `pickup_code = '4829'`、`student_id = 'S1'`、`submission_key = 'K1'`、完整餐點明細與六個時間欄位，以及 `listForMerchant` 回傳對應的 `MerchantOrderRow`；`Db`、`Clock`（固定時間 `T`）使用替身。
- **執行步驟**：直接呼叫 `OrderService.applyCommand(merchantActor, O.id, { action: 'accept', expectedStatus: 'PENDING_ACCEPTANCE' })`，再呼叫 `OrderService.listForMerchant(merchantActor, ['PREPARING'])`，不經過 `MerchantOrderController`。
- **預期結果**：接單回傳值等於依 SDS §3.3.3 白名單組出的 `MerchantOrderView`，列表回傳只含該筆訂單的陣列。兩條路徑的訂單物件與 `items` 均不含 `pickupCode`、`pickup_code`、`studentId`、`student_id`、`email` 與 `submissionKey`。
- **改回去時哪一個斷言會失敗**：若改回由 `OrderService` 直接回傳完整 `Order` 實體並交由 Controller 濾除欄位，服務層回傳物件會多出 `pickup_code`、`student_id` 等欄位，使「與白名單 `MerchantOrderView` 完全相等」及「不含敏感欄位」的斷言失敗。
- **測試界限**：此單元測試只驗證服務層的回傳投影，不驗證 `OrderRepository.listForMerchant` 的真實 SQL 是否省略 `pickup_code` 與 `student_id`（須由整合測試或 SQL 靜態檢查確認）。

---

## P2：Identity 與 Menu 存在隱藏的跨層循環依賴（程式碼 `Menu → Identity`，資料表外鍵 `Identity → Menu`）

**現況**：部分採用（審查紀錄 P17）。目前 SDS §2.1 與圖 2-A 保留 `accounts.merchant_id` 對 `merchants` 的資料庫外鍵，僅採用「在依賴表與圖 2-A 以虛線標出外鍵並載明建表順序（`merchants` 先於 `accounts`）」的方案；原建議方案 A（移除外鍵並改為 `MerchantLookup`）未採用。

**為什麼重要**：若圖 2-A 與依賴表未誠實標示 `accounts.merchant_id` 參照 `merchants` 的外鍵，實作人員可能在建立資料表時先建 `accounts` 而失敗，或誤判元件間沒有資料庫層的反向依賴而破壞建置順序。

**為何無法寫成單元測試**：本則目前採用的修訂只涉及架構文件、圖 2-A 虛線標示與資料表建立順序，並未新增或變更任何可獨立測試的應用程式函式。建表順序與外鍵約束（例如以不存在的 `merchantId` 寫入 `accounts` 失敗並回傳 404）屬於資料庫 schema migration 與 PostgreSQL 整合測試的驗證範圍；圖與依賴表是否一致則屬靜態文件審查，無法寫成單元測試。

---

## P3：交易物件 `Tx` 外洩至跨元件介面 `MenuForOrders`，且「回傳值表失敗」與 `Db.transaction`「例外回滾」契約衝突

**現況**：已調整採用（審查紀錄 P8）。目前 SDS §2.2、§3.1.2、§3.2.3、§3.3.2 維持傳遞 `Tx`（未改為 `AsyncLocalStorage`），但已補齊兩項契約：1. `Db.transaction(fn)` 改由 `fn` 回傳 `{ commit: true, value }` 提交、`{ commit: false, value }` 回滾（兩者都回傳 `value`），拋出例外則回滾並往外拋；2. 明定 `Tx` 只在 `fn` 內有效，其他元件不能提交、回滾或保存。

**為什麼重要**：若 `Db.transaction` 只能靠拋出例外回滾，而 `reserveForOrder` 以回傳值表示業務失敗，呼叫端就會被迫拋出人造例外來觸發回滾，或誤將業務拒絕的交易提交，導致半套寫入與控制流混亂。

**一個能抓到回歸的單元測試**：

- **測試名稱**：`Db.transaction 依 commit 旗標提交或回滾，例外一律回滾並往外拋`
- **受測類別與函式**：`Db.transaction`
- **準備資料**：記錄 `BEGIN`、`COMMIT`、`ROLLBACK` 指令的假連線替身（不連真實資料庫），以及三個 callback：
  1. 回傳 `{ commit: true, value: { kind: 'CREATED', id: 'O1' } }`；
  2. 回傳 `{ commit: false, value: { ok: false, code: 'INSUFFICIENT_STOCK' } }`；
  3. 拋出預先建立的錯誤物件 `sqlErr`。
- **執行步驟**：以三條乾淨的假連線分別執行 `Db.transaction(fn)`，記錄每組執行的交易指令、回傳值與例外。
- **預期結果**：第 1 組執行 `BEGIN` 與 `COMMIT`（無 `ROLLBACK`）並回傳 `{ kind: 'CREATED', id: 'O1' }`；第 2 組執行 `BEGIN` 與 `ROLLBACK`（無 `COMMIT`）並原樣回傳 `{ ok: false, code: 'INSUFFICIENT_STOCK' }`；第 3 組執行 `BEGIN` 與 `ROLLBACK` 並往外拋出 `sqlErr`。
- **改回去時哪一個斷言會失敗**：若改回「callback 正常回傳一律提交、只有拋出例外才回滾」，第 2 組的「執行 `ROLLBACK` 且未執行 `COMMIT`」斷言會失敗。
- **測試界限**：此單元測試驗證 `Db.transaction` 的提交／回滾契約；至於 §2.2 約束 `Tx` 不暴露提交或回滾能力且不得保存，屬於型別定義與靜態檢查範圍，跨元件扣減可用量與寫入訂單的實際原子性則須由真實 PostgreSQL 整合測試驗證。

---

## P4：Identity 的 `Actor` 穿透 `OrderService` 直達 `OrderRepository.lockForActor`，且持久層混入角色分支

**現況**：已採用核心部分（審查紀錄 P19）。目前 SDS §3.1.1 已將 `Actor` 分為 `StudentActor`、`MerchantActor`（`merchantId` 必填）與 `AdminActor`；§3.3.1～3.3.2 已將 `OrderRepository.lockForActor` 改為 `lockOwned(tx, id, owner)`，由 `OrderService` 轉換為 `{ studentId }` 或 `{ merchantId }` 後再傳入。`OrderService` 本身仍接收 `Actor`（未依原建議在 Controller 層完全移除）。

**為什麼重要**：若 `OrderRepository` 直接接收未分型的扁平 `Actor` 並自行分支判斷角色，呼叫端一旦傳入缺少 `merchantId` 的角色或持久層分支寫錯，就會套用錯誤的歸屬條件，讓使用者鎖定並操作他人的訂單（FR-002、FR-021）。

**一個能抓到回歸的單元測試**：

- **測試名稱**：`OrderService.applyCommand 將 Actor 轉為對應 owner 後才呼叫 OrderRepository.lockOwned`
- **受測類別與函式**：`OrderService.applyCommand`
- **準備資料**：學生 `StudentActor { accountId: 'S1', role: 'STUDENT' }` 與商家 `MerchantActor { accountId: 'A1', role: 'MERCHANT', merchantId: 'M1' }`；兩張待商家確認訂單 O1、O2；`OrderRepository`、`Db`、`MenuForOrders`、`Clock` 替身，其中 `lockOwned` 記錄收到的第三個參數 `owner`。
- **執行步驟**：1. 以學生對 O1 呼叫 `applyCommand(studentActor, 'O1', { action: 'cancel', expectedStatus: 'PENDING_ACCEPTANCE' })`；2. 以商家對 O2 呼叫 `applyCommand(merchantActor, 'O2', { action: 'accept', expectedStatus: 'PENDING_ACCEPTANCE' })`。
- **預期結果**：第 1 次呼叫 `lockOwned` 收到的 `owner` 完全等於 `{ studentId: 'S1' }`（不含 `role` 或 `merchantId`）；第 2 次收到的 `owner` 完全等於 `{ merchantId: 'M1' }`（不含 `role` 或 `accountId`）。
- **改回去時哪一個斷言會失敗**：若改回由 `OrderService` 直接把整個 `Actor` 傳入 Repository（如舊簽章 `lockForActor(tx, id, actor)`），`owner` 嚴格等於 `{ studentId: 'S1' }` 與 `{ merchantId: 'M1' }` 的斷言會失敗。
- **測試界限**：`Actor` 判別聯集禁止非商家角色帶有 `merchantId` 的約束由 TypeScript 編譯期型別檢查保證；`lockOwned` 的實際 SQL 歸屬條件須由整合測試驗證。

---

## P5：訂單狀態轉換規則分散於三層，`OrderStateMachine` 過淺且違反 OCP

**現況**：部分採用（審查紀錄 P7）。目前 SDS §3.3.1～3.3.2 保留既有的 `OrderStateMachine.next`（另因審查紀錄 P1 加入 `expectedStatus`）與 `releasesStock`，未將所有規則改寫成單一 `OrderTransition.decide` 物件；但已將原因格式驗證前移至開啟交易之前，並改由 `OrderService` 組好含新狀態、時間、原因與 `cancelledBy` 的完整 `change` 交給 `OrderRepository.updateStatus(tx, id, change)`。

**為什麼重要**：若原因格式檢查留在 `SELECT … FOR UPDATE` 之後，無效輸入會白白佔用交易連線與訂單列鎖；若 `updateStatus` 漏傳取消者，學生取消與商家拒單都轉為 `CANCELLED` 時，持久層無法正確寫入 `cancelled_by`（FR-017）。

**一個能抓到回歸的單元測試**：

- **測試名稱**：`applyCommand 在開交易前檢查原因格式，且取消與拒單皆傳入正確 cancelledBy`
- **受測類別與函式**：`OrderService.applyCommand`
- **準備資料**：固定時間 `T` 的假 `Clock`；`Db`、`OrderRepository`、`MenuForOrders` 替身，記錄 `Db.transaction`、`lockOwned` 與 `updateStatus` 的呼叫次數及參數。準備三組情境：
  1. 商家對訂單 O1 執行 `reject`，`expectedStatus = 'PENDING_ACCEPTANCE'`、`reason = ''`（空字串）；
  2. 學生對待商家確認訂單 O2 執行 `cancel`，`expectedStatus = 'PENDING_ACCEPTANCE'`；
  3. 商家對待商家確認訂單 O3 執行 `reject`，`expectedStatus = 'PENDING_ACCEPTANCE'`、`reason = '食材不足'`。
- **執行步驟**：依序以三組情境呼叫 `OrderService.applyCommand`。
- **預期結果**：
  1. 情境 1 拒絕並回報格式錯誤（對應 400），且 `Db.transaction` 與 `OrderRepository.lockOwned` 呼叫次數皆為 0；
  2. 情境 2 呼叫 `updateStatus(tx, 'O2', change)` 時，`change` 包含 `status: 'CANCELLED'`、時間 `T` 與 `cancelledBy: 'STUDENT'`；
  3. 情境 3 呼叫 `updateStatus(tx, 'O3', change)` 時，`change` 包含 `status: 'CANCELLED'`、時間 `T`、`reason: '食材不足'` 與 `cancelledBy: 'MERCHANT'`。
- **改回去時哪一個斷言會失敗**：若將原因格式檢查移回鎖列之後，情境 1 中「`Db.transaction` 與 `lockOwned` 呼叫次數為 0」的斷言會失敗；若改回舊簽章 `updateStatus(tx, id, status, at, reason)` 而未傳入取消者，情境 2 與情境 3 的 `change.cancelledBy` 斷言會失敗。
- **測試界限**：此測試依現行決定驗證格式前移與 `change` 契約，不要求把狀態機重構成單一決策物件；`OrderRepository` 依新狀態寫入對應時間欄位的真實 SQL 行為須由整合測試驗證。

---

## P6：`LoginService` 職責過雜、混寫原生 SQL，且 `requestCode` 使用 DB `now()` 破壞 `Clock` 的依賴反轉

**現況**：已採用（審查紀錄 P10、P20）。目前 SDS §2.2、§3.1.1、§3.1.2、§3.1.6 已抽出 `LoginCodeRepository` 封裝 SQL 與列鎖、抽出純函式 `LoginCodeCheck.checkCode(row, codeHash, now)`，並規定 SQL 不直接使用 `now()`，時間一律在取鎖後由 `Clock.now()` 傳入。

**為什麼重要**：若驗證碼規則與原生 SQL 混在 `LoginService` 中，3.1.6 所需的逾期、已用與錯 5 次單元測試將無法脫離資料庫獨立執行；若冷卻判斷繞過 `Clock` 改用資料庫 `now()`，固定時間測試也無法精準驗證 59 秒拒絕與 60 秒可重寄的邊界（FR-001、決議 M-03）。

**一個能抓到回歸的單元測試**：

- **測試名稱**：`requestCode 透過 LoginCodeRepository 並以 Clock.now() 判定 60 秒重寄邊界`
- **受測類別與函式**：`LoginService.requestCode`
- **準備資料**：信箱 `student@campus.edu`；既有驗證碼列 `sent_at = T`；可推進的假 `Clock`（初值 `T + 59.5 秒`）；`Db`、`LoginCodeRepository`、`EmailSender` 替身，其中 `lockForIssue` 回傳該既有列、`findSentAt` 回傳 `T`，`issue` 記錄收到的 `now` 參數並回傳該時間。
- **執行步驟**：1. 在假 `Clock` 為 `T + 59.5 秒` 時呼叫 `LoginService.requestCode('student@campus.edu')`；2. 將假 `Clock` 推進至 `T + 60 秒`，再次呼叫 `LoginService.requestCode('student@campus.edu')`。
- **預期結果**：第 1 次回傳 `RESEND_TOO_SOON` 且 `retryAfterSeconds = 1`，`LoginCodeRepository.issue` 與 `EmailSender.send` 呼叫次數皆為 0；第 2 次回傳 `CODE_SENT`，`LoginCodeRepository.issue` 恰被呼叫一次且傳入的時間嚴格等於 `T + 60 秒`，`EmailSender.send` 被呼叫一次。
- **改回去時哪一個斷言會失敗**：若 `requestCode` 改回直接使用真實系統時間而非注入的 `Clock`，或未透過 `LoginCodeRepository.issue` 傳入 `Clock.now()`，第 1 次的 `RESEND_TOO_SOON`／`retryAfterSeconds = 1` 或第 2 次傳給 `issue` 的時間等於 `T + 60 秒` 斷言會失敗。
- **測試界限**：驗證碼兌換規則的無資料庫測試由純函式 `LoginCodeCheck.checkCode(row, codeHash, now)` 另行涵蓋（缺列、已用、恰好到期、已錯 5 次）；至於 `LoginCodeRepository` 內部 SQL 是否確實未寫死 PostgreSQL `now()`，須以真實資料庫搭配固定 `Clock` 的整合測試驗證。

---

## P7：`AuthController` 繞過服務層直連 `SessionStore`，且 `LoginService.login` 外洩 `Session` 實體、缺漏 `/auth/me` 資料路徑

**現況**：已採用核心部分（審查紀錄 P20）。目前 SDS §3.1.1～3.1.2 已修正三處問題：1. `AuthController.logout` 改經由 `LoginService.logout(sessionId)` 撤銷 Session；2. `LoginService.login` 改回傳含 Session 與 `role` 的 `LoginResult`；3. `AccountService` 補上 `getProfile(accountId)`，供 `AuthController.me` 取得含 `email` 的 `AccountView`。現行設計保留 `LoginService` 與 `AccountService` 分立，未依原建議合併成單一 `AuthService`。

**為什麼重要**：若 `AuthController` 繞過服務層直連 `SessionStore`，認證生命週期會分散在表現層與服務層；若 `login` 只回傳不含 `role` 的 `Session` 實體，或 `/auth/me` 缺少取得 `email` 的路徑，便無法滿足 3.1.3 規定的回應欄位（FR-001、FR-002）。

**一個能抓到回歸的單元測試**：

- **測試名稱**：`login 回傳含角色的 LoginResult，logout 經由 LoginService 撤銷，且 me 透過 AccountService 取得信箱`
- **受測類別與函式**：`LoginService.login`、`LoginService.logout`、`AuthController.me`
- **準備資料**：有效驗證碼列（雜湊相符、未到期、未使用）；帳號 `{ id: 'A1', email: 's@campus.edu', role: 'STUDENT', merchantId: null }`；固定時間 `T` 的假 `Clock`；`Db`、`LoginCodeRepository`、`AccountService`、`SessionStore` 替身，其中 `SessionStore.create` 回傳 `{ id: 'SID1', accountId: 'A1', expiresAt: T + 24h }`，`AccountService.getProfile('A1')` 回傳 `{ accountId: 'A1', email: 's@campus.edu', role: 'STUDENT', merchantId: null }`。
- **執行步驟**：1. 呼叫 `LoginService.login('s@campus.edu', '123456')`；2. 以回傳的 Session 編號呼叫 `LoginService.logout('SID1')`；3. 以 `StudentActor { accountId: 'A1', role: 'STUDENT' }` 呼叫 `AuthController.me(actor)`。
- **預期結果**：第 1 步回傳的 `LoginResult` 同時含 Session 與 `role: 'STUDENT'`；第 2 步 `SessionStore.revoke` 以 `'SID1'` 被呼叫一次；第 3 步 `AuthController.me` 呼叫 `AccountService.getProfile('A1')` 並回傳含 `email: 's@campus.edu'` 的 `AccountView`。
- **改回去時哪一個斷言會失敗**：若 `LoginService.login` 改回只回傳無 `role` 的 `Session` 實體，`result.role === 'STUDENT'` 斷言會失敗；若移除 `LoginService.logout` 或 `/auth/me` 的 `getProfile` 路徑，第 2 步的 `SessionStore.revoke` 呼叫或第 3 步的 `email` 欄位斷言會失敗。
- **測試界限**：此測試驗證現行設計的三條服務邊界，不要求把 `LoginService` 與 `AccountService` 合併為 `AuthService`；`AuthController` 是否未直接注入 `SessionStore` 另可由模組設定或靜態依賴檢查確認。

---

## P8：`MenuService` 承載三類角色邏輯導致內聚偏低，與四個細切 Controller 粒度失衡

**現況**：部分採用（審查紀錄 P12、P15）。拆分 `MenuService` 為 `MerchantService`／`ProductService` 與合併商家 Controller 的建議已被拒絕（審查紀錄 P12，維持 KISS）；僅採用補齊圖 3.2-A `MenuService` 遺漏方法 `getMerchant(merchantId)` 與 `listProducts(merchantId)` 的修正（審查紀錄 P15）。

**為什麼重要**：若類別圖漏列 `MerchantSelfController.me` 與 `ProductController.list` 對應的服務方法，開發時照圖實作會缺方法或產生不一致的呼叫簽章。

**為何無法寫成單元測試**：原建議的服務拆分與 Controller 合併已依審查紀錄 P12 拒絕，在目前設計中不成立，不應為被拒絕的重構寫測試；而被採用的「補齊圖 3.2-A 遺漏方法」（審查紀錄 P15）屬於類別圖與介面清單的靜態一致性修正，實作後會由 TypeScript 編譯期型別檢查直接攔截缺方法，不需硬寫執行期單元測試。

---

## P9：`ReserveResult` 以扁平可選欄位混合成敗狀態，且 `reserveForOrder` 合併明細順序與快照契約模糊

**現況**：已採用（審查紀錄 P2、P16）。目前 SDS §3.2.1～3.2.2 已將 `ReserveResult` 拆分為以 `ok` 區分的 `ReserveOk`（含 `merchantName`、`snapshotsByProductId`）與 `ReserveRejected`（含 `code`、`products`）；`reserveForOrder` 保留原始明細逐筆核對 `expectedName` 與 `expectedUnitPrice`，另按 `productId` 加總數量供鎖列、檢查與扣減使用；`releaseForOrder` 亦明定先按 `productId` 加總數量並依編號排序後逐商品更新。

**為什麼重要**：若先合併同商品數量再核價，同一商品兩筆明細中若有一筆帶舊價就會漏檢，讓學生未確認新價格即成立訂單（FR-013）；若 `releaseForOrder` 未先合併同商品數量，可能對同一商品列重複執行更新；扁平可選欄位則容易讓呼叫端誤讀成敗狀態。

**一個能抓到回歸的單元測試**：

- **測試名稱**：`同商品多筆明細逐筆核價，成功時回傳 snapshotsByProductId，且加回可用量前先合併同商品數量`
- **受測類別與函式**：`StockReservation.reserveForOrder`、`StockReservation.releaseForOrder`
- **準備資料**：接單中商家 M；上架商品 P1（現行名稱「雞腿飯」、商品單價 60、可用量 5）；`MerchantRepository` 與 `ProductRepository` 替身，記錄 `decreaseAvailable` 與 `increaseAvailable` 的呼叫次數及參數。
- **執行步驟**：
  1. 呼叫 `reserveForOrder`，輸入兩筆同商品 P1 的餐點明細：第 1 筆數量 2、預期單價 60；第 2 筆數量 1、預期單價 50（名稱皆正確）；
  2. 以乾淨替身重跑 `reserveForOrder`，兩筆預期單價皆改為 60（數量仍為 2、1）；
  3. 呼叫 `releaseForOrder`，傳入兩筆同商品 P1 的餐點明細（數量為 2、1）。
- **預期結果**：
  1. 第 1 步回傳 `ReserveRejected`（`ok: false`、`code: 'PRICE_CHANGED'`，含最新名稱與單價 60），`decreaseAvailable` 呼叫次數為 0；
  2. 第 2 步回傳 `ReserveOk`（`ok: true`、`merchantName`、`snapshotsByProductId['P1']` 含名稱「雞腿飯」與單價 60），`decreaseAvailable` 只對 P1 呼叫一次、數量為 3；
  3. 第 3 步 `increaseAvailable` 只對 P1 呼叫一次、數量為 3。
- **改回去時哪一個斷言會失敗**：若改回先合併明細再核價（只取第一筆預期單價），第 1 步會錯誤成功，導致 `ok === false` 與 `code === 'PRICE_CHANGED'` 斷言失敗；若改回回傳去重陣列而非 `snapshotsByProductId`，第 2 步以 `P1` 鍵值讀取快照會失敗；若 `releaseForOrder` 未先合併同商品數量，第 3 步 `increaseAvailable` 呼叫次數為 1（數量 3）的斷言會失敗。
- **測試界限**：`ReserveOk` 與 `ReserveRejected` 禁止非法欄位組合由 TypeScript 編譯期型別檢查保證；資料庫列鎖與 `CHECK (available >= 0)` 須由整合測試驗證。

---

## P10：`MerchantOrderController` 以萬用路徑 `:action` 承載六種異質操作，違反 ISP 且削弱驗證邊界

**現況**：已拒絕（審查紀錄 P13）。目前 SDS §3.3.1 與 §3.3.3 維持單一端點 `POST /merchant/orders/:id/:action` 與 `MerchantOrderController.act(actor, id, action, body)`，以 `action` 白名單與單一輸入格式處理（KISS）。

**為什麼重要**：若萬用 `:action` 端點沒有嚴格套用 `action` 白名單與對應欄位驗證，未知操作或缺少必填欄位（如 `reason`、`pickupCode`）的請求可能會穿透表現層，造成不一致的錯誤碼或例外。

**為何無法寫成單元測試**：原建議「將 `:action` 拆成六個具名端點與各自 DTO」已被審查紀錄 P13 拒絕，在目前 `mvp/SDS.md` 的設計中不成立；依規則不為未採用的重構硬寫回歸測試。

---

## P11：跨元件 Repository 交易參數慣例不一致，且存在未使用參數與過薄包裝

**現況**：部分採用（審查紀錄 P21）。目前 SDS 已採用前兩項：1. §3.1.1 的 `AccountService.createAccount(input)` 已移除未使用的 `actor` 參數；2. §2.2 明定 Repository 慣例（「需要鎖列，或必須和其他寫入一起成敗的方法，第一個參數是 `Tx`；其他方法直接使用連線池」），§3.2.1 的 `MerchantRepository` 亦已拆出不收 `Tx` 的 `findById(id)` 與收 `Tx` 的 `lockShared(tx, id)`。第 3 項「將 `PickupCodeGenerator` 改為介面」已被拒絕，維持具象類別。

**為什麼重要**：保留未使用的 `actor` 參數會增加呼叫端不必要的耦合；若 `MerchantRepository.findById` 強制要求 `Tx`，像 `MenuService.getMenu` 這類唯讀流程就無法直接重用該方法，被迫多開交易或破壞共用慣例。

**一個能抓到回歸的單元測試**（針對已採用的 `MerchantRepository.findById` 唯讀呼叫慣例）：

- **測試名稱**：`MenuService.getMenu 直接以商家編號呼叫 MerchantRepository.findById，不傳入交易物件`
- **受測類別與函式**：`MenuService.getMenu`
- **準備資料**：商家 M1 資料與兩項上架商品；`MerchantRepository` 與 `ProductRepository` 替身，其中 `MerchantRepository.findById` 記錄收到的參數陣列，`lockShared` 記錄呼叫次數。
- **執行步驟**：呼叫 `MenuService.getMenu('M1')`。
- **預期結果**：回傳含商家資料與兩項上架商品的 `MenuView`；`MerchantRepository.findById` 恰被呼叫一次，且收到的參數陣列嚴格等於 `['M1']`（長度為 1、不含 `tx`）；`lockShared` 呼叫次數為 0。
- **改回去時哪一個斷言會失敗**：若改回 `MerchantRepository.findById(tx, id)` 強制要求交易物件，參數陣列嚴格等於 `['M1']` 的斷言會失敗。
- **測試界限**：`AccountService.createAccount(input)` 移除未使用 `actor` 參數及所有 Repository 方法是否遵守 §2.2 慣例，主要由 TypeScript 編譯期簽章檢查與程式碼審查確保；而被拒絕的「將 `PickupCodeGenerator` 改為介面」在現行設計中不成立，不另寫測試。

---

## P12（待確認）：`LoginService.requestCode` 的資料庫冷卻寫入與外部 `EmailSender` 寄信未明定交易與失敗邊界

**現況**：已定案採用（審查紀錄 P9）。目前 SDS §3.1.2、§3.1.3 與 §3.1.6 已明定：`requestCode` 在 `Db.transaction` 提交寫入後才呼叫 `EmailSender.send`；寄信失敗時保留新碼與 60 秒冷卻（不做補償），改以 `findSentAt` 讀取最新已提交的 `sent_at` 並再取 `Clock.now()` 計算 `retryAfterSeconds`，回傳 `EMAIL_SEND_FAILED`，由 `AuthController` 對應為 503 與 `Retry-After` 標頭。

**為什麼重要**：若將外部 SMTP 寄信放進資料庫交易內，網路延遲或逾時會長時間佔用資料庫連線與列鎖；若寄信失敗卻未明確回報失敗與剩餘冷卻秒數，使用者會誤以為驗證碼已寄出，或在冷卻期間無法得知何時可重試（FR-001、決議 M-03）。

**一個能抓到回歸的單元測試**：

- **測試名稱**：`requestCode 在交易提交後才寄信，寄信失敗時保留新碼並回傳 EMAIL_SEND_FAILED 與剩餘秒數`
- **受測類別與函式**：`LoginService.requestCode`
- **準備資料**：尚未寄過碼的信箱 `student@campus.edu`；可推進的假 `Clock`（初值 `T`）；共用事件順序陣列 `events`；`Db`、`LoginCodeRepository` 與 `EmailSender` 替身：`Db.transaction` 提交完成時在 `events` 推入 `'COMMIT'`，`LoginCodeRepository.issue` 保存新碼雜湊與 `sent_at = T`，`findSentAt` 回傳 `T`；`EmailSender.send` 被呼叫時先推入 `'SEND'`、將 `Clock` 推進至 `T + 12 秒` 後拋出寄信失敗錯誤。
- **執行步驟**：呼叫 `LoginService.requestCode('student@campus.edu')`，記錄 `events` 順序、回傳結果與替身中保存的驗證碼狀態。
- **預期結果**：
  1. `events` 等於 `['COMMIT', 'SEND']`（寄信發生在交易提交之後）；
  2. 回傳 `{ kind: 'EMAIL_SEND_FAILED', retryAfterSeconds: 48 }`；
  3. 替身中保存的新碼雜湊與 `sent_at = T` 維持不變，未被刪除或還原。
- **改回去時哪一個斷言會失敗**：若改回在交易內呼叫 `EmailSender.send`，`events` 會變成先 `'SEND'` 或因例外觸發回滾，使 `events` 等於 `['COMMIT', 'SEND']` 與新碼保留的斷言失敗；若寄信失敗時吞錯回傳 `CODE_SENT` 或未依最新時間計算剩餘秒數，回傳 `kind` 與 `retryAfterSeconds === 48` 的斷言會失敗。
- **測試界限**：此單元測試驗證服務層的交易／寄信邊界與結果契約；HTTP 503 與 `Retry-After` 標頭由 `AuthController` 對應測試驗證，實際 PostgreSQL 連線釋放與 Mailpit 逾時行為須由整合測試確認。
