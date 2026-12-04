工具與模型：Antigravity（Gemini 4 Neon）
審查版本：
- 遠端 PR #13：`git diff 775a7c3...f5c8359`（Base `775a7c386c386f6288ce7a7cd25d7b85508a5e65`，Head `f5c835900fa7a0abd22043a0d197fdc475ade341`）
- 本機未提交修訂：`mvp/SDS.md` blob `7cab398298ccf512555eadbdd8e166a56545483b`（連同 `mvp/審查紀錄.md` blob `7380e2726262cebfbf14917a72c02c29e8a83663`）
審查依據：`mvp/審查.md` 一致性審查 prompt、`mvp/需求.md`（v1.0，含 §8 決議 M-01～M-03）、`mvp/SDS.md`（含 DD-1～DD-5、HO-1）、`mvp/審查紀錄.md`（C3、P1～P21、R1～R3）

---

# PR #13 一致性獨立重審報告（Gemini 4 Neon）

## 總覽結論

依 `mvp/審查.md` 一致性審查三項準則，對照遠端 PR #13（`775a7c3...f5c8359`）與本機修訂（`mvp/SDS.md` blob `7cab398298ccf512555eadbdd8e166a56545483b`）：

| 一致性檢查項目 | 遠端 `f5c8359` | 本機 `7cab398` |
| --- | --- | --- |
| 1. 需求規則與數值一致（FR-001～023、NFR、DR、DC、決議） | **不通過**：存在 3 項高信心問題（`R-1` 送單重試與恢復機制違反 FR-015／DD-4、`R-2` 驗證碼檢查二態與 FR-001 衝突、`R-3` `POST /auth/code` 缺 `Retry-After` 與先取時競態） | **多數已解決，仍存 1 項新邊界衝突**：`R-2`、`R-3` 已完整解決，`R-1` 原有四類反例已解決，但新引入 `L-1`（另行購買之舊查證紀錄與送單前阻擋檢查衝突） |
| 2. 未加入需求 §2「不做」中的功能 | **通過**：無取餐時段、帳號／商家停用、每日自動重置、自動取消、站內通知、後台訂單／統計／稽核、個資刪除、每小時上限／進行中訂單上限／取餐碼鎖定、付款退款 | **通過**：本機新增之 IndexedDB、`GET /orders/by-submission/:key`、`X-Expected-Account-Id`、`Retry-After` 均屬既有 FR-001／FR-015／DD-3／DD-4 實現細節（符合 M-02），未引入 §2「不做」項目 |
| 3. 圖與本文（類別、方法、狀態）一致 | **不通過**：圖 3.1-A `checkCode` 回傳 `boolean` 與 3.1.2 矛盾（`R-2`）、圖 3.1-A `requestCode`／`issue` 無法承載冷卻倒數（`R-3`）、圖 3.3-A `submitOrder`／`submit` 回傳 `OrderView` 無法區分 `201`/`200`（`B-1`） | **部分解決，仍存 1 項跨版本圖文不一致**：圖 3.1-A 已對齊本文；圖 3.3-A 仍存 `B-1`（`submitOrder`／`submit` 回傳 `OrderView` 無法區分 `201`/`200`，且本機新增之 `X-Expected-Account-Id`、`Cache-Control: no-store` 與 `getBySubmission` 查無回 `404` 均未反映於 3.3.1 與圖 3.3-A） |

---

## 一、上輪三項重點對照（遠端問題 vs 本機修訂核對）

| 項目 | 遠端 `f5c8359` 狀態 | 本機 `7cab398` 狀態 | 摘要 |
| --- | --- | --- | --- |
| 1. 送單重試與前端恢復 | **未通過（`R-1`）** | **遠端反例已解決；新增邊界問題（`L-1`）** | 遠端以 `localStorage`＋刷新自動 POST 重送＋登出清除識別，存在 4 類重複下單／誤成立反例。本機改為 IndexedDB 同交易鎖定、`GET /orders/by-submission/:key` 唯讀查證、手動確認重試、登出保留原帳號紀錄並加 `X-Expected-Account-Id`，已堵住遠端 4 類反例；但「另行購買保留舊紀錄」與「送單前檢查有無待確認送單，已有則進入查詢」在紀錄模型上未區分（詳 `L-1`）。 |
| 2. 驗證碼三態（`checkCode`） | **未通過（`R-2`）** | **已完全解決** | 遠端圖 3.1-A 為 `-checkCode(...) boolean`、無法區分「無效不寫入」與「雜湊不符記錯 1 次並提交」。本機改為獨立純函式 `LoginCodeCheck.checkCode(row, codeHash, now) CodeCheckResult`（`INVALID`／`MISMATCH`／`MATCH`）、`lockByEmail` 回傳 `OptionalLoginCode`，明定 `now >= expires_at` 與各分支 `commit: false/true` 及 3.1.6 測試。 |
| 3. `Retry-After` 與寄碼冷卻 | **未通過（`R-3`）** | **已完全解決** | 遠端 3.1.2／P9 要求 503 顯示倒數但 3.1.3 無剩餘秒數契約，且先取 `Clock.now()` 再做單句 UPSERT 有鎖前取時競態。本機改以 `lockForIssue`（`pg_advisory_xact_lock` + `SELECT ... FOR UPDATE`）取鎖後再取 `Clock.now()`，429／503 回應前用 `findSentAt` 讀最新已提交 `sent_at` 並以 `max(0, ceil((sentAtMs + 60000 - responseNowMs) / 1000))` 設定 `Retry-After`，圖、文、3.1.6 驗收數值完全對齊。 |

---

## 二、遠端 `f5c8359` 問題明細與本機解決確認

### R-1（遠端存在 → 本機已解決）：前端送單恢復與重試規則會造成未經確認成立新單、重複下單與跨帳號誤送

- **依據**：`mvp/需求.md` FR-014（L77）、FR-015（L78）、NFR-002（L104）；`mvp/審查紀錄.md` R3（遠端 L48）、P11（遠端 L35）。
- **遠端 `f5c8359` 位置**：`mvp/SDS.md` 圖 2-A（L61）、2.3（L98）、2.4 DD-3（L142）、2.4 DD-4（L150–L151）、3.3.2（L695）、3.3.3（L715）、3.3.6（L748）。
- **高信心反例（遠端 `f5c8359`）**：
  1. **重新整理自動 POST 重送，默默成立原本失敗或未到達的訂單**：依 `f5c8359` L695「重新整理時如果目前帳號有結果未確認的送單，而且保存未滿 10 分鐘，就自動用同一個識別重送一次」。若首次送單因網路掉封包未達伺服器，或因當時暫停接單／庫存不足而回滾失敗（依 DD-4 不入庫），3 分鐘後商家重開接單或補貨，學生僅重新整理頁面查看狀態，前端卻自動發 `POST /orders`，未經確認便扣可用量並成立訂單。
  2. **登出清除待確認識別，重登後成立重複訂單（違反 FR-015）**：依 `f5c8359` L695「以學生帳號編號區分，登出時清除」。學生 A 按送出後請求逾時，但後端交易其實正在等待商品列鎖並於數秒後提交成功；A 登出（或 Session 到期被迫重新登入）後，待確認識別已被清除、購物車仍在，A 再次按下送出產生新 UUID，同一筆購買成立兩張訂單。
  3. **`localStorage` 無跨分頁原子交易，雙分頁同時送單成立兩張訂單（違反 FR-015／NFR-002）**：`f5c8359` L61、L142、L695 將購物車與待確認送單存於 `localStorage`。同一學生開啟兩個分頁檢視同一購物車並幾乎同時按送出，兩分頁均讀到「無待確認送單」，各自寫入不同 UUID 並發送 `POST /orders`，`(student_id, submission_key)` 唯一限制無法阻擋不同 key，導致重複成立兩張訂單。
  4. **重試收到 400／409 即清除識別，以及換帳號舊分頁無帳號防呆**：
     - (a) 首次 `POST` 逾時但仍在後端慢速執行，學生重試同 UUID 時恰逢庫存暫時不足或價格剛變回傳 409；依 `f5c8359` L695「收到 400 或 409 時只清除識別，學生修改購物車或確認新價格後再送，會產生新的識別」，若原本飛行中的首次 `POST` 稍後成功提交，將造成雙單。
     - (b) 分頁 1 為學生 A 的結帳畫面，分頁 2 登出 A 並登入學生 B（共用 `sid` cookie）；分頁 1 按送出時沒有驗證畫面帳號與 Session 身分，直接以學生 B 的帳號成立學生 A 購物車的訂單。
     - (c) 逾時滿 10 分鐘即清除識別且無唯讀查證端點，無法確認原識別是否已成立。
- **本機 `7cab398` 核對結果**：**已解決上述四類遠端反例**。
  - 本機 `mvp/SDS.md` L61、L98、L119、L142、L150–L152、L537、L542、L575、L587、L599、L717–L723、L743–L744、L755、L778–L780，以及 `mvp/審查紀錄.md` P11（L36）、R3（L49），已改採 IndexedDB 同讀寫交易控制購物車版本與單一識別、新增唯讀查證 `GET /orders/by-submission/:key`（含 `Cache-Control: no-store`）、刷新／重登／恢復連線一律只查詢、10 分鐘內須經確認才重送、滿 10 分鐘改只查詢、登出保留原帳號 IndexedDB 紀錄並以 `X-Expected-Account-Id`（不符回 403 `ACCOUNT_MISMATCH`）阻擋跨帳號送單與查證，且限縮僅「首次 POST 明確收到應用程式 400／401／403／409 且從未有結果不明或重送」才可清除紀錄保留購物車。
  - 但本機新引入「另行購買」後的紀錄狀態邊界問題，詳見 **L-1**。

---

### R-2（遠端存在 → 本機已解決）：驗證碼檢查圖文矛盾，`checkCode` 二態 `boolean` 無法實作 FR-001 三分支

- **依據**：`mvp/需求.md` FR-001（L57）；`mvp/SDS.md` 2.2 `Db.transaction`（L85）；`mvp/審查.md` 一致性檢查第 3 條。
- **遠端 `f5c8359` 位置**：`mvp/SDS.md` 圖 3.1-A（L220 `LoginService.-checkCode(row, codeHash, now) boolean`、L224 `LoginCodeRepository.+lockByEmail(tx, email) LoginCode`）、3.1.2（L281–L286）。
- **高信心反例（遠端 `f5c8359`）**：
  - 3.1.2 L282–L284 定義 `login` 有三種完全不同的資料庫行為：(1) 缺列／已使用／已過期／已錯 5 次 → 不寫入直接回傳 `CODE_INVALID`；(2) 有效但雜湊不符 → `failed_attempts + 1` 並以 `commit: true` 提交後回傳 `CODE_INVALID`；(3) 有效且雜湊相符 → 寫入 `used_at`、建帳號與 Session 並提交。
  - 然而圖 3.1-A L220 將 `checkCode` 定義為回傳 `boolean`（僅二態），且 3.1.2 L286 稱「上述哪一種情況，由純函式 `checkCode(row, codeHash, now)` 判斷」。若依圖實作回傳 `boolean`，在 `false` 時呼叫端無法區分情況 (1) 與 (2)，會導致要嘛漏記錯誤次數（永遠無法於第 5 次作廢，違反 FR-001），要嘛在已錯 5 次／已逾期／已使用時繼續 `recordFailure` 並提交。另 `lockByEmail` 回傳非可空 `LoginCode`，且未定義 `now >= expires_at` 恰好到期邊界與無效分支之 `commit: false`。
- **本機 `7cab398` 核對結果**：**已完全解決**。
  - 本機 `mvp/SDS.md` 3.1.1（L184–L185）、圖 3.1-A（L222–L239、L277–L278）、3.1.2（L298–L301）、3.1.6（L349）已獨立出純函式類別 `LoginCodeCheck.checkCode(row, codeHash, now) CodeCheckResult`（`INVALID`／`MISMATCH`／`MATCH`），`lockByEmail` 改回傳 `OptionalLoginCode`，明定 `now >= expires_at` 屬 `INVALID`、`INVALID` 不寫入並 `commit: false`、`MISMATCH` 加計並 `commit: true`，單元與整合測試條件完整一致。

---

### R-3（遠端存在 → 本機已解決）：`POST /auth/code` 缺少 `Retry-After` 契約且先取時後寫入有併發競態

- **依據**：`mvp/需求.md` FR-001（L57）、DR-002（L108）、M-03（L125）；`mvp/審查紀錄.md` P9（遠端 L33）、P10（遠端 L34）。
- **遠端 `f5c8359` 位置**：`mvp/SDS.md` 3.1.1（L183–L184）、圖 3.1-A（L207、L217、L223）、3.1.2（L280）、3.1.3（L298、L306）、3.1.6（L330）。
- **高信心反例（遠端 `f5c8359`）**：
  1. **無法取得伺服器剩餘冷卻秒數**：3.1.2 L280（及 P9）要求寄信失敗回 503「60 秒後才能重寄，前端顯示倒數」，但 3.1.3 L298 的 `POST /auth/code` 錯誤回應完全沒有 `Retry-After` 或剩餘秒數欄位，且圖 3.1-A `LoginCodeRepository.issue` 只回 `boolean`、`LoginService.requestCode` 與 `AuthController.requestCode` 皆回 `void`。當 SMTP 耗時 45 秒失敗回 503（實際只剩 15 秒）或使用者在冷卻第 30 秒重開頁面收到 429 時，前端無從得知正確倒數（硬套 60 秒會與伺服器冷卻及 DR-002 矛盾）。
  2. **鎖前先取 `Clock.now()` 導致跨鎖與慢寄信競態**：3.1.2 L280 在進 DB 前即先取 `$now = Clock.now()` 執行單句 UPSERT，若請求等待列鎖跨過 60 秒邊界，仍會用舊時間戳誤判 429；且無法在 503 延遲回應（例如第 60 秒已有新請求成功重寄，第 65 秒舊寄信失敗）時反映最新已提交的 `sent_at`。
- **本機 `7cab398` 核對結果**：**已完全解決**。
  - 本機 `mvp/SDS.md` 3.1.1（L183–L184）、圖 3.1-A（L208、L218、L232–L239）、3.1.2（L294–L297）、3.1.3（L315、L323）、3.1.4（L332）、3.1.6（L350）已改以 `lockForIssue`（`pg_advisory_xact_lock` + `SELECT … FOR UPDATE`）取鎖後再呼叫 `Clock.now()`，`429`／`503` 回應前另查 `findSentAt` 讀取最新已提交 `sent_at` 並再取 `Clock.now()`，依公式 `max(0, ceil((sentAtMs + 60000 - responseNowMs) / 1000))` 透過 `RequestCodeResult` 由 `AuthController` 設定 `Retry-After`。3.1.6 L350 所有測試數值（59.5s→`1`、併發首次→`60`、45s 失敗→`15`、60s 回應→`0`、第 60s 重寄後第 65s 舊寄信失敗→`55`）皆與公式精確吻合。

---

## 三、本機 `7cab398` 新引入與跨版本仍存在之高信心問題

### L-1（僅本機 `7cab398` 新引入）：「另行購買」保留舊查證紀錄與送單前「檢查有無待確認的送單，已有則進入查詢」衝突，會導致無法送新單或覆寫舊紀錄

- **所屬版本**：僅本機 `7cab398`（遠端 `f5c8359` 無此機制）。
- **位置**：本機 `mvp/SDS.md` 3.3.2 前端恢復送單（L719、L721、L722）、2.4 DD-3（L142）、3.3.6 需求對應（L780）。
- **依據**：`mvp/需求.md` FR-011（L74）、FR-015（L78）；本機 `mvp/SDS.md` 3.3.2 L719 vs L721、L722、3.3.6 L780。
- **問題與高信心反例**：
  - 本機 L719 規定送單前動作：
    > 「在 IndexedDB 的同一讀寫交易比對所見購物車的版本、**檢查有無待確認的送單**，首次送出才保存 UUID、內容及首次送出時間。……**已有待確認的送單則進入查詢**。結果待確認期間凍結該購物車，結案時更新版本。」
  - 本機 L721 同時規定「另行購買」：
    > 「若要另行購買，學生須確認前一單仍可能成立，從空購物車開始；**舊紀錄保留供查詢，並停止重送**。」
  - 本機 L722 只定義兩條清除紀錄的路徑：(1) POST 201／200 或查詢 200 結案；(2) 首次 POST 明確收到應用程式的 400／401／403／409 且從未有結果不明或重送。對**原 POST 未達伺服器、查詢永遠回傳 404** 的舊紀錄，沒有任何結案或移除規則。
  - **反例推演**：
    1. 學生 A 送出購物車 1（`UUID-1`），因手機斷線請求未到達伺服器，畫面進入「結果待確認」。
    2. 學生 A 不想重試（或已滿 10 分鐘無法重試），依 L721 確認「前一單仍可能成立」並選擇「另行購買」，從空購物車重新加入商品（購物車 2），接著按下送出。
    3. 因為 `UUID-1` 仍留在 IndexedDB 供查詢且結果仍為 404 未結案，實作者依 DD-3（「按學生帳號存於 IndexedDB」）與 L719（「檢查有無待確認的送單……已有待確認的送單則進入查詢」）實作時，會落入二擇一的錯誤實作：
       - **錯誤實作 A（阻擋新單）**：送單前交易仍查到未結案的 `UUID-1`，觸發 L719「已有待確認的送單則進入查詢」，導致學生 A 雖能把商品放進新購物車，卻**永遠無法送出新訂單**（因為 `UUID-1` 永遠 404 且無清除機制）。
       - **錯誤實作 B（覆寫舊紀錄）**：以 `accountId` 為唯一鍵存放單筆待確認送單，在送出購物車 2（`UUID-2`）時覆寫掉 `UUID-1`，直接違反 L721「舊紀錄保留供查詢」與 L780「另開空購物車後，舊單的成功回應不得清空新購物車」之驗收。
- **建議修正**：
  1. 在 3.3.2 明確區分兩類紀錄與索引鍵：
     - **目前購物車綁定之待確認送單**（每帳號至多 1 筆，綁定目前購物車版本）：只有存在此類紀錄時，L719 才阻擋送單並進入查詢、凍結購物車。
     - **已脫鉤之舊查證紀錄**（以 `(accountId, submissionKey)` 可保存多筆，標記停止重送且不綁定目前購物車）：不阻擋新購物車建立新的待確認送單；收到 200／201 結案時只清除該筆舊紀錄，不影響目前購物車。
  2. 補齊永久 404 之已脫鉤舊查證紀錄的清理方式（例如允許學生手動關閉移除，或滿一定時間後於查詢仍為 404 時提供移除）。

---

### B-1（遠端 `f5c8359` 與本機 `7cab398` 皆存在，且本機擴大契約缺口）：圖 3.3-A 與 3.3.1 之 `StudentOrderController`／`OrderService` 簽章無法承載 `201`/`200` 狀態碼、`X-Expected-Account-Id` 檢查與 `Cache-Control: no-store`／`404`

- **所屬版本**：**遠端 `f5c8359` 與本機 `7cab398` 皆存在**（本機新增 `GET /orders/by-submission/:key` 與 `X-Expected-Account-Id` 後缺口擴大）。
- **位置**：
  - 遠端 `f5c8359`：`mvp/SDS.md` 圖 3.3-A（L552、L562）vs 2.2（L85）、3.3.2（L688–L691、L697）、圖 3.3-C（L659、L674、L679）、3.3.3（L715）。
  - 本機 `7cab398`：`mvp/SDS.md` 3.3.1（L537、L539）、圖 3.3-A（L572、L575、L583、L587）vs 2.2（L85）、3.3.2（L710–L713、L725）、圖 3.3-C（L681、L696、L701）、3.3.3（L743–L744）、3.3.4（L755）。
- **依據**：`mvp/審查.md` 一致性檢查第 3 條（「SDS 中的圖與本文中的類別、方法、狀態一致」）；`mvp/SDS.md` 2.2（L85「業務失敗用回傳值表示，交易結束後才轉成 HTTP 回應」）、3.3.3（L743–L744）、3.3.4（L755）。
- **問題與高信心反例**：
  1. **`submitOrder` 回傳 `OrderView` 無法區分 `201 新訂單` 與 `200 原訂單`（遠端與本機皆存在）**：
     - 3.3.2（L710、L712、L713）、圖 3.3-C（L681、L696、L701）、3.3.3（L743）與送單日誌（L725）皆明確要求首次成立回傳 `201`，同識別重送或併發命中先成立訂單回傳 `200`，業務檢查失敗回傳 `409`。
     - 然而圖 3.3-A（L572、L583）仍宣告 `OrderService.submitOrder(actor, key, request) OrderView` 與 `StudentOrderController.submit(actor, key, body) OrderView`。若開發者依圖實作 `submitOrder(): Promise<OrderView>`，Controller 只拿到 `OrderView`，無法得知這筆訂單是剛建立還是既有重送；在 NestJS `@Post('/orders')` 預設回 `201` 下，重送與併發命中都會誤回 `201`，違反 3.3.3、圖 3.3-C 與送單日誌驗收。
     - 對照本機 `7cab398` 在 Identity（圖 3.1-A L208、L218）已將 `LoginService.requestCode` 改為 `RequestCodeResult`、`AuthController.requestCode` 改為 `HttpResponse` 以承載狀態碼與標頭，Orders 端卻未同步修正。
  2. **本機新增之 `X-Expected-Account-Id`、`Cache-Control: no-store（含錯誤回應）` 與 `getBySubmission` 查無回 `404` 均未反映在 3.3.1 與圖 3.3-A（本機新增缺口）**：
     - 本機 3.3.3（L743–L744）與 3.3.4（L755）要求 `POST /orders` 與 `GET /orders/by-submission/:key` 必帶 `X-Expected-Account-Id`（缺漏或格式錯回 400、與 `Actor.accountId` 不符回 403 `ACCOUNT_MISMATCH`），且 `GET /orders/by-submission/:key` 所有成功與錯誤回應皆須設 `Cache-Control: no-store`，查無訂單回 404。
     - 但 3.3.1 與圖 3.3-A（L572、L575、L587）既無獨立 Guard 類別亦未在 `submit`／`getBySubmission` 參數列出 `expectedAccountId`；`getBySubmission` 回傳 `OrderView` 而非 `HttpResponse`（Controller 無法在錯誤與成功路徑統一設定 `Cache-Control: no-store`）；`OrderService.getBySubmission` 亦未如 `OrderRepository.findByKey`（L599 `OptionalOrder`）般表達查無訂單之可空回傳。若依圖與類別表實作，容易遺漏 `X-Expected-Account-Id` 檢核或在 `404` 錯誤回應漏設 `Cache-Control: no-store`（造成瀏覽器／代理快取 `404` 而無法查到後續已提交訂單）。
- **建議修正**：
  - 將 `OrderService.submitOrder` 回傳型別改為可區分結果的值物件（例如 `SubmitOrderResult`：`CREATED`／`EXISTING`／`REJECTED`），`OrderService.getBySubmission` 改回傳 `OptionalOrderView`；`StudentOrderController.submit` 與 `getBySubmission` 補上 `expectedAccountId` 參數（或於 3.3.1 與圖 3.3-A 明確標出負責比對標頭的 Guard／Interceptor）並改為回傳 `HttpResponse`（明示狀態碼與 `Cache-Control: no-store`）。

---

## 四、其他檢查確認（無高信心阻斷問題）

其餘項目經逐條核對 `mvp/需求.md`、`mvp/SDS.md`（兩版本）與 `mvp/審查紀錄.md`，均未發現會導致錯誤實作或無法驗收的矛盾：

- **需求數值與規則**：FR-001（6 位碼、10 分鐘、60 秒重寄、錯 5 次作廢）、FR-002（三角色、每商家單一帳號、信箱正規化）、FR-004（名稱 1～30 字、位置／取餐說明 0～100 字、預設 `accepting = false`）、FR-005（`FOR SHARE` 鎖商家與暫停接單先後判定）、FR-007（名稱 1～50 字、單價 1～9,999 整數、下架不影響既有訂單）、FR-009（可用量輸入 0～9,999、DB `CHECK >= 0`、同商品合併扣量、0 不自動下架）、FR-010～014（快照、數量 1～20、備註 0～100 字、整數元、逐筆核價與整單回滾）、FR-016～021（狀態轉換表與圖 3.3-B 及 `mvp/orders/order-state-machine.ts` 完全一致、原因 1～100 字、`cancelled_by`、4 位取餐碼且商家 SQL 與 `MerchantOrderView` 白名單均排除 `pickup_code` 與 `student_id`）、FR-023（5 秒輪詢與 10 秒驗收、`usePolling` 防重疊與丟棄過期回應）、NFR-001／002／004／006／007、DR-001／002、DC-001／002 皆與設計對應一致。
- **附註（非阻斷性細節，不列入上述阻斷問題）**：
  - `2.2`（L86）規定「SQL 不直接用 `now()`，時間一律由 `Clock` 傳入」，但使用者欄僅列 `Identity、Orders`，未涵蓋有 `updated_at` 欄位的 `Menu`（`products` 表，L374）；因 `products.updated_at` 未參與任何 FR／DR-002 驗收，不構成無法驗收之阻斷缺陷。
  - 本機 `3.3.2` 送單日誌（L725）錯誤碼舉例仍寫「（400、409）」，實作時建議連同本機新增之 `403 ACCOUNT_MISMATCH` 一併記錄。
