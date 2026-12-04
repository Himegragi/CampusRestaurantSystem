工具與模型：Claude Code（Claude Opus 5.5）
審查時的 commit：f5c8359（分支 docs/mvp-baseline）

# MVP SDS 一致性審查

依 `mvp/審查.md`「一致性審查」的 prompt，對照 `mvp/需求.md` 檢查 `mvp/SDS.md`，沒有修改需求與 SDS。只列出會造成錯誤實作或無法驗收的問題，依嚴重程度排序。

## 結論

- 檢查 1（每條規則都有負責的設計、數值一致）：數值全部一致；有 3 則缺少負責的設計（C1、C2、C5），另有 1 則前端顯示文字沒有對應（C7）。
- 檢查 2（沒有加入 §2「不做」的功能）：**沒有問題**。
- 檢查 3（圖與本文一致）：有 2 則不一致（C4、C6），另有 1 則本文缺少限制，可能讓資料表出現錯誤資料（C3）。

## 問題

### C1 管理員與驗收者讀不到完整商家資料（中）

- **位置**：3.2.3 介面表。
- **依據**：FR-004 驗收「建立後讀到的資料正確」；需求 §3 管理員「看得到全部商家資料」。
- **問題**：`POST /admin/merchants` 只回傳 `{ merchantId }`；`GET /merchants` 只列出 `id, name, location, accepting`；`GET /merchants/:id/menu` 寫「商家資料」，但沒有列出欄位。沒有任何介面明確回傳 `pickupInstructions`。管理員要編輯商家前，也拿不到目前的取餐說明。
- **影響**：實作者如果讓菜單只回傳名稱，FR-004 的取餐說明就無法驗收，管理員編輯畫面也無法預先帶入原值。
- **建議**：把 `GET /merchants/:id/menu` 的輸出寫成 `{ id, name, location, pickupInstructions, accepting, products: [...] }`；或另外新增 `GET /admin/merchants`，回傳全部欄位。

### C2 輪詢請求沒有逾時，斷線時畫面繼續顯示舊狀態（中）

- **位置**：3.3.2「查詢與自動更新」（`usePolling`）；2.2「前端畫面狀態」。
- **依據**：FR-023（10 秒內顯示最新狀態）；NFR-006（斷線時要明確告知）。
- **問題**：`usePolling` 規定「上一個請求還沒回來就跳過這一次」，但沒有設定請求逾時。瀏覽器的 `fetch` 本身沒有短逾時，請求卡住時，之後每一次輪詢都會被跳過，畫面停在舊狀態。2.2 的斷線提示只寫在「操作」上，輪詢失敗時要不要提示，沒有寫。
- **影響**：網路品質不好時，頁面可能幾分鐘都不更新，也不顯示斷線提示，FR-023 與 NFR-006 都不成立，使用者還會把舊狀態當成目前狀態。
- **建議**：每次輪詢設定逾時（例如 8 秒，用 `AbortController` 中止），逾時也算失敗；連續失敗時顯示「連線中斷，狀態可能不是最新」，恢復後自動消失。

### C3 管理員帳號可以帶 `merchantId`，佔走商家唯一的帳號名額（中）

- **位置**：3.1.2「建立帳號」；3.1.1 `accounts` 資料表。
- **依據**：FR-002「管理員建立商家帳號（一個商家只有一個）」；`Actor` 規定只有 `MerchantActor` 有 `merchantId`。
- **問題**：本文只寫「建立 `MERCHANT` 時必須帶 `merchantId`」，沒有寫 `ADMIN` 不得帶 `merchantId`。`accounts.merchant_id` 只有唯一限制，沒有和 `role` 一起檢查。
- **影響**：管理員帳號如果帶了某商家的編號，就會佔走 `merchant_id` 的唯一限制。MVP 不能刪除或停用帳號，這個商家之後建立商家帳號時永遠得到 `MERCHANT_HAS_ACCOUNT`，FR-002 的驗收也無法完成。
- **建議**：`role = ADMIN` 時帶了 `merchantId` 就回傳 400；資料表加上 `CHECK ((role = 'MERCHANT') = (merchant_id IS NOT NULL))`，同時擋住沒有商家的商家帳號。

### C4 「SQL 不直接用 `now()`」與 `SessionStore`、`products.updated_at` 不一致（低）

- **位置**：2.2 `Clock`；圖 3.1-A；3.2.1 `products` 資料表。
- **依據**：2.2 規定「SQL 不直接用 `now()`，時間一律由 `Clock` 傳入」，使用者只有 Identity、Orders。
- **問題**：
  - `SessionStore.create(tx, accountId)` 要寫入 24 小時後的 `expires_at`，`resolve(sessionId)` 要篩選「尚未到期」，但兩個方法都沒有時間參數，圖 3.1-A 也沒有 `SessionStore --> Clock`。
  - `products.updated_at` 要由某人寫入，但 Menu 不是 `Clock` 的使用者，本文也沒有任何地方用到這個欄位。
- **影響**：實作者只能在 SQL 中用 `now()`（違反 2.2），或自行加上依賴（與圖不一致）；Session 到期無法用固定 `Clock` 測試。
- **建議**：圖 3.1-A 加上 `SessionStore --> Clock`，或改成由 `LoginService`、`AuthGuard` 傳入 `now`；刪除 `products.updated_at`（YAGNI），或在 2.2 把 Menu 列為 `Clock` 的使用者。

### C5 NFR-001 的純文字顯示與錯誤訊息，只有一部分有負責的設計（低）

- **位置**：3.2.4、3.3.4；3.1.6 的 NFR-001 對應列。
- **依據**：NFR-001「備註、商品名稱與原因都以純文字顯示；系統運作日誌與錯誤訊息中不得出現驗證碼與取餐碼」。
- **問題**：純文字顯示只寫在 3.2.4 的商品名稱，訂單的 `note` 與 `cancelReason` 沒有寫。日誌已經處理，但錯誤訊息（`VALIDATION_ERROR` 的 `details`、`PICKUP_CODE_MISMATCH`、`CODE_INVALID`）不得回顯輸入值，SDS 沒有寫。NFR-001 的驗證方式也只檢查 cookie 與日誌。
- **影響**：驗證程式庫的預設訊息可能把輸入的驗證碼或取餐碼放進 `details`，驗收時檢查不到。
- **建議**：3.3.4 加一句「備註與原因以純文字顯示」；2.2 錯誤格式加一句「`message`、`details` 不回顯 `code`、`pickupCode` 欄位的值」；NFR-001 驗證方式加上「送出錯誤的驗證碼與取餐碼，回應中沒有輸入值」。

### C6 `OrderRepository` 少了本文用到的方法（低）

- **位置**：圖 3.3-A `OrderRepository`；3.3.2 狀態操作步驟 4、查詢與自動更新。
- **依據**：審查項目 3（圖與本文的方法一致）。
- **問題**：本文用到三種圖上沒有的資料存取：步驟 4「讀取明細並呼叫 `releaseForOrder`」、學生的清單與單筆查詢（分頁、含取餐碼），以及商家清單查詢（「SQL 不選取 `pickup_code` 與 `student_id`」）。圖中只有 `findByKey`、`lockOwned`、`insert`、`updateStatus`。
- **影響**：取餐碼與學生資料不給商家看（FR-019、NFR-007）的保證，SDS 寫在 SQL 層，卻沒有對應的方法。實作者可能共用一個選取全部欄位的查詢，只剩 `MerchantOrderView` 白名單一道防線。
- **建議**：在圖與 3.3.1 加上 `listByStudent(studentId, page)`、`findForStudent(studentId, id)`、`listByMerchant(merchantId, statuses)`（不選取 `pickup_code`、`student_id`）與 `listItems(tx, orderId)`；或說明 `lockOwned` 會連同明細一起回傳。

### C7 FR-005 要求的提示文字沒有對應（低）

- **位置**：2.2 錯誤格式；3.3.3 `POST /orders` 錯誤。
- **依據**：FR-005 驗收「暫停後送單被拒，並顯示『商家目前不接單』」。
- **問題**：SDS 只定義錯誤碼 `MERCHANT_NOT_ACCEPTING`，沒有寫 `message` 或前端要顯示什麼。需求只對這一個錯誤指定了顯示文字。
- **影響**：前端可能顯示其他文字，驗收時無法逐字對上。
- **建議**：在 3.3.3 或 2.2 寫明 `MERCHANT_NOT_ACCEPTING` 的 `message` 為「商家目前不接單」，前端直接顯示 `message`。

## 已檢查、沒有發現問題的部分

- **數值**：驗證碼 6 位數、10 分鐘、60 秒、5 次；商家名稱 1～30 字，位置與取餐說明 0～100 字；商品單價 1～9,999；數量 1～20；備註 0～100 字；原因 1～100 字；取餐碼 4 位數；輪詢 5 秒小於 10 秒，都和需求一致。商品名稱 1～50 字沒有寫在 SDS，但由 `MenuService` 驗證負責，沒有矛盾。可用量上限 9,999 是需求沒有的限制，屬於決議 M-02 交給 AI 的數值，不算衝突。
- **狀態轉換**：3.3.1 轉換表、圖 3.3-B、需求 §5.4 狀態表，以及 `mvp/orders/order-state-machine.ts`，四者的轉換、角色與加回規則一致。
- **並行**：搶最後一份（依編號排序鎖商品）、同一識別同時送出（唯一限制加回滾後再查詢）、接單與取消競爭（鎖住訂單列並比對 `expectedStatus`）、暫停接單與送單競爭（商家列共享鎖），流程與 FR-005、009、015、016、018 一致；鎖的順序是先商家、後商品，或先訂單、後商品，不會形成循環。
- **「不做」項目**：沒有取餐時段、帳號或商家停用、營業區段、自動重置、自動取消、站內通知、管理後台訂單查詢與統計、資料刪除、寄送上限、取餐碼鎖定、付款。送單日誌是系統運作日誌，不是 FR-026 的管理員操作紀錄；`GET /admin/accounts` 屬於帳號建立，兩者都不在 §2「不做」之內。
- **其他圖**：圖 2-A 的依賴方向與 2.1 表一致；圖 3.1-A、3.2-A 的類別與方法，與 3.1.1、3.2.1 的職責表、介面表一致；圖 3.3-C 與送單步驟 1～5 一致。
