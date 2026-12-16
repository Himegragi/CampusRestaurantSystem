工具與模型：OpenCode（Muse Ember 1.1）
審查時的 commit：f848945da6f137883bc820d388bd5620ba3963b5（分支 docs/mvp-sts）

# MVP STS v0.1 審查

### T1 「每個受保護端點」未被列舉，401 覆蓋被高估
- 位置：STS §4.2 TC-002-01（STS.md:174）；identity.http `沒有 Session 時每個受保護端點都回 401`（server/test/identity.http.test.ts:353-365）
- 需求編號：FR-002、NFR-001
- 問題：該測試實際只迴圈 4 個請求：POST /auth/logout、GET /auth/me、GET 與 POST /admin/accounts，並另以 garbage cookie 測 /auth/me（`:354-364`）。TC-002-01 的目的卻寫「不帶 Session 呼叫每個受保護端點」。其他檔案雖有零星未登入斷言（如 menu.http、orders.http、order-commands.http 的部分端點），但未被 TC-002-01 引用，依 §4.1「列出的每個自動化測試都通過才算通過」無法推出其餘受保護端點（例如商家商品新增／修改、接單開關、商家訂單各 action、by-submission 等）都有 401 守衛。
- 建議：依 SDS 路由表列出受保護端點清單，改為參數化未登入請求逐一斷言 401；或將 TC-002-01 目的改為「代表性受保護端點」，並在 §4.2 彙整引用散見於 menu/orders/order-commands 的未登入斷言。

### T2 需求子句未被 TC 吸收：商家／管理員登入、商家編輯皆未寫入案例（編輯部分待確認）
- 位置：STS §4.2 TC-001-01（STS.md:170）、TC-004-01～02（STS.md:179-180）與 §3 追溯矩陣（STS.md:123、125）
- 需求編號：FR-001、FR-004
- 問題：FR-001 內文要求商家與管理員用登記信箱以同一方式登入，但 TC-001-01 目的只寫「沒有帳號的信箱…建立學生帳號」，預期只驗學生。既有測試 identity.http `大寫信箱建立的商家帳號，以小寫信箱登入得到 MERCHANT 與 merchantId`（identity.http.test.ts:425-433）未被引用；管理員以驗證碼登入僅隱含在 TC-002-02 引用的三種角色測試內 loginAs（identity.http.test.ts:367-376）。FR-004 內文為「建立與編輯」，但 TC-004-01／02 的輸入都只有建立；menu.http `PATCH 只更新提供的欄位`、`PATCH 失敗情形`（menu.http.test.ts:137-153）與 MerchantsPage `編輯會載入目前的值，只送有變的欄位`（MerchantsPage.test.tsx:40-59）都未被引用。追溯矩陣宣稱 FR-001、FR-004 已由這些 TC 涵蓋，與 §4.1 的通過定義不一致。FR-004 驗收欄未明寫「編輯」二字，是否屬驗收範圍待確認，但依內文與 §3 角色表應視為範圍內。
- 建議：TC-001-01 拆為「新信箱建學生」與「既有商家／管理員以登記信箱登入」兩子案並引用上述測試；新增 TC-004-03（或擴充 TC-004-01）涵蓋編輯：只改名稱保留其餘欄位、清空選填欄位、編輯時空白／過長驗證，並引用 menu.http 與 MerchantsPage 的編輯測試。

### T3 TC-001-04 在 I 層未驗證「錯 4 次後正確碼仍有效」
- 位置：STS §4.2 TC-001-04（STS.md:173）；login-code-check（server/src/identity/login-code-check.test.ts:11-16）；identity.http `MISMATCH：…`（server/test/identity.http.test.ts:135-146）
- 需求編號：FR-001
- 問題：STS 預期含「前 4 次錯誤後正確碼仍有效」。單元測試以 failedAttempts=4 的純函式 row 驗證 MATCH／MISMATCH（login-code-check.test.ts:11-16），但 HTTP 測試只迴圈 5 次錯誤並斷言計數 1→5、第 6 次不再加計、之後正確碼 422（identity.http.test.ts:138-145），從未在第 4 次錯誤後嘗試正確碼。若服務層在「先 +1 再判斷 <5」之類接線錯誤下，單元仍綠而此邊界在 I 層是錯的。
- 建議：在 identity.http 增加獨立情境：錯 4 次後以正確碼登入應 200 且 failedAttempts 不再增加（用不同測試的重置資料與前 5 次作廢情境分開），使 TC-001-04 的 U、I 兩層都對應到邊界兩側。

### T4 TC-009-04 只以 C 層 mock 判定「可用量 0 仍上架」
- 位置：STS §2 TC-009-04（STS.md:82，層級僅 C）、§4.2（STS.md:195）；ProductsPage（web/src/merchant/ProductsPage.test.tsx:78-90）、pages 菜單測試（web/src/student/pages.test.tsx:48-60）
- 需求編號：FR-009
- 問題：引用的前端測試中，ProductsPage 的 PATCH 由 mock 直接回傳 available=0 且 listed=true 的 fixture（prod helper 預設 listed:true，ProductsPage.test.tsx:8-16、80），只能證明畫面照資料顯示「上架」；pages 菜單測試則以 fixture available=0 斷言按鈕停用。若伺服器在可用量改為 0 時自動下架（listed=false），這兩個 C 測試仍會通過。更貼近需求的證據其實存在但未被引用：menu.http 範圍測試建立 available=0 時斷言 listed=true（menu.http.test.ts:219-221），S3 在訂單扣至 0 後以真實 API 與畫面驗證仍上架（scenario-3-race.spec.ts:75-79）。
- 建議：將 TC-009-04 層級改為 I、C（必要時 E），引用 menu.http 與 S3，並補一條 PATCH 將可用量由 1 改為 0 後讀回 listed=true 的 I 層斷言，覆蓋「商家修改」路徑。

### T5 TC-013-02 引用錯位：第二個案例只驗正確預期價的保留，不驗確認流程
- 位置：STS §4.2 TC-013-02（STS.md:207）；stock-reservation（server/test/stock-reservation.test.ts:199-207）；orders.http PRICE_CHANGED（server/test/orders.http.test.ts:147-152）；submit（web/src/student/submit.test.tsx:27-28、46-75）
- 需求編號：FR-013
- 問題：TC-013-02 引用的 `stock-reservation › 兩筆都預期 60：成功…` 是直接以正確預期價呼叫保留邏輯，不模擬「收到 PRICE_CHANGED 後學生確認、以新識別重送」。確認流程本身只由 submit 的 mock fetch 測試證明（新識別、新價格、跳轉）。
- 建議：TC-013-02 改引 orders.http 的 PRICE_CHANGED 明細斷言（名稱＋單價，orders.http.test.ts:150）作為 I 層證據，與 submit 的 C 層證據分工，並刪除或降格 stock-reservation 成功案例為支援性測試；另以「新名稱≠購物車舊名稱」的 fixture 補畫面顯示名稱與第二次送單 expectedName 的斷言（目前 fixture 名稱同為「雞腿飯」，名稱變更的畫面呈現未被斷言）。

### T6 TC-014-01「畫面標示受影響的明細」過度概括；FR-005 的畫面訊息測試未引用
- 位置：STS §4.2 TC-005-01（STS.md:186）、TC-014-01（STS.md:208）；orders.http（server/test/orders.http.test.ts:131-171）；submit（web/src/student/submit.test.tsx:302-343）
- 需求編號：FR-005、FR-014
- 問題：TC-014-01 的 5 種失敗中，UI 標示受影響明細只有 INSUFFICIENT_STOCK 有測試（submit.test.tsx:329-342，斷言 problem class）。PRODUCT_UNAVAILABLE 在 CartPage 有 highlights 路徑但無測試；MERCHANT_NOT_ACCEPTING 與 PRICE_CHANGED 則是訊息／新價格清單，並非明細標示。STS 把「畫面標示受影響的明細」寫成整案預期，會讓未驗證的兩條路徑被誤判通過。另 FR-005 驗收要求顯示「商家目前不接單」，submit 測試 `首次送出收到 409：識別清除、購物車可修改…`（submit.test.tsx:302-327）已斷言送單後畫面顯示該訊息，但 TC-005-01 未引用，只有伺服器回應訊息的斷言（orders.http.test.ts:134）。
- 建議：把 TC-014-01 預期改為逐錯誤列出畫面行為（不足／不可用→明細標示；改價→新資料清單；暫停接單→訊息且不成立），並補 PRODUCT_UNAVAILABLE 的明細標示 C 測試；TC-005-01 補引 submit 的 409 畫面測試。

### T7 TC-020-01「對各狀態標記未取」實際只試了兩個非可取餐狀態
- 位置：STS §4.2 TC-020-01（STS.md:228）；order-commands `只有可取餐可標記未取…`（server/test/order-commands.http.test.ts:376-390）
- 需求編號：FR-020（並見 FR-016）
- 問題：該測試只對 PENDING_ACCEPTANCE、PREPARING 斷言 409，對 READY_FOR_PICKUP 斷言成功（order-commands.http.test.ts:378-389），沒有對 COMPLETED、CANCELLED、UNCOLLECTED 三個終止狀態呼叫 uncollected。終止狀態在純函式層由 TC-016-02 的窮舉涵蓋（order-state-machine.test.ts:24-34，checked=100），但 TC-020-01 標示為 I 層且未引用它，HTTP 層對終止狀態的拒絕（409 與時間欄位不變）沒有證據。
- 建議：TC-020-01 補對三個終止狀態的 uncollected 呼叫斷言（409、readyAt／uncollectedAt 不變），或將目的改為「待確認與製作中不可標記未取」並引用 state-machine 測試作為終止狀態的 U 層證據，同時調整層級欄。

### T8 §4.2 測試名稱未「一字不差」，且 TC-016-03 引用非生產路徑的原型副本
- 位置：STS §4.2 引言（STS.md:164）、TC-015-02（STS.md:210）、TC-016-01（STS.md:218）、TC-016-03（STS.md:220）；mvp/orders/order-state-machine.ts:12-30 與 server/src/orders/order-state-machine.ts:9-31
- 需求編號：FR-015、FR-016
- 問題：其一，STS 自稱測試名稱與程式一字不差，但 TC-015-02 寫「同識別並行 POST，…（it.each 產生的所有組合）」，實際有兩個具名案例（orders.http.test.ts:260-262）；TC-016-01 寫模板 `%s 對 %s 做 %s → %s`，實際名稱是各列實例化後字串（order-state-machine.test.ts:20）；TC-016-03 寫「mvp-state-machine 的 3 個測試」而非名稱。其二，mvp 3 個測試匯入的是 mvp/orders/ 的獨立原型函式，該函式與伺服器 `server/src/orders/order-state-machine.ts`（由 order.service.ts:12 匯入）邏輯相同但無引用關係，且測試只是依序呼叫純函式，不是並行交易。伺服器副本改壞時這 3 個測試仍會通過，把它列為 TC-016-03 的通過依據會高估證據力。
- 建議：§4.2 列出 it.each 的各具名案例或明確標註「搜尋前綴」；TC-016-03 移除 mvp-state-machine 引用（或標為設計原型、支援性），只以伺服器狀態機測試與 order-commands 的並行 HTTP 測試（a）（b）作為依據，§1.4 也應註明該檔非生產程式路徑。

### T9 商品名稱的 XSS 純文字顯示未有任何案例（NFR-001）
- 位置：STS §4.2 TC-N01-01（STS.md:238）；商家 OrdersPage（web/src/merchant/OrdersPage.test.tsx:188-202）；學生詳情（web/src/student/pages.test.tsx:176-185）；no-dangerous-html（web/src/no-dangerous-html.test.ts:17-22）
- 需求編號：NFR-001
- 問題：NFR-001 明列「備註、商品名稱與原因都以純文字顯示」。現有 script 字串測試只放在備註與取消原因（商家 OrdersPage.test.tsx:192-193 的商品名是「蛋餅」；學生詳情的商品名是「雞腿飯」，pages.test.tsx:177-178；S2 亦只填備註）。商品名稱是商家可控、直接顯示給學生的欄位，學生菜單、購物車、訂單詳情、商家看板都沒有以 script 字串為名稱的斷言。no-html 測試僅掃描原始碼不得出現 dangerouslySetInnerHTML 字面字串（no-dangerous-html.test.ts:20），不能證明每個欄位都以文字節點呈現（其他寫入 DOM 的方式能繞過此掃描）。STS 預期卻宣稱三種文字皆以純文字顯示。
- 建議：在學生菜單與商家看板／詳情的 fixture 中以 `<script>` 或 `<img onerror>` 作為商品名稱，斷言文字可見且 container 內無 script／img 元素；no-html 掃描保留為支援性檢查，不再作為 TC-N01-01 的主要證據。

### T10 TC-N04-01 的橫向捲動只查 S2 學生兩頁，且桌面端未測 1024 下界（待確認代理環境的接受程度）
- 位置：STS §4.2 TC-N04-01（STS.md:241）、§4.3（STS.md:247）；e2e/playwright.config.ts:24-39；e2e/fixtures.ts:34-90；e2e/helpers.ts:178-182；scenario-2:44、66
- 需求編號：NFR-004
- 問題：expectNoHorizontalOverflow 全庫只有兩次呼叫，都在 S2 的學生購物車與學生訂單詳情；S1 的管理頁、S2～S5 的商家桌面頁、學生其餘頁面都沒有捲動斷言。桌面專案視窗為 1280×800，商家 desk context 亦固定 1280×800，未測 NFR-004 的 1024 下界。引擎方面桌機為 Playwright 的 Chromium（非 Edge／Chrome 實際 channel），手機 WebKit 為 Playwright WebKit（非 Safari 實機），desk() 在手機專案中仍另開 Chromium 桌面 context；§4.3 已披露此限制，但 TC-N04-01 預期文字寫「都通過，沒有橫向捲動」未標示部分覆蓋。
- 建議：預期文字改為「在三個 Playwright 代理專案通過（部分覆蓋，見 §4.3）」，並在各情境頁面呼叫 expectNoHorizontalOverflow，或至少補商家／管理頁於 1024 寬度與學生頁於 360 寬度的捲動檢查；若接受以 Chromium／WebKit 代理 Edge／Safari，應在追溯矩陣標示 NFR-004 為部分覆蓋並註明待確認。

### T11 TC-N06-01 標示含 E 層卻未引用任何 E 測試，且「每個操作」無操作清單
- 位置：STS §2 TC-N06-01（STS.md:114，層級 C、E）、§4.2（STS.md:242）；useAction（web/src/ui/useAction.test.tsx:8-30）；S1（scenario-1:20-25、35-40、72-77）、S2（scenario-2:49-56、98-103）、S5（scenario-5:47-52）
- 需求編號：NFR-006
- 問題：§4.2 只列 useAction、client、SettingsPage 三個 C／U 測試，沒有任何 S 情景，與 §2 的 E 層級不符。其實 E2E 已有 expectLoadingThenResult 覆蓋建立商家、建立帳號、接單開關、學生送單、商家備妥與學生取消（以 700ms 延遲確認先顯示處理中，helpers.ts:206-226），但未被引用。NFR-006 要求「每個操作」都顯示載入中／成功／失敗，目前證明力來自共用 hook 的單元測試與 SettingsPage 一個畫面的整合測試；商家接單／完成／拒單、商品新增與編輯等操作並未逐項對應到 hook 或 E 步驟。
- 建議：TC-N06-01 補引 S1、S2、S5 的 expectLoadingThenResult 步驟以支撐 E 層級，並將「每個操作」具體化為操作清單（登入、送單、取消訂單、接單、備妥、完成、拒單、接單開關、商品新增／編輯、商家／帳號建立），逐項對應所用 hook 與其測試；未逐項覆蓋者應改寫為「共用 useAction 的操作」並註明假設。

### T12 通過準則與 E 層證據不一致：略過定義衝突、results.json 合併舊結果
- 位置：STS §1.3（STS.md:29）、§4.1 通過準則（STS.md:158）、§4.3（STS.md:249）；e2e/reporter.ts:40-63；e2e/helpers.ts:13
- 需求編號：FR-023、NFR-004（§7 驗收展示的判定基礎）
- 問題：§4.1 先規定「任一個失敗或被略過，該案例就失敗」，同段又規定 E 層因環境未跑完算「無法判定」，兩種定義並存且未界定適用範圍：含 E 的 TC（TC-001-01、TC-009-03、TC-015-04、TC-018-01、TC-019-02、TC-023-02、TC-N01-01、TC-N04-01 等）在 CI 全綠時依前句應判失敗、依後句只能無法判定，STS 未定義最終呈現。證據面 reporter 在 onEnd 把當次結果與舊 results.json 合併（同情境＋引擎才取代，reporter.ts:52-56），若本次因環境失敗而沒有該情境的 onTestEnd，舊的 pass 仍留在檔案並計入 summary；證據目錄又固定為 2026-12-07（helpers.ts:13），與 §1.3 泛稱的 `mvp/acceptance/<日期>/` 不符，讀者無法分辨檔案是本次執行還是歷史殘留。另 §4.3 的支援性測試失敗時整條指令變紅，但不對應任何 TC，依 §4.1 無法判定歸屬。
- 建議：明確定義判定規則：U/I/C 以 CI 指令結果判定、含 E 的 TC 以「當次」E 執行證據判定（建議每次執行覆寫或帶 runId／時間戳過濾），並寫明無法判定僅適用於 E 層且不得沿用舊 results.json；證據路徑改為實際固定目錄或以執行日期產生；支援性測試定義為獨立 gate，其失敗不回溯改判個別 TC。
