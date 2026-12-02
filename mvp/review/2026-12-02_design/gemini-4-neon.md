工具與模型：Antigravity（Gemini 4 Neon）
審查 commit：`541c1a0d66de99f84ea86da59d21e4e2cef5043d`（PR #12 `dfb9fb2...541c1a0`；閱讀對象為同一 commit 之 [mvp/SDS.md](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md) 第 2～3 章與 [mvp/需求.md](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/需求.md)）

以下依設計原則提出 **12 則**建議，按重要性排序為 **P1～P12**（已尊重 `mvp/需求.md` §8 決議 M-01～M-03 與 SDS HO-1，不要求變更範圍）。

---

### P1：`OrderService` 直接回傳完整 `Order` 實體給 `MerchantOrderController`，破壞取餐碼與學生資料的資訊隱藏邊界
- **位置**：3.3.1（`OrderService`、`MerchantOrderController`、圖 3.3-A，[mvp/SDS.md:488-496](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L488-L496)、[L527-542](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L527-L542)）、3.3.3（[L686-688](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L686-L688)）
- **依據的原則**：資訊隱藏、ISP（介面隔離原則）、Deep module
- **問題**：
  - 依據 [mvp/需求.md:94](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/需求.md#L94)（FR-019）與 [L107](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/需求.md#L107)（NFR-007），商家絕不能看到取餐碼（`pickup_code`）與學生資料（`student_id`／電子郵件）。
  - 但在圖 3.3-A 中，`OrderService` 的 `applyCommand` 與 `listForMerchant` 均回傳包含 `pickup_code`、`student_id`、`submission_key` 的完整 `Order` 實體，把「濾除敏感欄位轉為 `MerchantOrderView`」的責任推給表現層的 `MerchantOrderController`；且 3.3.3（L686、L688）對 `POST /merchant/orders/:id/:action` 的輸出僅籠統標為「200 訂單」並共用含 `pickupCode?` 的欄位清單。
  - 這種設計讓安全邊界退化成「靠 Controller 開發者記得過濾」；只要未來某個商家端點直接回傳 Service 結果，就會外洩取餐碼或學生識別。
- **建議怎麼改**：
  - 將學生與商家的回應投影（`StudentOrderView`、`MerchantOrderView`）下沉並封裝在 Orders 的應用／查詢層內部，讓商家端呼叫的服務方法（如 `listForMerchant`、商家命令介面或對應回傳投影）在型別定義上就不包含 `pickupCode` 與 `studentId`。
  - `OrderRepository` 給商家的列表查詢也直接不 `SELECT pickup_code, student_id`，避免敏感欄位無謂進入商家查詢路徑的記憶體。
- **改了之後的代價**：
  - 需維護兩個明確的 View 型別與映射函式（`toStudentOrderView`、`toMerchantOrderView`）；若要同時保留 DD-1 的單一 `applyCommand`，則需在應用層提供極薄的型別投影包裝或讓商家命令回傳 `MerchantOrderView`，程式碼行數略增。

---

### P2：Identity 與 Menu 存在隱藏的跨層循環依賴（程式碼 `Menu → Identity`，資料表外鍵 `Identity → Menu`）
- **位置**：2.1（依賴表與圖 2-A，[mvp/SDS.md:44-50](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L44-L50)、[L71-77](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L71-L77)）、3.1.1（`accounts` 資料表，[L189](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L189)）、3.1.2（建立帳號，[L272](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L272)）、3.1.3（[L283](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L283)）
- **依據的原則**：耦合（無環依賴）、資訊隱藏、DIP（依賴反轉原則）
- **問題**：
  - 2.1 表格聲明 Identity 依賴為「—」、Menu 依賴 Identity（`AuthGuard`），圖 2-A 也僅畫出單向箭頭 `MN --> ID`。
  - 但 2.1（L50）與 3.1.1（L189）讓 `accounts.merchant_id` 以外鍵參照 Menu 的 `merchants` 表，且 3.1.2（L272）讓 Identity 的 `AccountService` 直接依賴該外鍵違規來回傳 HTTP 404（商家不存在）。
  - 這在實質上構成跨層循環依賴（程式層 `Menu → Identity`，資料庫結構與錯誤轉譯層 `Identity → Menu`）：Identity 必須知道 Menu 的資料表與外鍵約束名稱，資料庫 migration 順序也被迫先建 Menu 表再建 Identity 表；相較之下 Orders 對 `merchants`／`products` 反而未設跨元件外鍵，架構規則不一致。
- **建議怎麼改**：
  - 方案 A（推薦）：將 `Actor` 型別、`@Roles` 與 `AuthGuard` 所需的 `SessionResolver` 介面抽到共用認證邊界（2.2 共用基礎設施），使 `Menu` 不再依賴 `Identity` 業務模組；同時移除 `accounts.merchant_id → merchants` 跨元件外鍵，由 Identity 透過一個窄介面（例如 `MerchantLookup.exists(id)`）檢查商家存在。
  - 方案 B（若執意保留 DB 外鍵）：在 2.1 與圖 2-A 誠實標示資料庫層的反向依賴，並將 PostgreSQL 外鍵約束名稱的錯誤轉譯封裝進 Identity 的 Repository，避免外洩至 `AccountService`。
- **改了之後的代價**：
  - 方案 A 會多一個共用認證契約模組與一個跨元件唯讀檢查介面，且失去資料庫層的參照完整性保護（雖 MVP 不做刪除商家，但手動操作 DB 時缺少外鍵防呆）；方案 B 實作成本最低，但無法消除跨層循環依賴，日後拆分元件較困難。

---

### P3：交易物件 `Tx` 外洩至跨元件介面 `MenuForOrders`，且「回傳值表失敗」與 `Db.transaction`「例外回滾」契約衝突
- **位置**：2.2（`Db`，[mvp/SDS.md:84](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L84)）、2.4 DD-1（[L126-132](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L126-L132)）、3.2.1（`MenuForOrders`、圖 3.2-A，[L372-376](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L372-L376)）、3.2.3（[L449](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L449)）、3.3.1（圖 3.3-A，[L552-556](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L552-L556)）、3.3.2（`submitOrder` 步驟 3～5，[L658-660](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L658-L660)）
- **依據的原則**：資訊隱藏、耦合、Deep module、KISS
- **問題**：
  - DD-1 將 `MenuForOrders` 定位為隱藏鎖與檢查順序的 deep module，但其簽章 `reserveForOrder(tx, request)` 與 `releaseForOrder(tx, lines)` 直接將資料庫交易物件 `Tx` 暴露於跨元件介面上，使 Orders 與 Menu 緊耦合於同一條 `pg` 連線交易；Menu 的 `FOR UPDATE` 商品列鎖何時釋放完全仰賴呼叫端正確結束 `tx`。
  - 更具體的契約衝突：2.2（L84）定義 `Db.transaction(fn)` 是「成功就提交，失敗就回滾」（典型以拋出例外觸發回滾），但 3.2.3（L449）要求 `reserveForOrder`「用回傳值表示，不拋出例外」。因此 3.3.2 步驟 3（L658）遇到 `{ ok: false }` 時，`OrderService` 無法透過正常回傳觸發回滾，被迫在 `transaction(fn)` 內拋出人造控制流例外（exception as control flow）來強迫 `Db` 回滾，並在 `catch` 中還原業務失敗結果。
- **建議怎麼改**：
  - 保留單一 PostgreSQL ACID 交易（維持 MVP 的 KISS），但將跨元件傳遞的 `Tx` 定義為不透明的交易上下文標記（opaque `TransactionContext`，不在元件公開型別暴露 SQL `query` 能力），或改用 `AsyncLocalStorage` 實作隱式交易上下文（Unit of Work）。
  - 統一 `Db.transaction` 與回傳值模式的契約：讓 `Db.transaction` 支援明確的中止／回滾介面（例如傳入 `rollback()` 或接受 `{ commit: boolean, value }` 結果），消除 `submitOrder` 為了回滾而拋人造例外的樣板。
- **改了之後的代價**：
  - 若採 `AsyncLocalStorage` 隱式傳遞，介面簽章最乾淨，但呼叫端從型別看不出「必須在交易內呼叫」，須靠執行期斷言防錯且堆疊追蹤較隱蔽；若採不透明 `TransactionContext` 搭配顯式中止契約，跨元件介面仍多一個上下文參數，但型別安全且實作直觀。

---

### P4：Identity 的 `Actor` 穿透 `OrderService` 直達 `OrderRepository.lockForActor`，且持久層混入角色分支
- **位置**：2.1（[mvp/SDS.md:48](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L48)）、3.1.1（`Actor`，[L185](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L185)、[L235-240](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L235-L240)）、3.3.1（`OrderService`、`OrderRepository`、圖 3.3-A，[L531-551](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L531-L551)）、3.3.2（`applyCommand` 步驟 1，[L668](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L668)）
- **依據的原則**：耦合、Law of Demeter、SRP（單一職責原則）、ISP
- **問題**：
  - 2.1（L48）界定 Orders 對 Identity 的依賴僅止於 `AuthGuard`。Menu（3.2.1，L363-371）妥善遵守了這條邊界：在 Controller 抽出 `merchantId`，使 `MenuService` 與兩個 Repository 完全不認識 `Actor`。
  - 反觀 Orders，Identity 的 `Actor` 穿透了全部 5 個 `OrderService` 方法，甚至進入最底層的 `OrderRepository.lockForActor(tx, id, actor)`（L548），由 Repository 檢視 `actor.role` 並分派 `student_id = actor.accountId` 或 `merchant_id = actor.merchantId`（L668）。
  - 這違反 Law of Demeter（持久層直接拆解跨元件物件 `Actor` 的內部欄位），讓 Repository 承擔角色授權分支（違反 SRP），也讓 `listForStudent(actor, page)`、`listForMerchant(actor, statuses)` 等單一角色方法被迫接收含可空 `merchantId` 的扁平 `Actor` 結構，徒增非空斷言風險。
- **建議怎麼改**：
  - 將 `Actor` 本身改為判別聯集（`StudentActor | MerchantActor | AdminActor`，僅 `MerchantActor` 具必填 `merchantId`），並在 `StudentOrderController`、`MerchantOrderController` 層將其轉成 Orders 自有的窄參數：`submitOrder`／`listForStudent`／`getForStudent` 直接收 `studentId`，`listForMerchant` 直接收 `merchantId`。
  - `OrderRepository` 移除 `lockForActor`，改為明確的 `lockForStudent(tx, id, studentId)` 與 `lockForMerchant(tx, id, merchantId)`（或接收 Orders 自定義的 `OrderOwnerScope`），讓 Identity 的 `Actor` 止步於 Controller／`AuthGuard`。
- **改了之後的代價**：
  - Controller 層會多一層從 `Actor` 到領域參數的轉換，`OrderRepository` 多一個鎖定方法，但能徹底切斷 Orders 領域／持久層與 Identity 元件的型別耦合。

---

### P5：訂單狀態轉換規則分散於三層，`OrderStateMachine` 過淺且違反 OCP
- **位置**：3.3.1（`OrderStateMachine` 轉換表與圖 3.3-A，[mvp/SDS.md:490](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L490)、[L496](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L496)、[L499-510](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L499-L510)、[L538-550](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L538-L550)）、3.3.2（`applyCommand` 步驟 1～5，[L668-672](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L668-L672)）
- **依據的原則**：內聚、Deep module、OCP（開放封閉原則）、資訊隱藏
- **問題**：
  - `OrderStateMachine` 只封裝了極淺的 `next(status, action, role)` 與 `releasesStock(from, to)`，實際上一次狀態轉換所需的規則卻分散在三個類別中：
    1. `OrderStateMachine` 判斷目標狀態與是否加回可用量；
    2. `OrderService.applyCommand` 步驟 3（L670）自行分支檢查「`reject` 與商家 `cancel` 必須有 1～100 字原因」、「`complete` 須比對取餐碼」，並決定 `cancelled_by`；
    3. `OrderRepository.updateStatus(tx, id, status, at, reason)`（L550）必須再依 `status` 決定更新哪一個時間欄位（`accepted_at`／`ready_at`／`completed_at`／`cancelled_at`／`uncollected_at`），且簽章中甚至漏傳了 `orders` 表已定義的 `cancelled_by`（L496）。
  - 此外，步驟 3 在 `SELECT … FOR UPDATE` 鎖住訂單列**之後**才檢查原因長度（400 錯誤），把純輸入格式驗證放進了資料庫鎖定區間。未來若從 SRS 拿回系統自動取消（FR-027，[mvp/需求.md:28](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/需求.md#L28)），必須同時修改三個層級的分支。
- **建議怎麼改**：
  - 將 `OrderStateMachine` 深化為高內聚的純函式決策模組（例如 `OrderTransition.decide(order, command, now)`），以強型別判別聯集 `OrderCommand` 作為輸入，一次完成狀態轉換合法性、取餐碼比對、是否加回庫存、`cancelledBy` 與對應時間欄位的決策，回傳完整的 `TransitionResult`（變更集或明確領域錯誤）。
  - 將純輸入格式驗證（如原因 1～100 字）提前在開啟交易與鎖列之前完成；`OrderRepository.applyTransition(tx, id, patch)` 只單純將決策結果寫入資料庫。
- **改了之後的代價**：
  - `OrderCommand` 與 `TransitionResult` 的型別設計略增複雜度，且單純看 `OrderStateMachine` 程式碼量會比原先查表稍多；但所有狀態規則收斂為單一可純單元測試的模組，大幅降低跨層漏改風險。

---

### P6：`LoginService` 職責過雜、混寫原生 SQL，且 `requestCode` 使用 DB `now()` 破壞 `Clock` 的依賴反轉
- **位置**：2.2（`Clock`，[mvp/SDS.md:85](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L85)）、3.1.1（`LoginService`、圖 3.1-A，[L181](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L181)、[L218-221](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L218-L221)、[L254-257](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L254-L257)）、3.1.2（登入流程，[L262-267](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L262-L267)）、3.1.6（[L310](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L310)）
- **依據的原則**：SRP（單一職責原則）、內聚、DIP（依賴反轉原則）
- **問題**：
  - Menu 與 Orders 皆將 SQL 抽進 Repository，唯獨 Identity 沒有 `LoginCodeRepository`（圖 3.1-A 亦未畫出 `Db` 依賴），導致 `LoginService` 同時混雜：(1) 信箱正規化與驗證碼業務規則（10 分鐘逾期、5 次錯誤作廢、60 秒重寄冷卻）；(2) 隨機碼產生與 HMAC-SHA256 雜湊／密鑰讀取；(3) `login_codes` 的交易、列鎖與條件 UPSERT 原生 SQL；(4) 郵件內容組裝與寄送。
  - 這使得 3.1.6（L310）所列的「單元測試：逾期、已作廢、錯 5 次」難以脫離資料庫獨立測試。
  - 更直接的 DIP 破口：圖 3.1-A（L257）雖為 `LoginService` 注入 `Clock`（2.2 L85 明定「測試時換成固定時間」），但 3.1.2（L262）的條件寫入卻直接使用 PostgreSQL 的 `now() - interval '60 seconds'`，導致 3.1.6 的「59 秒重寄 429、60 秒可重寄」（[mvp/需求.md:125](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/需求.md#L125) 決議 M-03）無法用固定 `Clock` 測試。
- **建議怎麼改**：
  - 抽出 `LoginCodeRepository` 封裝 `login_codes` 的 SQL 與列鎖，條件寫入改用 `Clock.now()` 傳入的參數（如 `WHERE login_codes.sent_at <= $cutoff`），統一由 `Clock` 控制時間來源。
  - 比照 `OrderStateMachine`，將驗證碼驗證規則（檢查未使用、未逾期、錯誤次數 < 5、雜湊比對）抽為純函式（例如 `verifyLoginCode`），讓 3.1.6 的單元測試真正不需資料庫即可執行。
- **改了之後的代價**：
  - Identity 元件多出一個 Repository 與一個純檢查模組，檔案數略增；時間改由應用程式提供後，若日後水平擴展至多台機器須仰賴主機 NTP 同步（MVP 為單機單程序，無即時影響）。

---

### P7：`AuthController` 繞過服務層直連 `SessionStore`，且 `LoginService.login` 外洩 `Session` 實體、缺漏 `/auth/me` 資料路徑
- **位置**：3.1.1（`AuthController`、`LoginService`、`SessionStore`、圖 3.1-A，[mvp/SDS.md:179-186](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L179-L186)、[L191](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L191)、[L208-231](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L208-L231)、[L251-258](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L251-L258)）、3.1.3（[L279-281](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L279-L281)）
- **依據的原則**：資訊隱藏、Law of Demeter、內聚、Deep module
- **問題**：
  - 圖 3.1-A（L251-252）中，`AuthController` 登入經由 `LoginService`，登出卻直接跨越服務層呼叫持久層元件 `SessionStore.revoke(sid)`，使認證生命週期管理被切碎。
  - `LoginService.login` 回傳 `Session`（`sessions` 表僅含 `id`、`account_id`、`expires_at`，L191），但 3.1.3（L279）規定 `POST /auth/login` 須回傳 `{ role }` 並設定 cookie，暴露了持久結構卻仍缺 `role`。
  - 同時，3.1.3（L281）規定 `GET /auth/me` 回傳 `{ accountId, email, role, merchantId }`，但 `Actor` 不含 `email`（L185），圖 3.1-A 中的 `AuthController` 也未依賴 `AccountService`，導致取得 `email` 的設計路徑缺失。
- **建議怎麼改**：
  - 將 `LoginService` 調整為完整的 `AuthService`，統一承接 `AuthController` 的四個操作：`requestCode`、`login`（回傳明確值物件 `LoginResult { sessionId, expiresAt, role }`）、`logout(sessionId)`、`getProfile(accountId)`，將 `SessionStore` 與 `AccountService` 的協作隱藏在服務層之後。
- **改了之後的代價**：
  - `AuthService.logout` 與 `getProfile` 在 MVP 階段僅是薄轉發方法，略微增加一層間接呼叫；換來的是 Controller 只依賴單一門面服務、邊界清楚一致。

---

### P8：`MenuService` 承載三類角色邏輯導致內聚偏低，與四個細切 Controller 粒度失衡
- **位置**：3.2.1（四個 Controller 與 `MenuService`、圖 3.2-A，[mvp/SDS.md:322-329](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L322-L329)、[L346-371](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L346-L371)、[L401-406](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L401-L406)）
- **依據的原則**：內聚、SRP（單一職責原則）、ISP（介面隔離原則）、KISS
- **問題**：
  - 3.2.1 把 HTTP 端點細切成四個極小的 Controller（每個僅 2～3 個方法，例如 `MerchantSelfController` 僅有 `me` 與 `setAccepting`），但後方卻全部指向同一個 `MenuService`。
  - `MenuService` 同時承載三種不同角色與變更軸：(1) 管理員建立／編輯商家；(2) 商家切換接單開關與管理商品／可用量；(3) 公開端查詢商家清單與上架菜單，並同時依賴 `MerchantRepository` 與 `ProductRepository`。每個 Controller 都暴露在不相干的方法介面下（違反 ISP），且圖 3.2-A 中 `MenuService` 甚至漏列了 `MerchantSelfController.me` 與 `ProductController.list` 對應的方法（L351、L355 對照 L363-371）。
- **建議怎麼改**：
  - 依領域聚合將 `MenuService` 拆分為兩個高內聚服務：`MerchantService`（商家資料管理、接單開關、商家清單，僅依賴 `MerchantRepository`）與 `ProductService`（商品維護與列表，僅依賴 `ProductRepository`），公開菜單組合查詢可設小型的 `PublicMenuQuery` 或由 `PublicMenuController` 組合。
  - 若為追求 KISS 減少過多兩方法 Controller，可將同屬商家角色 `/merchant/*` 的 `MerchantSelfController` 與 `ProductController` 合併為單一 `MerchantMenuController`，讓入口與服務粒度對齊。
- **改了之後的代價**：
  - Service 數量由 1 個增為 2～3 個，模組註冊與檔案數略增；在 MVP 階段 CRUD 邏輯尚不複雜時，拆分效益較偏結構清晰而非立即減少複雜度。

---

### P9：`ReserveResult` 以扁平可選欄位混合成敗狀態，且 `reserveForOrder` 合併明細順序與快照契約模糊
- **位置**：3.2.1（`StockReservation`、`ReserveResult`、圖 3.2-A，[mvp/SDS.md:377-388](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L377-L388)）、3.2.2（送單時保留與加回，[L417-426](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L417-L426)、[L430](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L430)）、3.3.2（送單步驟 4 與狀態操作步驟 4，[L659](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L659)、[L671](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L671)）
- **依據的原則**：資訊隱藏、內聚、耦合（契約明確性）
- **問題**：
  - 圖 3.2-A 的 `ReserveResult` 把成功欄位（`merchantName`、`items`）與失敗欄位（`code`、`products`）平鋪在同一物件中，而 3.2.2（L423-425）不同失敗碼對應的 `products` 結構並不相同（`MERCHANT_NOT_ACCEPTING` 無商品、`PRICE_CHANGED` 帶最新名稱與單價、`INSUFFICIENT_STOCK` 帶可用量），使非法狀態可被表達，呼叫端也只能靠慣例解讀欄位。
  - 其次，依 [mvp/需求.md:67](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/需求.md#L67)（FR-009）與 [L74](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/需求.md#L74)（FR-011），同一訂單允許對同一商品建立多筆不同備註的明細。3.2.2 步驟 2（L420）先合併同一商品數量，步驟 4 才比對 `expectedName`／`expectedUnitPrice`——若同一商品的兩筆明細帶有不同預期單價，先合併會造成漏檢；且步驟 5 回傳合併後的 `items` 快照，強迫 `OrderService`（L659）必須隱性知道其為去重清單並自行反查組裝回未合併的 `order_items`。同理，`releaseForOrder`（L430）接收未合併的 `order_items` 明細時未明言先合併同商品數量，可能對同一商品列重複執行 `UPDATE`。
- **建議怎麼改**：
  - 將 `ReserveResult` 明確定義為判別聯集：`{ ok: true, merchantName, snapshotsByProductId }`（以 `productId` 索引，明確表達與原始明細為查表關係）或依失敗原因分型的聯集（`MERCHANT_NOT_ACCEPTING`、`PRODUCT_UNAVAILABLE`、`PRICE_CHANGED`、`INSUFFICIENT_STOCK` 各帶專屬 payload）。
  - 在 `StockReservation` 中：名稱／單價比對針對原始每筆明細檢查，數量合併僅用於庫存檢查與扣減；並在 `releaseForOrder` 重用同一套合併邏輯再依序更新。
- **改了之後的代價**：
  - 型別宣告與 `OrderService` 端的分支映射略為冗長，但能靠 TypeScript 窮舉檢查防漏處理失敗碼，也消除跨元件對「回傳陣列是否與輸入等長」的隱性假設。

---

### P10：`MerchantOrderController` 以萬用路徑 `:action` 承載六種異質操作，違反 ISP 且削弱驗證邊界
- **位置**：3.3.1（`MerchantOrderController`、圖 3.3-A，[mvp/SDS.md:487-488](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L487-L488)、[L527-530](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L527-L530)）、3.3.3（[L686](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L686)）
- **依據的原則**：ISP（介面隔離原則）、SRP、KISS
- **問題**：
  - `POST /merchant/orders/:id/:action` 把 6 個輸入結構截然不同的操作壓進同一個 `act(actor, id, action, body)` 方法：`accept`／`ready`／`uncollected` 無 body、`reject`／`cancel` 需要 `{ reason }`、`complete` 需要 `{ pickupCode }`。
  - 這會讓 NestJS 的宣告式 DTO 驗證難以套用，只能在 Controller 內手寫 `switch (action)` 動態驗證 body，且未定義傳入未知 `:action` 時應回傳 400 或 404；對比 `StudentOrderController` 使用明確路由 `POST /orders/:id/cancel`（L487），設計風格不一致。
- **建議怎麼改**：
  - 維持 DD-1 中 `OrderService` 只公開 `submitOrder` 與 `applyCommand` 兩個寫入方法，但在 `MerchantOrderController` 層展開為 6 個具名端點（`/accept`、`/reject`、`/cancel`、`/ready`、`/complete`、`/uncollected`），各自綁定專屬窄 DTO 後轉成強型別 `OrderCommand` 交給 `OrderService.applyCommand`。
- **改了之後的代價**：
  - `MerchantOrderController` 由 2 個方法增為 7 個短方法，路由樣板碼變多，但每個端點的輸入規格、驗證與 OpenAPI／文件描述都更清楚，且未違反 DD-1。

---

### P11：跨元件 Repository 交易參數慣例不一致，且存在未使用參數與過薄包裝
- **位置**：3.1.1（`AccountService.createAccount(actor, input)`、圖 3.1-A，[mvp/SDS.md:215-219](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L215-L219)）、3.2.1（`MerchantAdminController`、`MerchantRepository`、`ProductRepository`、圖 3.2-A，[L346-349](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L346-L349)、[L389-399](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L389-L399)）、3.3.1（`PickupCodeGenerator`、圖 3.3-A，[L491](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L491)、[L543-545](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L543-L545)）
- **依據的原則**：YAGNI／KISS、DIP、資訊隱藏
- **問題**：
  - **未使用的 `actor` 參數（YAGNI）**：`AccountService.createAccount(actor, input)`（L219）及管理員端方法傳入了 `actor`，但管理員權限已由 `@Roles('ADMIN')` 驗證，且 MVP 不做操作紀錄（[mvp/需求.md:30](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/需求.md#L30)），`accounts`／`merchants` 表亦無建立者欄位，傳入未用參數徒增耦合。
  - **Repository 的 `tx` 參數不一致**：`MerchantRepository.findById(tx, id)` 強制要求傳入 `tx`（L390），但 `insert`/`update` 不帶 `tx`，導致 `MenuService.getMenu` 等唯讀流程無法直接重用 `findById`（除非強開交易或傳空值）；且各 Repository 在類別圖中省略了多數查詢方法，難以確認讀寫是否共用連線慣例。
  - **過薄具象類別（KISS vs DIP）**：`PickupCodeGenerator`（L543-545）僅有單一方法 `generate() string` 且非 `<<interface>>`——若要供單元測試注入固定碼應抽為介面（比照 `Clock`），否則只是為單行 `crypto.randomInt` 多包一層 DI 類別（而 `LoginService` 的 6 位數驗證碼卻是直接內聯，兩處標準不一）。
- **建議怎麼改**：
  - 移除 `AccountService.createAccount` 等未使用的 `actor` 參數，待日後導入稽核紀錄時再加入。
  - 統一所有 Repository 的連線參數慣例（例如查詢／寫入皆接受選填 `tx?: Tx`，預設使用連線池；或在 2.2 定義統一的 `QueryRunner` 介面）。
  - 釐清 `PickupCodeGenerator` 定位：若單測需固定取餐碼，將其改為 `<<interface>>`（或與登入驗證碼共用 `NumericCodeGenerator` 介面）；若僅靠整合測試檢查 4 位數格式，直接以純函式實作即可。
- **改了之後的代價**：
  - `tx?: Tx` 改為選填後，交易內呼叫若漏傳 `tx` 會退回連線池執行（可透過專用的交易版 Repository 或程式碼審查防範）；將 `PickupCodeGenerator` 改為純函式會降低單測固定輸出值之彈性，改為介面則多一個 DI token。

---

### P12（待確認）：`LoginService.requestCode` 的資料庫冷卻寫入與外部 `EmailSender` 寄信未明定交易與失敗邊界
- **位置**：2.2（`EmailSender`，[mvp/SDS.md:86](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L86)）、2.3（無背景工作，[L95](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L95)）、3.1.2（`requestCode`，[L262](https://github.com/Himegragi/CampusRestaurantSystem/blob/541c1a0d66de99f84ea86da59d21e4e2cef5043d/mvp/SDS.md#L262)）
- **依據的原則**：耦合（外部 I/O 與交易邊界分離）、內聚、KISS
- **缺少的資訊（為何標「待確認」）**：
  - SDS 未說明 `requestCode` 的 `INSERT … ON CONFLICT` 與 `EmailSender.send` 是在同一個資料庫交易內執行，或是在資料庫寫入提交之後再寄信；也未定義當 `EmailSender.send` 失敗（例如 SMTP 逾時或連線中斷）時，舊驗證碼與 60 秒冷卻狀態應如何處理。
- **問題**：
  - 若將 `EmailSender.send` 包在資料庫交易內，外部 SMTP I/O 延遲會長時間佔用 PostgreSQL 連線與 `login_codes` 列鎖（高耦合且易拖垮連線池）。
  - 若先提交資料庫再寄信，一旦寄信失敗，舊驗證碼已被覆寫作廢，且 `sent_at` 已更新導致使用者在接下來 60 秒內重試全數收到 429 `RESEND_TOO_SOON`（雖受決議 M-03 限制不得取消 60 秒冷卻，但需釐清寄信失敗是否應算一次成功寄送）。
- **建議怎麼改**：
  - 確認不把 `EmailSender.send` 放進資料庫交易內，並在 3.1.2 明定失敗處理策略：例如「先提交寫入以原子佔位，若 `EmailSender.send` 拋錯則記錄錯誤（不含驗證碼）並回傳 503，且視需求決定是否執行補償刪除或明確接受 60 秒冷卻」。
- **改了之後的代價**：
  - 若接受失敗仍冷卻（最符合 KISS），極端情況下使用者遇 SMTP 瞬斷須等 60 秒才能重寄；若加入補償邏輯（失敗時還原或清除 `sent_at`），則程式碼略增且在極端時序下無法恢復已被覆寫的舊碼。
