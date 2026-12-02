# 3.2 商家與營業元件（Merchant）

> SDS 草稿｜初稿 2026-12-01｜[回 SDS 索引](../SDS.md) · 對應 SAD：[商家與營業模組](../SAD/02_商家與營業_Merchant.md)

```yaml
元件: Merchant
負責人: effwe
風險等級: 中    # 高＝修改需 2 人核准；中＝1 人（見 SDS 索引）
對應需求: [FR-004, FR-005]
不變式:    # 初稿取自 SRS 與決議紀錄，請負責人確認並補齊
  - 同一天的營業區段不重疊、不跨午夜（FR-005）
  - 停用商家時，其全部進行中訂單在同一交易內取消（FR-004、決議 B-03）
```

> 商家停用／恢復的協調服務 MerchantLifecycle（見 SAD 00）併入本節說明。

## 3.2.1 元件設計描述

<!--
要寫：
- 元件職責與邊界：負責什麼、明確不負責什麼
- 上方每條不變式由哪個設計保證（鎖、條件更新、唯一限制、狀態機……）
- 使用的設計模式與理由；擴充性考量（引用設計決策章節）
- 範本其他項目：GUI 見 SAD 12_前端架構；多語系寫「僅繁體中文（SRS §1.2、EI-001）」
來源：../SAD/02_商家與營業_Merchant.md 開頭的職責說明；SAD 00〈Module 分工〉；SAD 10〈UML 領域類別圖〉
-->

本節標〔決定〕的內容，是團隊 2026-12-01 的設計決定，原文記在類別圖的 `%%` 註解。

### 職責與邊界

Merchant 負責商家資料、營業設定與接單資格（SAD 02 開頭）。停用與恢復由應用層的 MerchantLifecycle 協調，它不是業務模組（SAD 00〈圖 0〉說明）。

| 負責 | 出處 |
| --- | --- |
| 查詢、建立、編輯商家基本資料（管理員） | SRS FR-004 |
| 營業設定：每週營業區段、例外休息日、接單開關（商家人員，限所屬商家） | SRS FR-005 |
| 判斷商家可否接單；營業判定集中在本元件 | SAD 02〈商家與營業函式契約〉；SAD 10〈主要資料表與欄位〉 |
| 提供營業區段給 Resources 檢查時段 | SRS FR-006；SAD 05〈時段更新設計〉 |
| 學生的商家清單 `GET /merchants` | SRS EI-001；〔決定〕 |
| 停用與恢復的協調（MerchantLifecycle） | SAD 02〈時段與停用協作〉 |

| 不負責 | 負責者 |
| --- | --- |
| 取餐時段、容量與預訂截止 | Resources（SAD 05） |
| 取消訂單、釋回資源 | Orders 的 `applyOrderCommand`（SAD 06〈自動取消與商家停用協作〉） |
| 商家帳號、Session 與帳號的操作紀錄 | Identity；商家帳號由管理員另外建立，只能隨商家連動停用（SRS FR-002、FR-003） |
| 操作紀錄的保存與查閱 | Audit（SRS FR-026） |
| 彙整下單資格 | Orders；Merchant 只回答商家可否接單（SAD 05〈資源處理矩陣與營業日〉） |

### 內部結構

類別見[圖 3.2-A](#圖-32-a-類別圖)與[圖 3.2-B](#圖-32-b-merchantlifecycle-類別圖)，方法簽章見 3.2.3。

| 類別 | 職責 |
| --- | --- |
| `MerchantAdministration` | 管理畫面用：查詢、建立、編輯商家，讀取與更新營業設定 |
| `BusinessPolicyReader` | Orders 送單時判斷可否接單 |
| `BusinessScheduleReader` | Resources 取得某日的營業區段 |
| `MerchantDirectoryReader` | 學生的商家清單 |
| `MerchantStatusPort` | MerchantLifecycle 讀取、鎖定、變更商家狀態 |
| `MerchantService` | 實作以上五個介面；設定變更經 `AuditAppender` 同交易記錄 |
| `BusinessScheduleRules` | `validateSchedule` 驗證營業設定；`evaluate` 判斷可否接單 |
| `Merchant`（實體） | `name`、`location`、`contact`、`pickupInstructions`、`status`、`acceptingOrders`、`timezone`、`version`；營業設定共用這個 `version`〔決定〕 |
| `BusinessSchedule`、`BusinessSection`（實體） | 區段有 `weekday`（`MON`～`SUN`）、`startMinute`、`endMinute`（當日第幾分鐘，0～1440），整份存在 `weekly_hours` 欄〔決定〕 |
| `ClosedDate`（實體） | 例外休息日 |
| `MerchantStatus`、`UnavailableReason`（列舉） | `ACTIVE`、`DISABLED`；四種不可接單原因見 3.2.2 流程 2〔決定〕 |
| `MerchantLifecycle` | 停用預覽、停用、恢復；持有共同交易 |
| `ConfirmationTokenIssuer` | 簽發、驗證停用確認的 token |
| 外部介面 | Identity `AccountStatusPort`；Orders `ActiveOrderReader`、`OrderCommands`；Audit `AuditAppender`；基礎設施 `DataAccess`、`TransactionContext` |

### 不變式如何保證

| 不變式 | 保證方式 | 出處 |
| --- | --- | --- |
| 同一天的營業區段不重疊、不跨午夜 | 儲存前由 `validateSchedule` 檢查，任一區段不合法就整筆拒絕；更新時鎖商家並重驗 `expectedVersion`，避免並行覆蓋。區段存在單一欄位，不另加資料庫限制〔決定〕 | SRS FR-005；SAD 02〈圖 11〉；SAD 06〈共用鎖順序與競爭處理〉 |
| 停用商家時，其全部進行中訂單在同一交易內取消 | MerchantLifecycle 開啟單一交易，先依全域順序鎖住商家帳號、商家、管理員與學生帳號、全部進行中訂單及資源，再驗 token；之後逐筆以 `applyOrderCommand`（操作者 SYSTEM）取消，只使用已持有的鎖。商家被互斥鎖住期間不會有新訂單成立，全部成功才提交（3.2.2 流程 3） | SRS FR-027；決議 B-03；SAD 02〈時段與停用協作〉 |

### 設計方式與理由

| 設計 | 模式／原則 | 理由 | 出處 |
| --- | --- | --- | --- |
| 依呼叫者分開介面，名稱字尾表示用途（`…Reader` 只讀、`…Port` 交易內寫入） | ISP | Orders 只能讀營業政策；改狀態只有 MerchantLifecycle 能做 | SAD 02〈時段與停用協作〉；〔決定〕 |
| 停用與恢復放在應用層 MerchantLifecycle | Facade | 停用跨 Merchant、Identity、Orders，必須同一交易；放進任一業務模組都會反向依賴，Merchant 也不呼叫 Orders | SAD 00〈圖 0〉說明；SAD 審查紀錄 Q2 |
| 營業規則集中在 `BusinessScheduleRules` | SRP、高內聚 | 送單、商家清單、設定儲存都用同一套規則 | SAD 10〈主要資料表與欄位〉 |
| 依賴介面，不讀寫其他元件的資料表；時間由呼叫端傳入 `serverNow` | DIP | 跨元件只走交易內介面；測試可用固定時間 | SAD 00〈圖 3〉下方規則；候選決策 DD-2、DD-4 |

**擴充性**：新增不可接單的原因，只需加一個列舉值與一項檢查，呼叫端不變；`Merchant.timezone` 已預留給不同時區〔決定〕。

### 其他範本項目

- **GUI**：SRS EI-001 的「商家管理」與「管理後台」畫面。SAD 12 沒有這兩個畫面，依 SRS EI-002 補充如下。每個畫面都要分別呈現載入中、資料為空、載入失敗、網路中斷；操作結果分別呈現成功、失敗、衝突，結果不明時顯示「結果待確認」。

  | 畫面 | 本元件特有的狀態 |
  | --- | --- |
  | 營業設定（商家人員） | 尚未設定任何營業區段時顯示為「資料為空」；`VALIDATION_ERROR` 標出不合法的區段或日期；儲存後顯示目前可否接單與原因 |
  | 商家管理（管理員） | 停用預覽顯示受影響訂單數，確認預設未勾選；`VERSION_CONFLICT` 時顯示最新數量並要求重新確認；停用結果不明時，引導查閱操作紀錄 |

- **多語系**：僅繁體中文（SRS §1.2、EI-001）。

**待同步**：Orders（`ActiveOrderReader`、`lockActiveOrdersForMerchant`，G2）、Identity（`AccountStatusPort`；`createPrivilegedAccount` 先鎖商家，決議 R-09，G3）的類別圖；SAD 圖 3 與 SAD 01、02、05、10、11、12（G6）。

### 圖 3.2-A 類別圖

<!--
圖檔：docs/diagrams/sds-3-2-merchant-class.mmd（待建立）
畫到類別層級：公開類別與方法、內部協作類別、依賴的介面。SAD 10 的圖 4、圖 5 是資料實體，不能直接代替。
HW5 Part B 會把這張圖（文字版）交給 AI 審查。
畫好後，把下方【待填】換成獨立一行的連結：`[圖 3.2-A Merchant 類別圖](../diagrams/sds-3-2-merchant-class.mmd)`
-->

[圖 3.2-A Merchant 類別圖](../diagrams/sds-3-2-merchant-class.mmd)

### 圖 3.2-B MerchantLifecycle 類別圖

[圖 3.2-B MerchantLifecycle 類別圖](../diagrams/sds-3-2-merchantlifecycle-class.mmd)

## 3.2.2 流程與演算法

<!--
要寫：主要流程的循序圖或狀態圖，以及文字說明；必須包含失敗路徑、逾時與並行競爭。
可沿用的圖：圖 11 管理設定的共通更新；§時段與停用協作；Orders §自動取消與商家停用協作（../SAD/02_商家與營業_Merchant.md）
SAD 的圖已抽成 docs/diagrams/*.mmd；本文用獨立一行的連結引用，例如 `[圖 3.x-B 標題](../diagrams/x.mmd)`。
-->

### 流程 1：設定更新

[圖 3.2-C 管理設定的共通更新](../diagrams/merchant-settings-update.mmd)

圖 3.2-C 描述修改既有資料（帶 `expectedVersion`）的共通流程，不含新增。圖中「停用或恢復」的分支不在此處理，接著讀流程 3、4。

- **新增** `createMerchant`：驗證欄位後，在交易內鎖管理員帳號並重驗後寫入。沒有既有資料列，不驗版本；新商家為 `ACTIVE`、暫停接單、`version` 1。商家帳號由管理員之後另外建立（決議 R-09）。
- **修改** `updateMerchant`、`updateBusinessSchedule`：驗證格式與業務條件；停用或恢復改走流程 3、4；在交易內依下表取鎖並重驗操作者，再重驗 `expectedVersion`，儲存設定與操作紀錄後提交；提交成功才更新畫面（SAD 02〈圖 11〉）。

| 操作 | 交易內取鎖與重驗順序 |
| --- | --- |
| `updateBusinessSchedule`（商家人員） | 鎖商家帳號並重驗仍有效 → 鎖商家 → 驗 `expectedVersion` |
| `updateMerchant`（管理員） | 鎖商家 → 鎖管理員帳號並重驗 → 驗 `expectedVersion` |

順序依 SAD 06〈共用鎖順序與競爭處理〉的「商家帳號 → 商家 → 其他帳號」。重驗使用 Identity 的交易內授權介面（3.1）。商家停用先提交時，等待中的設定更新在重驗時被拒，回 `ACCOUNT_DISABLED`，不產生異動（SAD 01〈安全設計〉：停用與寫入競爭由帳號列鎖排序）〔決定〕。

| 情境 | 結果 | 出處 |
| --- | --- | --- |
| 版本不符 | 回滾，回 `VERSION_CONFLICT` | SAD 02〈圖 11〉 |
| 並行更新，或與送單並行 | 設定更新取商家互斥鎖、送單取共享列鎖，彼此序列化 | SAD 06〈共用鎖順序與競爭處理〉 |
| 死鎖等可重試的失敗 | `DataAccess.withTransaction` 最多重試 3 次，仍失敗回 503、`retryable: true`；流程 3、4 相同 | 〔決定〕 |
| 提交結果不明 | 前端先重讀，不假設成功或失敗 | SAD 02〈圖 11〉 |

**營業設定驗證**（`validateSchedule`；SRS FR-005）：

1. `weekday` 只能是 `MON`～`SUN`；例外休息日必須是真實存在的日期。
2. 每個區段 0 ≤ `startMinute` < `endMinute` ≤ 1440；1440（24:00）只能作結束，所以不跨午夜。
3. 同一天的區段依起始排序後，前一段的 `endMinute` ≤ 後一段的 `startMinute`；相鄰區段（11:00–14:00 接 14:00–17:00）可以儲存（決議 R-08）。

任一項不合法，整筆不儲存。

**既有時段**（決議 R-08）：修改營業設定不檢查既有時段。不再完整落在單一營業區段內的時段，不能再供新訂單選用，由 Resources 在列出與保留時以 `getBusinessSections` 檢查；已成立訂單的取餐時間維持原快照（SRS FR-006）。Merchant 因此不必讀取 Resources。

### 流程 2：送單時判斷可否接單

Orders 在送單交易內先取得商家的共享列鎖，之後才取樣 `serverNow`，再以同一個 `tx` 呼叫 `canAcceptOrders`〔決定〕。判斷依據是當時的權威設定，不依前端快取（SRS FR-005「建立訂單時」；SAD 02〈商家與營業函式契約〉）。所以停用或設定更新提交後才開始驗證的送單，會讀到新設定（SRS AC-004）；13:59:59 到達、14:00:00 才取得鎖的送單，以 14:00:00 判斷。

`evaluate` 依序檢查，回傳第一個不通過的原因〔決定〕：

| 順序 | 檢查 | 不通過時 |
| --- | --- | --- |
| 1 | 商家為 `ACTIVE` | `MERCHANT_DISABLED` |
| 2 | 接單開關開啟 | `NOT_ACCEPTING_ORDERS` |
| 3 | 當日（`Asia/Taipei`）不是例外休息日 | `CLOSED_DATE` |
| 4 | 有區段滿足 `startMinute` ≤ m < `endMinute` | `OUTSIDE_BUSINESS_HOURS` |

m 是 `serverNow` 捨去秒數後的分鐘數，等同「起始含、結束不含」：區段 11:00–14:00（660–840）中，13:59:59（839）可接單，14:00:00（840）不可（SRS AC-005）。

### 流程 3：商家停用

[圖 3.2-D 商家停用的預覽與確認](../diagrams/merchant-disable.mmd)

依據 SAD 02〈時段與停用協作〉與 SAD 06〈自動取消與商家停用協作〉。

**預覽** `previewMerchantDisable`（不鎖定、不產生異動）：

1. `getMerchantStatus` 讀商家版本；`listActiveOrderVersions` 取進行中訂單（待商家確認、製作中、可取餐）的 ID／version。
2. `ConfirmationTokenIssuer.issue` 簽發 token：以 HMAC-SHA256 簽章，綁定管理員 ID、merchantId、商家版本、排序後的訂單集合與簽發時間，有效 10 分鐘，不存資料庫〔決定〕。
3. 回傳 `activeOrderCount` 與 token。

**確認** `disableMerchant`：

1. body 必須是 3.2.3 規定的停用格式，`confirmed` 為 true（SRS FR-004：不得預設同意）；否則回 `VALIDATION_ERROR`。
2. 開啟交易，依 SAD 06 的共用鎖順序先取得全部前置鎖（SAD 02〈時段與停用協作〉）：
   1. `lockMerchantAccount`：鎖商家帳號；尚未建立商家帳號時回 false，之後略過帳號連動（決議 R-09）。
   2. `lockMerchantForUpdate`：以互斥鎖鎖商家，取得商家目前的版本。此後不會有新訂單成立，也不會有新的商家帳號建立（建立商家帳號須先鎖商家並確認為 `ACTIVE`，決議 R-09）。若第 1 步回 false，此時再查一次商家帳號；若已存在（停用取鎖前剛建立完成），整筆回滾並重試，因為回頭鎖帳號會違反鎖順序〔決定〕。
   3. `OrderCommands.lockActiveOrdersForMerchant`：依 ID 一起鎖管理員與相關學生帳號，再依序鎖狀態操作結果、全部進行中訂單、時段、商品、按營業日庫存與保留，回傳鎖定後的訂單 ID／version。細節由 Orders 定義（G2）。
3. `verifyActiveAdmin` 重驗管理員仍啟用，否則回 `ACCOUNT_DISABLED`。
4. `verify` 以鎖定後的資料檢查 token 的簽章、期限、管理員、merchantId（須與請求路徑相同）、商家版本與訂單集合；任一不符回 `VERSION_CONFLICT`，`details.activeOrderCount` 放最新數量，請管理員重新預覽。不可沿用舊 token 擴大取消範圍。
5. 商家已停用，回 `INVALID_MERCHANT_TRANSITION`。因為 token 先驗，成功後原封重送會在第 4 步回 `VERSION_CONFLICT`；重新預覽後再停用，才會走到這一步〔決定〕。
6. 同一交易內寫入：
   - `setMerchantStatusInTransaction` 把商家設為 `DISABLED`，`expectedVersion` 用第 2 步鎖定時取得的版本。
   - 已有商家帳號時，`setMerchantAccountStatusInTransaction` 停用帳號、撤銷其全部 Session，並由 Identity 寫帳號的操作紀錄，操作者為該管理員（SRS FR-026）。
   - 逐筆以 `applyOrderCommand` 系統取消，原因「商家停用」，操作者為系統（SRS FR-027）。狀態操作識別由原因、訂單與觸發版本產生，和第 2 步預先鎖定的是同一組（SAD 06〈自動取消與商家停用協作〉）；只使用已持有的鎖；Orders 負責資源釋回、事件與 Outbox。
   - `appendAuditEvent` 寫商家停用的操作紀錄，操作者為該管理員。
7. 全部成功才提交，回傳 `cancelledOrderCount`。任一步失敗，或任一筆 `applyOrderCommand` 回傳非成功的結果，商家、帳號、訂單、操作紀錄與待投遞事件一併回滾〔決定〕。

- **並行**：與同一訂單的狀態操作（例如接單）並行時，只有先成立的一方生效（沿用 FR-016）。接單先提交，停用取得鎖後讀到新版本，第 4 步回衝突；停用先鎖住，接單等停用提交後讀到已取消。
- **規模**：受影響訂單多時須量測鎖時間；不得先回成功再留下未取消的訂單（SAD 06〈自動取消與商家停用協作〉）。
- **回應遺失**：以商家目前狀態，加上該商家最新的操作紀錄（`GET /admin/audit-events` 依對象篩選）判斷結果。刻意不提供逐筆對應原請求的查詢：同一位管理員在短時間內對同一商家反覆停用、恢復時，無法分辨是哪一次請求成立；這種情況很少見，加上對應識別要改 SAD 09、11，成本不划算〔決定〕。

### 流程 4：商家恢復

`restoreMerchant`（SRS FR-004）：

1. 開啟交易，依序 `lockMerchantAccount`、`lockMerchantForUpdate`、`verifyActiveAdmin`（鎖管理員帳號並重驗）。停用中的商家不能建立商家帳號（決議 R-09），所以恢復時沒有流程 3 第 2 步的帳號競爭。
2. 以鎖定後的版本重驗 `expectedVersion`，不符回 `VERSION_CONFLICT`；版本相符但商家不是 `DISABLED`，回 `INVALID_MERCHANT_TRANSITION`。
3. 同一交易內：`setMerchantStatusInTransaction` 設為 `ACTIVE`，同時暫停接單；已有商家帳號時恢復帳號，由 Identity 寫帳號的操作紀錄；`appendAuditEvent` 寫商家恢復的紀錄；兩筆紀錄的操作者都是該管理員〔決定〕。
4. 舊 Session 不恢復，商家人員須重新登入；已取消的訂單不復原；菜單、庫存、營業與時段設定保留（SRS FR-003、FR-004）。

## 3.2.3 元件介面

<!--
每個公開介面寫：用途；輸入／輸出格式；呼叫者；錯誤處理與錯誤碼（對照 SAD 11 共用API與錯誤契約）；
效能要求（SRS CAP、NFR-003）；重複送出時的行為；使用的第三方軟體（見第 4 章）。
來源：../SAD/02_商家與營業_Merchant.md §商家與營業函式契約；SAD 11〈端點索引〉〈輸入型別、錯誤與限流契約〉
-->

輸入、輸出與拒絕條件取自 SAD 02〈商家與營業函式契約〉與 SAD 11〈端點索引〉；路徑省略 `/api/v1`。三個讀取端點 SAD 11 未列出，為本節新增〔決定〕。

### 對外介面

| 方法 | 端點 | 呼叫者 | 成功輸出 |
| --- | --- | --- | --- |
| `listMerchants` | `GET /admin/merchants?cursor=&limit=` | 管理員 | `{items, nextCursor}`；items 含 `status`、`version` |
| `getMerchant` | `GET /admin/merchants/{id}` | 管理員 | 商家欄位、`status`、`version` |
| `createMerchant` | `POST /admin/merchants` | 管理員 | 新商家（`ACTIVE`、暫停接單、`version` 1） |
| `updateMerchant` | `PATCH /admin/merchants/{id}`（編輯格式） | 管理員 | 商家、`version` |
| `previewMerchantDisable` | `GET /admin/merchants/{id}/disable-preview` | 管理員 | `activeOrderCount`、`confirmationToken` |
| `disableMerchant` | `PATCH /admin/merchants/{id}`（停用格式） | 管理員 | `cancelledOrderCount` |
| `restoreMerchant` | `PATCH /admin/merchants/{id}`（恢復格式） | 管理員 | 恢復後的商家（暫停接單）、`version` |
| `getBusinessSchedule` | `GET /merchant/business-settings` | 商家人員，限所屬商家 | 營業設定、`effectiveAccepting`、`unavailableReason`、`version` |
| `updateBusinessSchedule` | `PUT /merchant/business-settings` | 商家人員，限所屬商家 | 同上 |
| `listPublicMerchants` | `GET /merchants` | 學生 | 啟用中商家的基本資料、`effectiveAccepting`、`unavailableReason` |

**PATCH 的三種格式**（沿用 SAD 11「商家恢復使用同一端點」〔決定〕）：

| 格式 | 必填 | 不可出現 | 呼叫 |
| --- | --- | --- | --- |
| 編輯 | `expectedVersion`，及要修改的商家欄位 | `status`、`confirmed`、`confirmationToken` | `updateMerchant` |
| 停用 | `status: "DISABLED"`、`confirmed: true`、`confirmationToken` | 商家欄位、`expectedVersion` | `disableMerchant` |
| 恢復 | `status: "ACTIVE"`、`expectedVersion` | 商家欄位、`confirmed`、`confirmationToken` | `restoreMerchant` |

不符合任一格式，回 `VALIDATION_ERROR`。

**商家欄位**〔決定〕：先 trim，再依 SAD 11 以 Unicode 碼點計字數。

| 欄位 | 長度 | POST | PATCH（編輯） |
| --- | --- | --- | --- |
| `name` | 1–50 字（比照商品名稱，決議 B-06） | 必填 | 選填；不可為 null |
| `location`、`contact` | 1–100 字 | 必填 | 選填；不可為 null |
| `pickupInstructions` | 最多 200 字 | 選填 | 選填；送 null 表示清空 |

PATCH 缺漏的欄位不修改，至少要帶一個商家欄位（SAD 11〈輸入型別、錯誤與限流契約〉）。

**商家清單分頁**〔決定〕：依 `created_at`、`id` 遞增排序（SAD 11 的穩定排序）；`limit` 預設 20、上限 100，比照 SAD 06〈訂單查詢〉。`nextCursor` 由後端產生、綁定排序條件，末頁為 null；非法游標回 `VALIDATION_ERROR`。

**營業設定**〔決定〕：PUT 整份取代，四個欄位都必填，缺任一欄回 `VALIDATION_ERROR`。只切換接單開關時，前端也要送回目前的區段與例外休息日。`weeklyHours` 或 `closedDates` 送空陣列，表示清空。

```json
{
  "weeklyHours": [{"weekday": "MON", "startMinute": 660, "endMinute": 840}],
  "closedDates": ["2026-12-25"],
  "acceptingOrders": true,
  "expectedVersion": 3
}
```

### 內部介面

參數有 `tx` 的方法，在呼叫者的交易內執行，不自行提交；沒有 `tx` 的方法由 Merchant 自行開啟交易（SAD 00〈圖 3〉下方規則）。內部介面不開公開端點（SAD 11）。

| 方法 | 呼叫者 | 回傳 |
| --- | --- | --- |
| `BusinessPolicyReader.canAcceptOrders(tx, merchantId, serverNow)` | Orders | `AcceptanceResult`：可否接單與 `UnavailableReason` |
| `BusinessScheduleReader.getBusinessSections(tx, merchantId, date)` | Resources | 當日的 `BusinessSection` 清單；例外休息日回空清單〔決定〕 |
| `MerchantStatusPort.getMerchantStatus(tx, merchantId)` | MerchantLifecycle（預覽） | 狀態與版本，不鎖定 |
| `MerchantStatusPort.lockMerchantForUpdate(tx, merchantId)` | MerchantLifecycle（確認、恢復） | 以互斥鎖鎖定後的狀態與版本 |
| `MerchantStatusPort.setMerchantStatusInTransaction(tx, merchantId, status, expectedVersion)` | MerchantLifecycle | 更新後的商家；改為 `ACTIVE` 時一併暫停接單 |

MerchantLifecycle 另外使用新增的外部介面，契約由 Identity、Orders 負責（圖 3.2-B）：

- `AccountStatusPort`：`lockMerchantAccount`（回傳是否已有商家帳號）、`verifyActiveAdmin`、`setMerchantAccountStatusInTransaction(tx, merchantId, status, actor)`（同交易寫帳號的操作紀錄，操作者為 `actor`）。
- 修改營業設定與編輯商家時的交易內授權重驗，使用 Identity 的介面（3.1）。
- `ActiveOrderReader.listActiveOrderVersions`（預覽用）、`OrderCommands.lockActiveOrdersForMerchant`（確認用）。

### 錯誤處理

格式為 `{error:{code,message,fields?,details?,retryable},requestId}`；`details` 為本節新增的選填欄位，SAD 11 待補（G6）。未另註出處的見 SAD 11〈HTTP 共通契約〉。

| code | HTTP | 情況 |
| --- | --- | --- |
| `VALIDATION_ERROR` | 400 | JSON 格式錯誤 |
| `VALIDATION_ERROR` | 422 | 欄位或營業設定不合法；未定義欄位；PATCH 不符合任一格式；停用未確認 |
| `UNAUTHENTICATED`、`SESSION_EXPIRED`、`ACCOUNT_DISABLED`、`FORBIDDEN` | 401／403 | 未登入、Session 到期、帳號停用（含停用確認時管理員已被停用）、角色不符、CSRF 檢查失敗（回 `FORBIDDEN`） |
| `RESOURCE_NOT_FOUND` | 404 | 商家不存在或不在可見範圍 |
| `VERSION_CONFLICT` | 409 | 版本不符；停用 token 不符或逾時，`details.activeOrderCount` 放最新數量 |
| `INVALID_MERCHANT_TRANSITION` | 409 | 停用已停用的商家、恢復非停用中的商家〔決定〕 |
| `MERCHANT_UNAVAILABLE` | 409 | 送單時不可接單，由 Orders 回傳；四種原因共用，原因只寫在 `message`，`retryable: false`〔決定〕 |
| — | 503／500 | 結果可能不明，先重讀；停用另查該商家最新的操作紀錄（3.2.2 流程 3） |

### 重複送出

- `updateMerchant`、`updateBusinessSchedule`、`disableMerchant`、`restoreMerchant`：成功後版本已改變，原封重送回 `VERSION_CONFLICT`，不會重複套用或再次取消（SAD 02〈商家與營業函式契約〉；〔決定〕）。
- 讀取與 `previewMerchantDisable`：只讀，可重複呼叫。
- `createMerchant`：不另設去重。前端送出後停用按鈕，結果不明時先重讀清單；建立商家的次數少，風險可接受〔決定〕。

### 效能

- 送單（含 `canAcceptOrders`）與菜單瀏覽（含 `listPublicMerchants`）屬 CAP-003 的主要操作：500 人在線時，從使用者端送出到收到完整回應，第 95 百分位 3 秒內完成，錯誤率低於 1%；依 SRS §3.4 效能驗收口徑的負載測試驗收，不單獨量測內部呼叫。
- 停用造成的取消屬訂單狀態變更，適用 NFR-003：正常連線、頁面在前景時，95% 的狀態變更在 10 秒內顯示於學生與商家畫面；大批停用須另外量測鎖時間（SAD 06）。
- 商家設定與商家管理不在 CAP-003 範圍，比照管理後台，不得逾時失敗〔決定〕。

### 第三方軟體

PostgreSQL（交易、列鎖）、NestJS（Module 與 providers）；版本見第 4 章（SAD 00〈建議技術組合〉）。

## 3.2.4 元件安全設計

<!--
寫本元件特有的安全處理（例如商家資料隔離、輸入驗證）；身分驗證與授權引用 3.1.4。
若沒有特有的安全處理，可寫：「N/A：身分驗證與授權由 3.1 Identity 統一處理，見 3.1.4。」
-->

身分驗證、Session 與授權由 Identity 統一處理，見 [3.1.4](./03-1_身分與帳號_Identity.md)。本元件特有的處理：

| 項目 | 設計 | 出處 |
| --- | --- | --- |
| 商家資料隔離 | `/merchant/business-settings` 不帶商家 ID，由商家帳號所屬的商家決定 | SAD 11〈端點索引〉；SAD 01〈授權矩陣〉 |
| 角色分離 | 管理員不能改營業設定；商家人員不能使用 `/admin/merchants` | SAD 01〈授權矩陣〉 |
| 狀態只走專用流程 | 編輯格式不能改狀態；停用必須預覽並二次確認 | SAD 02〈圖 11〉 |
| 停用確認 token | 綁定管理員、版本、訂單集合與期限，外洩也無法被他人或逾期使用（3.2.2 流程 3） | SAD 02〈時段與停用協作〉；〔決定〕 |
| 停用立即生效 | 同交易撤銷商家帳號全部 Session；恢復不復活舊 Session | SAD 01〈Session 效期與多裝置策略〉；D-08 |
| 輸入驗證 | Boolean 只收 JSON true／false；日期時間須真實存在；拒絕未定義欄位與未知列舉 | SAD 11〈輸入型別、錯誤與限流契約〉 |
| 文字欄位 | 參數化查詢寫入；當純文字處理，輸出時編碼，防 XSS | SAD 01〈安全設計〉；〔決定〕 |
| 操作紀錄 | 商家的建立、編輯、停用、恢復與營業設定變更由本元件記錄；連動的帳號停用與恢復由 Identity 記錄；都在同一交易內。操作者：管理員的操作與其連動的帳號異動記該管理員，營業設定記商家帳號，停用造成的訂單取消記系統 | SRS FR-026、FR-027；SAD 09；〔決定〕 |

## 3.2.5 介面安全設計

<!--
要寫：介面是否對外、是否跨越信任邊界；誰可合法存取；可能的威脅（改寫識別碼取得他人資料、重放、提升角色）；
對應的防護（角色權限、商家資料隔離、CSRF、Session 檢查）。
來源：SAD 00〈信任邊界〉；SAD 01〈授權矩陣〉；設計決策 D-05、D-08
-->

信任邊界在瀏覽器與後端之間；瀏覽器傳入的角色、時間與資料歸屬都不具權威性（SAD 00〈圖 1〉說明）。對外介面都由瀏覽器經 `MerchantController` 呼叫。

| 介面 | 端點 | 合法呼叫者 |
| --- | --- | --- |
| `MerchantAdministration`（商家的查詢、建立、編輯）、MerchantLifecycle | `/admin/merchants…` | 管理員 |
| `MerchantAdministration`（營業設定） | `/merchant/business-settings` | 商家人員，以商家帳號登入，只能操作該帳號所屬商家 |
| `MerchantDirectoryReader` | `GET /merchants` | 學生；只回已公開資料 |
| `BusinessPolicyReader`、`BusinessScheduleReader`、`MerchantStatusPort` | 無，不跨越信任邊界 | Orders、Resources、MerchantLifecycle |

| 威脅 | 防護 | 出處 |
| --- | --- | --- |
| 改寫識別碼，存取其他商家 | 營業設定端點不收商家 ID；越界讀取回一致的 404 | SAD 01〈函式契約與身分處理〉`authorize` |
| 在 body 帶 `role` 提升角色 | AuthContext 只由 Session 解析 | SAD 11〈輸入型別、錯誤與限流契約〉 |
| CSRF：誘使管理員送出停用 | 寫入請求有 CSRF 防護；停用另需 token 與 `confirmed` | D-05 |
| 重放舊請求 | `expectedVersion` 與綁定版本的 token，回 `VERSION_CONFLICT` | SAD 02〈時段與停用協作〉 |
| 停用後其他裝置繼續操作 | 撤銷全部 Session，每次請求重查帳號狀態 | D-08 |
| 依前端快取送單 | 送單時後端以權威設定重新判斷 | SRS FR-005 |

## 3.2.6 需求對應

<!-- 驗證方式要寫出具體情境與預期結果；可參考 SAD 14 需求追溯的「主要驗證」欄與 SRS 各需求的 AC。 -->

| 需求 | 負責的設計 | 驗證方式 |
| --- | --- | --- |
| FR-004 商家基本資料管理 | `MerchantAdministration` 的商家查詢、建立、編輯；MerchantLifecycle 的預覽、停用、恢復；`canAcceptOrders` 拒絕停用中的商家 | (1) POST 建立後以 `getMerchant` 讀回：欄位一致、`ACTIVE`、暫停接單、`version` 1；POST 缺 `location`、名稱 51 字或只有空白，回 422 `VALIDATION_ERROR` 並指出欄位。PATCH 只帶 `contact`：其他欄位不變；`pickupInstructions` 為 null：清空；`name` 為 null：回 422 `VALIDATION_ERROR`。建立 25 家後 `listMerchants` 不帶 `limit`：第一頁 20 筆並有 `nextCursor`，第二頁 5 筆、`nextCursor` 為 null，兩頁沒有重複或遺漏。(2) 待商家確認、製作中、可取餐各 1 張時預覽：顯示 3 張，無任何異動。(3) 停用不帶 `confirmed`，或混送名稱：回 422 `VALIDATION_ERROR`，商家仍啟用。(4) 確認停用：回 `cancelledOrderCount` 3；3 張轉為已取消、原因「商家停用」、操作者為系統、學生收到通知；待商家確認的訂單釋回庫存與容量，製作中與可取餐只釋回容量；商家帳號下一次請求被拒；新送單被拒；商家與帳號各有一筆操作紀錄，操作者為該管理員，訂單取消的操作者為系統。(5) 預覽後新增 1 張訂單再用舊 token：回 409 `VERSION_CONFLICT`、`details.activeOrderCount` 為 4，資料不變；token 逾時或由另一位管理員使用，也回 409 `VERSION_CONFLICT`，`activeOrderCount` 為當時的數量。把 A 商家的 token 用在 B 商家（兩者版本相同、都沒有進行中訂單）：回 409 `VERSION_CONFLICT`、`activeOrderCount` 為 0，B 商家不變。(6) 模擬第 3 張取消失敗：前 2 張取消、帳號停用、操作紀錄與待投遞事件全部回滾。(7) 停用與送單並行：停用提交後才開始驗證的送單不成立。(8) 停用與接單並行：只有先成立的一方生效。(9) 成功後原封重送：回 409 `VERSION_CONFLICT`；重新預覽後再停用：回 409 `INVALID_MERCHANT_TRANSITION`。(10) 尚未建立商家帳號時停用：商家停用成功，不報錯。停用與建立商家帳號並行：建立先提交時，停用重試後連同該帳號一起停用；停用先提交時，建立商家帳號被拒。(11) 恢復：須重新登入、暫停接單、已取消訂單未復原、設定保留；恢復啟用中的商家回 409 `INVALID_MERCHANT_TRANSITION`。(12) 權限：商家人員呼叫 `/admin/merchants` 的任一端點，回 403 `FORBIDDEN`；停用請求缺少有效的 CSRF 憑證，回 403 `FORBIDDEN`；兩者商家資料與操作紀錄都不變。（SRS AC-002、AC-004、AC-027；SAD 13〈驗證策略與關鍵情境〉） |
| FR-005 營業時間與接單控制 | `getBusinessSchedule`、`updateBusinessSchedule` 與 `validateSchedule`；`canAcceptOrders` 與 `evaluate` | **`canAcceptOrders`**（固定時間，區段 11:00–14:00）：(1) 11:00:00、13:59:59 可接單，14:00:00 回 `OUTSIDE_BUSINESS_HOURS`。(2) 例外休息日且接單開關開啟，回 `CLOSED_DATE`；暫停接單回 `NOT_ACCEPTING_ORDERS`。(3) 相鄰區段 11:00–14:00 與 14:00–17:00 時，14:00:00 可接單。**整單送單**（區段 11:00–17:00，選 15:00–15:30 時段，避開預訂截止）：(4) 11:00:00 成功，10:59:00 回 `MERCHANT_UNAVAILABLE`。(5) 10:59:59 到達、11:00:00 才取得商家鎖：成功（以取得鎖後的時間判斷）。(6) 學生開啟購物車後商家暫停接單，再送單回 `MERCHANT_UNAVAILABLE`。**儲存設定**：(7) 重疊（11:00–14:00 與 13:00–15:00）、跨午夜（22:00–02:00）、`weekday` 為 `XYZ`、不存在的日期（2 月 30 日）回 `VALIDATION_ERROR`，原設定不變。(8) 結束 24:00、相鄰區段 11:00–14:00 與 14:00–17:00 都可儲存。(9) 停用與設定更新並行：停用先提交時，設定更新回 `ACCOUNT_DISABLED`，設定不變。(10) 只送 `acceptingOrders` 與 `expectedVersion`：回 422 `VALIDATION_ERROR`；送回完整設定只改接單開關：區段與休息日不變。(11) `weeklyHours` 送空陣列：讀回為空，畫面顯示「資料為空」，`canAcceptOrders` 回 `OUTSIDE_BUSINESS_HOURS`。(12) 請求夾帶 `merchantId` 指向其他商家：回 422 `VALIDATION_ERROR`（未定義欄位），兩個商家的設定與操作紀錄都不變。(13) 與 Resources 一起測：在相鄰區段 11:00–14:00、14:00–17:00 下，跨過 14:00 的 13:30–14:30 時段無法建立；營業時間從 11:00–14:00 縮成 11:00–13:00 後，12:30–13:30 時段在列出與保留時都不可選，已成立訂單的取餐時間不變（決議 R-08）。（SRS AC-005） |
