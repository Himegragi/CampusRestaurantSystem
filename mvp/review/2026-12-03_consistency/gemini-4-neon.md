Antigravity（Gemini 4 Neon）
f5c835900fa7a0abd22043a0d197fdc475ade341

# PR #13 第二輪一致性審查報告

- 審查對象：`mvp/SDS.md`（對照 `mvp/需求.md`、`mvp/審查紀錄.md` P5–P21 與 R1–R3）
- 比對範圍：`git diff 775a7c3...f5c8359`（區分 PR #13 **新增問題**與 `775a7c3` **既有問題**）
- 審查依據：`mvp/審查.md`「一致性審查」三項準則，只列出有證據且影響實作或驗收的問題

## 總結

| # | 分類 | 來源 | 嚴重度 | 摘要 | 位置 |
| --- | --- | --- | --- | --- | --- |
| I1 | 圖文一致 | 新增（P20） | 高 | `LoginService.checkCode` 在圖 3.1-A 回傳 `boolean`，無法表達 3.1.2 規定的三分支語意 | `mvp/SDS.md:220, 281-286` |
| I2 | 自動重送／一致性 | 新增（R3、P11） | 高 | 重整自動重送在初次未送達或 5xx 回滾時會未經確認建新單（201）；未定義逾時／5xx 後購物車是否解鎖；漏列 `401`／`403` 清除規則與 P11 驗收 | `mvp/SDS.md:695, 150-152, 748` |
| I3 | 圖文／架構一致 | 新增（P10） | 中 | 2.2 禁止 SQL 使用 `now()`，但 `SessionStore` 與 Menu（`products.updated_at`）皆未接入 `Clock` | `mvp/SDS.md:86, 234-238, 284, 290, 354` |
| I4 | 寄信失敗介面 | 新增（P9） | 中 | 3.1.2 要求 503 後「前端顯示倒數」，但 3.1.3 的 503／429 錯誤回應與 `LoginCodeRepository.issue` 均未提供剩餘秒數 | `mvp/SDS.md:223, 280, 298` |
| I5 | 圖文一致 | 既有（P14、P15 漏補） | 中 | 圖 3.2-A `MerchantRepository` 缺列表查詢；圖 3.3-A `OrderRepository` 缺全部查詢、明細讀取與 P14 商家無取餐碼查詢方法 | `mvp/SDS.md:389, 415-420, 564-566, 576-581, 704, 709` |
| I6 | 圖文一致 | 既有 | 低 | 圖 3.1-A `LoginService.login` 回傳 `Session`（同 `SessionStore.create`），但 `POST /auth/login` 回應需 `role` | `mvp/SDS.md:194, 208, 218, 235, 299` |
| I7 | 需求對應／驗收 | 既有 | 低 | NFR-001 要求「備註、商品名稱與原因」皆以純文字顯示，但 SDS 僅於 3.2.4 涵蓋商品名稱，3.3.4 與 3.1.6／3.3.6 漏列備註與原因的防護及驗收 | `mvp/需求.md:103`；`mvp/SDS.md:332, 488, 723-728` |

---

## 問題明細

### I1（新增｜P20 引入）：`LoginService.checkCode` 圖文回傳型別與三分支流程矛盾

- **位置與證據**：
  - `mvp/SDS.md:220`（圖 3.1-A）：`-checkCode(row, codeHash, now) boolean`
  - `mvp/SDS.md:281-286`（3.1.2 流程）：`login` 鎖列後有三種行為完全不同的分支：
    1. 沒有驗證碼、已使用、已過期，或錯誤次數已達 5 次 → **不**增加 `failed_attempts`，直接回傳 `CODE_INVALID`；
    2. 雜湊不符 → `failed_attempts` 加 1，以 `commit: true` 結束交易，再回傳 `CODE_INVALID`；
    3. 雜湊相符 → 寫入 `used_at`、找或建帳號、建立 Session。
    本文第 286 行明寫：「上述哪一種情況，由純函式 `checkCode(row, codeHash, now)` 判斷，單元測試不需資料庫。」
  - `mvp/SDS.md:330`（3.1.6）：單元測試需驗證「逾期、已作廢、錯 5 次」。
  - `mvp/審查紀錄.md:44`（P20）：本輪 PR 新增。
- **影響**：`boolean` 只有兩種值，無法區分分支 1（不可呼叫 `recordFailure`）與分支 2（必須呼叫 `recordFailure` 並提交）。若依圖實作，不是會在逾期／已使用／已達 5 次時誤增錯次，就是必須把分支 1 的檢查塞回 `login`，使 `checkCode` 無法如 3.1.6 所要求獨立承擔單元測試。另圖上標示為私有方法 `-checkCode`，也與「獨立純函式可直接單元測試」不符。
- **建議**：
  1. 將 `checkCode` 回傳型別改為三態列舉（例如 `CodeCheckResult`：`OK`／`MISMATCH`／`INVALID`），並在圖 3.1-A 改為可被測試呼叫的純函式（例如比照 `OrderStateMachine` 或改為 `+`）。
  2. 同步將圖 3.1-A 第 224 行 `lockByEmail(tx, email)` 的回傳型別標註為可空（例如 `OptionalLoginCode`，比照圖 3.3-A 的 `OptionalOrderStatus`），以呼應第 282 行「沒有驗證碼」情境。

---

### I2（新增｜R3、P11 引入）：重新整理自動重送會在初次未建單時誤成立新訂單，且逾時後購物車鎖定與 `401` 清除規則缺漏

- **位置與證據**：
  - `mvp/SDS.md:695`（3.3.2）：「送出期間按鈕停用，購物車不能修改。逾時、斷線或 5xx 時保留識別，重試沿用同一個識別與內容；重新整理時如果目前帳號有結果未確認的送單，而且保存未滿 10 分鐘，就自動用同一個識別重送一次，取得確定的結果；超過 10 分鐘就不重送，清除識別並提示到『我的訂單』確認。收到 201 或 200 時清除識別並清空購物車；收到 400 或 409 時只清除識別」。
  - `mvp/SDS.md:150-152`（2.4 DD-4）：「失敗的送單不存進資料庫…重送時會重新檢查，有可能這次就成功；用同一個識別送出不同內容，仍然回傳原訂單，不會報錯」。
  - `mvp/SDS.md:284, 304`（3.1.2、3.1.3）：Session 24 小時到期，過期請求回傳 `401 UNAUTHENTICATED`。
  - `mvp/SDS.md:748`（3.3.6 FR-015）：僅列「訂單成立後丟棄回應，重新整理頁面，仍只有一張訂單」，未驗收 P11 的帳號隔離、登出清除與逾 10 分鐘不重送。
  - `mvp/審查紀錄.md:35, 48`（P11、R3）：本輪 PR 新增。
- **影響**：
  1. **非預期建單（201）**：因 DD-4 不記錄失敗送單，`POST /orders` 是會扣庫存與建單的寫入操作而非查詢。若初次送單因斷線未送出或伺服器 5xx 回滾而**尚未建單**，學生看到錯誤後放棄點餐，只要在 10 分鐘內重新整理（或重新打開網站），前端便會未經學生操作自動送出 `POST /orders` 並成立新訂單（201）；且若重整發生在非購物車頁而收到 409，規格未交代錯誤與價格再確認如何呈現。
  2. **逾時／斷線／5xx 後的購物車狀態未定義**：第 695 行只規定「送出期間」不可改購物車。若逾時／5xx 回應結束後解鎖購物車，學生修改內容後再送或重整，會出現「重整送出舊內容並清空新購物車」或「拿舊識別送新內容，卻因 DD-4 不比對內容而靜默回傳舊訂單」的錯亂；若持續鎖定購物車，遇持續 5xx 或學生想放棄時又無解鎖出口，會被卡住 10 分鐘。
  3. **`401`／`403` 未清除待確認送單**：第 695 行只列出 201、200、400、409、登出與逾 10 分鐘會清除。若學生在結帳頁時 Session 剛好滿 24 小時到期，送單收到 `401 UNAUTHENTICATED`（伺服器未建單，學生也沒按登出），10 分鐘內重新登入同一帳號後載入頁面，會立即自動把舊單送出。
- **建議**：
  1. 在 `mvp/SDS.md:695` 明確將 `401`、`403`（及所有明確未建單的 4xx）歸入「只清除識別（不清空購物車）」。
  2. 明確規定：存在未確認送單期間購物車維持鎖定，並在畫面上提供「重試同一筆送單」與「放棄重試（清除識別，並提示先到『我的訂單』確認）」操作；重新整理時若未新增唯讀查詢端點，建議改為**顯示待確認送單提示條由學生點擊重試**（仍沿用同一個 `Idempotency-Key` 與保存內容，不自動發起會建單的 `POST /orders`），或僅在後端提供依 `submission_key` 的唯讀查詢確認是否已建單，避免將「失敗未建單」在重整時靜默變成 201 新單（若維持自動重送，至少必須明定觸發頁面、409 顯示方式及接受此風險）。
  3. 在 `mvp/SDS.md:748`（3.3.6 FR-015）補上 P11 的驗收項目：換帳號登入不重送前人未確認送單、登出後清除、超過 10 分鐘不重送。

---

### I3（新增｜P10 引入）：2.2 規定時間一律由 `Clock` 傳入，但 `SessionStore` 與 Menu（`products.updated_at`）皆未接入 `Clock`

- **位置與證據**：
  - `mvp/SDS.md:86`（2.2 共用基礎設施）：「`Clock`：`now()` 取得伺服器時間（`Asia/Taipei`，DR-002）；測試時換成固定時間。**SQL 不直接用 `now()`，時間一律由 `Clock` 傳入**｜使用者：`Identity、Orders`」。
  - `mvp/SDS.md:194, 234-238, 262-273, 284, 290`（3.1 Identity）：`sessions` 有 `expires_at`；3.1.2 要求 `create` 設為「24 小時後到期」、`resolve` 查詢「尚未到期的 Session」；但圖 3.1-A 的 `SessionStore` 既未依賴 `Clock`，`create(tx, accountId)` 與 `resolve(sessionId)` 亦無 `now` 參數。
  - `mvp/SDS.md:354, 383-428`（3.2 Menu）：`products` 表有 `updated_at`，但 2.2 的 `Clock` 使用者不含 `Menu`，圖 3.2-A 的 `MenuService`、`StockReservation`、`ProductRepository` 也完全沒有 `Clock` 或 `now` 參數。
  - `mvp/審查紀錄.md:34`（P10）：本輪 PR 新增 2.2 全域規則。
- **影響**：依圖 3.1-A 與 3.2-A 實作時，`SessionStore` 與 `ProductRepository` 沒有管道取得 `Clock.now()`，要麼違反 2.2 在 SQL 直接寫 `now()`（使 24 小時 Session 到期無法以固定 `Clock` 測試），要麼實作簽章與 SDS 類別圖脫節。
- **建議**：
  1. 圖 3.1-A 補上 `SessionStore --> Clock`（或於 `create(tx, accountId, now)`、`resolve(sessionId, now)` 傳入 `now`）。
  2. 對 `products.updated_at` 二選一：`mvp/需求.md` 未要求商品更新時間，若不需此欄位可從 `mvp/SDS.md:354` 移除；若保留，則於 `mvp/SDS.md:86` 將 `Clock` 使用者補上 `Menu`，並在圖 3.2-A 補上 `Clock` 依賴或 `now` 參數。

---

### I4（新增｜P9 引入）：寄信失敗（503）與重寄過快（429）要求前端顯示倒數，但 API 與 Repository 未回傳剩餘秒數

- **位置與證據**：
  - `mvp/SDS.md:280`（3.1.2）：「寄信失敗就回傳 503 `EMAIL_SEND_FAILED`，不還原寫入（舊碼已作廢），60 秒後才能重寄，**前端顯示倒數**。」
  - `mvp/SDS.md:89, 298`（2.2、3.1.3）：`POST /auth/code` 錯誤回應僅列 `429 RESEND_TOO_SOON`、`503 EMAIL_SEND_FAILED`，未定義 `details.retryAfterSeconds`（或 `Retry-After` 標頭）。
  - `mvp/SDS.md:223`（圖 3.1-A）：`LoginCodeRepository.issue(email, codeHash, now)` 只回傳 `boolean`，被 60 秒條件擋下時未回傳原本的 `sent_at`。
  - `mvp/審查紀錄.md:33`（P9）：本輪 PR 新增寄信失敗回 503 並顯示倒數。
- **影響**：
  1. 若 `EmailSender.send` 因 SMTP 連線逾時耗時數秒以上才失敗回傳 503，伺服器 `sent_at` 早於前端收到回應的時間，前端寫死倒數 60 秒會與伺服器實際解鎖時間不一致；
  2. 使用者在 503 或 202 後重新整理頁面，或提早重試拿到 `429 RESEND_TOO_SOON` 時，因回應沒有剩餘秒數，前端無法顯示正確倒數。
  （另：`mvp/SDS.md:313` 3.1.4 寫「`requestCode` 的回應（202 或 429）與信箱是否已有帳號無關」，建議順手補上 503 以與 3.1.2、3.1.3 一致。）
- **建議**：在 `mvp/SDS.md:298`（3.1.3）明定 `429 RESEND_TOO_SOON` 與 `503 EMAIL_SEND_FAILED` 的 `details` 包含 `retryAfterSeconds`（或回傳 `Retry-After` 標頭，依伺服器 `Clock.now()` 與 `sent_at` 計算）；將圖 3.1-A `LoginCodeRepository.issue` 回傳改為含剩餘／寄出時間的結構（如 `{ issued: true } | { issued: false, sentAt }`）。

---

### I5（既有，P14／P15 漏補）：圖 3.2-A `MerchantRepository` 缺列表方法；圖 3.3-A `OrderRepository` 缺全部查詢、明細讀取與 P14 商家隔離查詢方法

- **位置與證據**：
  - `mvp/SDS.md:389, 415-420, 464`（圖 3.2-A、3.2.2）：`MenuService` 有 `+listMerchants() MerchantSummary[]`，且只依賴 `MerchantRepository`、`ProductRepository`，但 `MerchantRepository` 僅有 `findById`、`lockShared`、`insert`、`update`，缺少取得全部商家的方法。
  - `mvp/SDS.md:564-566, 576-581, 704, 709, 721`（圖 3.3-A、3.3.2、3.3.3）：
    1. `OrderService` 有 `listForStudent`、`getForStudent`、`listForMerchant`，且 P14（第 709 行）特別規定「商家查詢的 SQL 不選取 `pickup_code` 與 `student_id`」，但 `OrderRepository` 只有 `findByKey`、`lockOwned`、`insert`、`updateStatus`，完全缺少查詢方法，P14 的 SQL 隔離邊界在類別圖中不存在。
    2. 第 704 行（`applyCommand` 步驟 4）要求在 `releasesStock` 為真時「讀取明細」，且每次狀態操作都要回傳含 `items` 的 `OrderView`／`MerchantOrderView`（第 721 行），但 `OrderRepository` 未列讀取明細的方法，`updateStatus` 亦回傳 `void`，未明示 `lockOwned` 是否一併載入明細。
  - `mvp/審查紀錄.md:38, 39`（P14、P15）：PR #13 在 P15 已替 `ProductRepository` 補上 `listByMerchant`、`insert`，但漏掉這兩個 Repository。
- **影響**：依類別圖實作時直接缺方法；尤其圖 3.3-A 缺少獨立的商家列表查詢方法時，實作者容易讓商家查詢共用回傳完整 `Order` 的查詢函式，破壞 P14 在 SQL 層杜絕外洩 `pickup_code` 與 `student_id` 的防線（FR-019、NFR-007）。
- **建議**：
  1. 圖 3.2-A `MerchantRepository` 補上 `+listAll() Merchant[]`。
  2. 圖 3.3-A `OrderRepository` 補上 `+listByStudent(studentId, page) Order[]`、`+findByStudent(studentId, id) Order`、`+listForMerchant(merchantId, statuses) MerchantOrderView[]`（顯式區隔 P14 不選取取餐碼與學生編號的查詢），並於 3.3.2 或圖 3.3-A 明確說明 `lockOwned` 回傳含明細的 `Order`（或補 `+findItems(tx, orderId) OrderItem[]`）。

---

### I6（既有）：圖 3.1-A `LoginService.login` 回傳 `Session`，與 `POST /auth/login` 回傳 `{ role }` 不一致

- **位置與證據**：
  - `mvp/SDS.md:194`：`sessions` 資料表僅有 `id`、`account_id`、`expires_at`。
  - `mvp/SDS.md:208, 218, 235`（圖 3.1-A）：`SessionStore.create(tx, accountId)` 回傳 `Session`，`LoginService.login(email, code)` 亦回傳 `Session`，而 `AuthController.login(body)` 回傳 `LoginResult`。
  - `mvp/SDS.md:299`（3.1.3）：`POST /auth/login` 輸出為 `200 { role }，並設定 cookie`。
- **影響**：若 `Session` 只對應 `sessions` 資料表，`AuthController.login` 拿到 `Session` 後沒有 `role` 可回應，會被迫在交易外再查一次 `AccountService.getProfile`，或把不屬於 Session 資料表的 `role` 混入 `Session` 型別。
- **建議**：將圖 3.1-A 第 218 行 `LoginService.login(email, code)` 回傳型別改為含 `session` 與 `role` 的結果型別（例如 `LoginResult`），與 `SessionStore.create` 回傳的 `Session` 區分。

---

### I7（既有）：NFR-001「備註與原因以純文字顯示」缺少 Orders 元件安全設計與驗收對應

- **位置與證據**：
  - `mvp/需求.md:103`（NFR-001）：「備註、商品名稱與原因都以純文字顯示」。
  - `mvp/SDS.md:488`（3.2.4）：僅規範「前端以純文字顯示商品名稱，不使用 `dangerouslySetInnerHTML`（NFR-001）」。
  - `mvp/SDS.md:723-728`（3.3.4 Orders 元件安全設計）與 `mvp/SDS.md:332, 740-757`（3.1.6、3.3.6 需求對應）：皆未提及 `order_items.note`（備註）與 `orders.cancel_reason`（取消／拒單原因）須以純文字顯示，也未列入 NFR-001 驗收方式（3.1.6 第 332 行僅檢查 cookie 屬性與日誌無驗證碼）。
- **影響**：若照 3.1.6／3.3.6 驗收清單執行，會漏測備註與取消／拒單原因的純文字渲染（XSS 防護），無法完整滿足 NFR-001。
- **建議**：在 `mvp/SDS.md:723-728`（3.3.4）補上一條「前端以純文字顯示訂單備註與取消／拒單原因，不使用 `dangerouslySetInnerHTML`（NFR-001）」，並在 `mvp/SDS.md:332`（或 3.3.6）補上對應的純文字渲染驗證。

---

## 已確認一致的重點項目（無問題）

1. **需求 §2「不做」範圍**：逐項核對 `mvp/需求.md:20-34`，SDS 均未納入延後功能。R1 的「送單日誌」（`mvp/SDS.md:697`）屬後端運作日誌而非 FR-026 管理後台操作紀錄功能，不違反 §2。
2. **需求數值規則**：驗證碼 6 位／10 分鐘／60 秒重寄／錯 5 次、商家名稱 1–30 字、商品單價 1–9,999 整數、購物車數量 1–20／備註 0–100 字、原因 1–100 字、取餐碼 4 位數字、自動更新 ≤ 10 秒（5 秒輪詢）、瀏覽器寬度 360／1024 px 與時區 `Asia/Taipei`，與 `mvp/需求.md` 全數一致。
3. **其餘 P5–P21 與 R1–R2 審查決議**：
   - P5（`available` DB 只設 `CHECK >= 0`、商家輸入上限 9,999）、P6（`normalizeEmail` 全入口共用）、P7（開交易前格式檢查與 `change` 帶 `cancelled_by`）、P8（`Db.transaction` 以 `{ commit, value }` 控管提交／回滾）、P12／P13（拒絕拆分維持 KISS）、P16（`ReserveOk`／`ReserveRejected` 與加回先按商品加總）、P17（圖 2-A 虛線標示 `accounts.merchant_id` 外鍵與建表順序）、P18（`usePolling` 防重疊與亂序）、P19（`Actor` 依角色分型與 `lockOwned` 收 `owner`）、P21（移除 `createAccount` 的 `actor` 與統一 `Tx` 首參數慣例）、R1（成功與失敗送單均寫日誌且不記取餐碼與信箱）、R2（`merchants` `FOR SHARE` 鎖與暫停接單先後判定，鎖序先商家後商品無死結），均與文件、圖表（含圖 2-A、3.3-B、3.3-C）一致。
   - **寄信失敗（P9）核心流程**：寫入後寄信、失敗回 503 且不還原（舊碼作廢）、60 秒內重寄回 429，邏輯與決議 M-03、3.1.6 測試一致，僅剩 I4 的倒數秒數介面缺漏。
   - **狀態轉換表與狀態圖**：`mvp/需求.md:82-87`、`mvp/SDS.md:531-539`、圖 3.3-B（`mvp/SDS.md:620-639`）與 `mvp/orders/order-state-machine.ts` 完全一致。
