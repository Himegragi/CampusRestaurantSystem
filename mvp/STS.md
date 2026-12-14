# 校園點餐系統 MVP 系統測試規格書（STS）

> v0.1｜2026-12-14｜格式依課程範本（CMS Test Case Specification）精簡｜需求以 [需求](./需求.md) 為準，設計見 [SDS](./SDS.md)

## 1 簡介

### 1.1 範圍

本文件列出 MVP 的系統測試案例（TC）。每個 TC 都對應 [需求](./需求.md) §5、§6 的需求編號，並由一個或多個**自動化測試**判定通過與否；沒有手動測試。需求 §2「不做」的項目不測。

讀者：組員（簽核與展示）、助教（從需求追到測試）。程式或需求改變時，先改本文件再改測試。

### 1.2 測試層級

| 代號 | 層級 | 工具 | 測什麼 |
| --- | --- | --- | --- |
| U | 單元 | Vitest、`node --test` | 純函式與狀態機，不連資料庫 |
| I | 整合 | Vitest + 真實 PostgreSQL | HTTP API、交易、列鎖、並行 |
| C | 元件 | Vitest + Testing Library（jsdom） | 前端畫面、前端驗證、輪詢、送單恢復 |
| E | 端對端 | Playwright | 需求 §7 的五個驗收展示，在執行中的系統上操作真實瀏覽器 |

### 1.3 執行方式

| 層級 | 指令 | CI |
| --- | --- | --- |
| U（mvp） | `node --test "mvp/**/*.test.ts"` | 是 |
| U、I（後端） | `cd server && npm test`（需 `DATABASE_URL`） | 是 |
| U、C（前端） | `cd web && npm test` | 是 |
| E | `e2e/run.ps1`（見 [e2e/README](../e2e/README.md)） | 否，本機執行；結果存在 `mvp/acceptance/<日期>/results.json` |

### 1.4 測試檔

下表的「簡稱」用在 §2～§4。

| 簡稱 | 檔案 |
| --- | --- |
| login-code-check | [server/src/identity/login-code-check.test.ts](../server/src/identity/login-code-check.test.ts) |
| identity.http | [server/test/identity.http.test.ts](../server/test/identity.http.test.ts) |
| identity.infra | [server/test/identity.infra.test.ts](../server/test/identity.infra.test.ts) |
| session-account | [server/test/identity.session-account.test.ts](../server/test/identity.session-account.test.ts) |
| menu.http | [server/test/menu.http.test.ts](../server/test/menu.http.test.ts) |
| stock-reservation | [server/test/stock-reservation.test.ts](../server/test/stock-reservation.test.ts) |
| orders.http | [server/test/orders.http.test.ts](../server/test/orders.http.test.ts) |
| order-commands | [server/test/order-commands.http.test.ts](../server/test/order-commands.http.test.ts) |
| state-machine | [server/test/order-state-machine.test.ts](../server/test/order-state-machine.test.ts) |
| mvp-state-machine | [mvp/orders/order-state-machine.test.ts](./orders/order-state-machine.test.ts) |
| db | [server/test/db.test.ts](../server/test/db.test.ts) |
| app.e2e | [server/test/app.e2e.test.ts](../server/test/app.e2e.test.ts) |
| LoginPage、App | [web/src/auth/LoginPage.test.tsx](../web/src/auth/LoginPage.test.tsx)、[web/src/app/App.test.tsx](../web/src/app/App.test.tsx) |
| AccountsPage、MerchantsPage | [web/src/admin/](../web/src/admin/) 下同名的 `.test.tsx` |
| SettingsPage、ProductsPage、商家 OrdersPage | [web/src/merchant/](../web/src/merchant/) 下同名的 `.test.tsx` |
| pages、submit | [web/src/student/pages.test.tsx](../web/src/student/pages.test.tsx)、[web/src/student/submit.test.tsx](../web/src/student/submit.test.tsx) |
| usePolling、useAction、client、format、no-html | [web/src/ui/](../web/src/ui/)、[web/src/api/client.test.ts](../web/src/api/client.test.ts)、[web/src/no-dangerous-html.test.ts](../web/src/no-dangerous-html.test.ts) |
| S1～S5 | [e2e/tests/](../e2e/tests/) 下的 `scenario-1`～`scenario-5` |

## 2 測試案例摘要

優先度：**高**＝驗收展示或資料一致性（超賣、重複訂單、越權）；**中**＝輸入檢查與畫面行為。

| ID | 標題 | 層級 | 優先度 |
| --- | --- | --- | --- |
| TC-001-01 | 正確驗證碼登入，第一次登入建立學生帳號 | I、E | 高 |
| TC-001-02 | 錯誤、逾期、已使用、已作廢的驗證碼不能登入 | U、I | 高 |
| TC-001-03 | 60 秒內重寄被拒 | I、C | 中 |
| TC-001-04 | 同一組碼輸錯第 5 次後作廢 | U、I | 高 |
| TC-002-01 | 未登入不能使用受保護功能 | I、C | 高 |
| TC-002-02 | 各角色只能做 §3 允許的事 | I | 高 |
| TC-002-03 | 不採信請求自己帶來的身分與商家編號 | I | 高 |
| TC-002-04 | 改編號拿不到別人的資料 | I | 高 |
| TC-002-05 | 帳號建立規則：一個商家一個帳號 | I、C | 中 |
| TC-004-01 | 建立商家後資料正確，預設暫停接單 | I、C | 中 |
| TC-004-02 | 商家名稱空白或超過 30 字被拒 | I、C | 中 |
| TC-005-01 | 暫停接單時送單被拒，重新開啟後可送單 | I | 高 |
| TC-005-02 | 送單與暫停同時發生，以當下設定判斷 | I | 高 |
| TC-007-01 | 商品單價邊界值 | I、C | 中 |
| TC-007-02 | 商品名稱長度邊界值 | I、C | 中 |
| TC-007-03 | 下架商品不在學生菜單，舊購物車送單被拒 | I | 高 |
| TC-007-04 | 不能修改其他商家的商品 | I | 高 |
| TC-009-01 | 可用量輸入範圍 0～9,999 | I | 中 |
| TC-009-02 | 同一商品多筆明細合併計算 | U、I | 高 |
| TC-009-03 | 同時搶最後 1 份，只有 1 人成功 | I、E | 高 |
| TC-009-04 | 可用量 0 仍維持上架，但不能加入購物車 | C | 中 |
| TC-009-05 | 加回不受 9,999 上限限制 | I | 中 |
| TC-010-01 | 修改菜單不影響已成立訂單 | I | 高 |
| TC-011-01 | 加入其他商家商品前要確認並清空 | C | 中 |
| TC-011-02 | 數量與備註的邊界值 | C、I | 中 |
| TC-012-01 | 合計等於各筆小計之和，由伺服器計算 | I、C | 高 |
| TC-013-01 | 價格或名稱改變時拒絕送單並回傳最新資料 | I | 高 |
| TC-013-02 | 學生確認新價格後可以送出 | C、I | 高 |
| TC-014-01 | 任一項檢查不符，整單不成立且可用量不變 | I、C | 高 |
| TC-015-01 | 同一送單識別重送只成立一張訂單 | I | 高 |
| TC-015-02 | 同一送單識別同時送出只成立一張訂單 | I | 高 |
| TC-015-03 | 回應遺失後先查證，不重複送單 | C、I | 高 |
| TC-015-04 | 連點送出只成立一張訂單（驗收展示 4） | E | 高 |
| TC-016-01 | 依狀態表轉換，保存每次轉換時間 | U、I | 高 |
| TC-016-02 | 不在狀態表上的轉換一律拒絕 | U | 高 |
| TC-016-03 | 兩個操作同時發生，只有一方成功 | U、I、C | 高 |
| TC-017-01 | 學生只能取消待商家確認的訂單 | I | 高 |
| TC-017-02 | 拒單與商家取消必須填原因（1～100 字） | I、C | 中 |
| TC-018-01 | 待商家確認的訂單被取消或拒單時加回可用量 | I、E | 高 |
| TC-018-02 | 重複或同時取消只加回一次 | I | 高 |
| TC-018-03 | 接單後取消、完成、未取都不加回 | U、I | 高 |
| TC-019-01 | 取餐碼錯誤不能完成 | I、C | 高 |
| TC-019-02 | 只有下單學生看得到取餐碼 | I、C、E | 高 |
| TC-020-01 | 只有可取餐的訂單能標記未取 | I | 中 |
| TC-021-01 | 學生只查得到自己的訂單 | I、C | 高 |
| TC-021-02 | 商家只查得到所屬訂單，可依狀態篩選 | I、C | 高 |
| TC-023-01 | 頁面在前景時定時更新 | C | 中 |
| TC-023-02 | 商家接單與學生送單 10 秒內出現在對方頁面 | E | 高 |
| TC-N01-01 | 備註、商品名稱、原因以純文字顯示 | U、C、E | 高 |
| TC-N01-02 | 錯誤訊息與日誌不含驗證碼與取餐碼 | I | 高 |
| TC-N01-03 | Session cookie 屬性 | I | 中 |
| TC-N04-01 | 手機 360 px 與桌面瀏覽器可完成驗收展示 | E | 中 |
| TC-N06-01 | 操作顯示載入中、成功或失敗，伺服器確認前不顯示成功 | C、E | 中 |
| TC-DR-01 | 金額為整數元，時間為 `Asia/Taipei` | I、C | 中 |

## 3 需求追溯矩陣

需求 §5、§6 的每一條都要出現在這裡。

| 需求 | 測試案例 |
| --- | --- |
| FR-001 | TC-001-01～04 |
| FR-002 | TC-002-01～05、TC-007-04、TC-021-01～02 |
| FR-004 | TC-004-01～02 |
| FR-005 | TC-005-01～02、TC-014-01 |
| FR-007 | TC-007-01～04 |
| FR-009 | TC-009-01～05 |
| FR-010 | TC-010-01 |
| FR-011 | TC-011-01～02 |
| FR-012 | TC-012-01 |
| FR-013 | TC-013-01～02 |
| FR-014 | TC-014-01 |
| FR-015 | TC-015-01～04 |
| FR-016 | TC-016-01～03 |
| FR-017 | TC-017-01～02 |
| FR-018 | TC-018-01～03 |
| FR-019 | TC-019-01～02 |
| FR-020 | TC-020-01 |
| FR-021 | TC-021-01～02 |
| FR-023 | TC-023-01～02 |
| NFR-001 | TC-N01-01～03、TC-002-01～04 |
| NFR-002 | TC-009-03、TC-015-02、TC-016-03、TC-018-02 |
| NFR-004 | TC-N04-01 |
| NFR-006 | TC-N06-01 |
| NFR-007 | TC-019-02 |
| DR-001、DR-002 | TC-DR-01、TC-012-01 |
| DC-001、DC-002 | 不需測試：系統沒有多校園設定，也沒有付款功能 |

## 4 測試案例細節

### 4.1 各案例共用的規定

範本中每個案例的「前置條件、測試程序、通過準則、相依」在本系統都相同，統一寫在這裡；§4.2 只寫各案例不同的目的、輸入、預期結果與自動化測試。

- **前置條件**：I 層用測試專用的 PostgreSQL，每個測試檔自己建立資料，不依賴其他案例；時間用 `FixedClock` 固定；信件用 `RecordingEmailSender` 記錄，不真的寄出。E 層用 Docker Compose 啟動完整系統與 Mailpit，`globalSetup` 建立第一位管理員；每次執行使用帶時間戳的信箱與商家名稱。
- **測試程序**：執行 §1.3 的指令。測試自己建立輸入、送出請求或操作畫面、比對結果，不需要人操作。
- **通過準則**：案例列出的每個自動化測試都通過，該案例才算通過；任一個失敗或被略過，該案例就失敗。TC-023-02 另外要求量測值不超過 10,000 ms。E 層因環境問題（容器沒有啟動、port 被佔用）沒有跑完時，結果算「無法判定」，修好環境後重跑。
- **相依**：案例之間沒有執行順序的相依。E 層的 S2～S5 需要 S1 建立的同類資料，但各情境會自己建立。
- **測試資料**：邊界值直接寫在測試裡（例如單價 0、1、9999、10000、1.5），不另外準備資料檔。

### 4.2 各案例

自動化測試的寫法是「簡稱 › 測試名稱」，測試名稱與程式中的名稱一字不差，方便搜尋。

#### 帳號（FR-001、FR-002、FR-004）

| ID | 目的與輸入 | 預期結果 | 自動化測試 |
| --- | --- | --- | --- |
| TC-001-01 | 沒有帳號的信箱寄碼，用收到的碼兌換 | 202 並寄出 6 位數驗證碼；兌換後建立學生帳號與 Session | identity.http › 首次寄碼 202 空本文，信件含 6 位碼與 10 分鐘；identity.http › MATCH：建立學生帳號與 Session，之後重送同一組碼為 INVALID 且不變更資料；S2 |
| TC-001-02 | 用不存在、已到期、已使用、重寄後作廢的碼兌換；兩個請求同時兌換同一組正確碼 | 一律 422 且不寫入資料；同時兌換時只有一個成功、只有一筆 Session | login-code-check › 缺列、已使用、恰好到期或已錯五次，一律無效；identity.http › INVALID：缺列與到期都回 422，且不寫入任何資料；identity.http › 恰滿 60 秒可重寄：舊碼作廢，新碼只能登入一次；identity.http › 兩次同時兌換同一組正確碼：一個 200、一個 422，只有一筆 Session |
| TC-001-03 | 寄碼後第 59.5 秒、恰滿 60 秒重寄；兩個首次寄碼同時送出 | 59.5 秒回 429 與 `Retry-After: 1`，不寄信；60 秒可重寄；同時送出時只寄一封；畫面依 `Retry-After` 倒數 | identity.http › 59.5 秒重寄 429、Retry-After: 1，舊碼保留且不寄信；identity.http › 兩個首次並行請求：只寄出一封，一個 202、另一個 429 且 Retry-After: 60；LoginPage › 429 依 Retry-After 倒數，歸零後可重寄 |
| TC-001-04 | 同一組碼連續輸錯 5 次後再輸入正確碼 | 前 4 次錯誤後正確碼仍有效；第 5 次錯誤後正確碼也回 422 | login-code-check › 有效期限前且已錯四次，仍區分相符與不符；identity.http › MISMATCH：前 5 次有效輸錯各提交 +1，第 6 次不再加計；之後正確碼也是 422 |
| TC-002-01 | 不帶 Session 呼叫每個受保護端點；Session 過期；登出後再用舊 cookie | 一律 401；前端導向登入頁 | identity.http › 沒有 Session 時每個受保護端點都回 401；identity.http › Session 24 小時後到期回 401；identity.http › 登出：204、清除 cookie，再用舊 cookie 回 401；App › 未登入一律到 #/login |
| TC-002-02 | 學生、商家、管理員分別呼叫管理、商家、學生端點 | 只有 §3 允許的角色成功，其他回 403 | identity.http › 三種角色呼叫 /auth/me 與 /admin/*；menu.http › 角色與登入檢查；orders.http › 商家、管理員、未登入不能用學生端點；order-commands › 角色：學生呼叫商家端點、管理員呼叫兩邊、未登入都被擋 |
| TC-002-03 | 請求本文夾帶 `role`、`merchantId` | 一律忽略，以 Session 的身分為準 | identity.http › 請求本文帶的角色與商家編號一律忽略；menu.http › A 新增的商品歸 A，夾帶 B 的 merchantId 無效 |
| TC-002-04 | 商家 A 用 B 的商品編號或訂單編號；學生用別人的訂單編號 | 回 404，資料不變 | menu.http › 更新 A 的商品不影響 A 的其他商品；A 改 B 的商品得 404；order-commands › 跨商家、跨學生一律 404，訂單不變；orders.http › 他人的、不存在的、格式錯誤的編號都回 404 |
| TC-002-05 | 管理員為同一商家建立第二個帳號、用重複信箱建立帳號；部署時建立第一位管理員 | 409（`MERCHANT_HAS_ACCOUNT`、`EMAIL_TAKEN`）並顯示伺服器訊息；重複執行建立管理員不會產生第二筆 | identity.http › 管理員建立帳號：201、重複商家 409、ADMIN 帶 merchantId 400、不存在商家 404、重複信箱 409；session-account › 同一商家第二個帳號 409 MERCHANT_HAS_ACCOUNT；AccountsPage › 409 MERCHANT_HAS_ACCOUNT 顯示伺服器訊息；identity.infra › 建立管理員、正規化信箱，重複執行冪等 |
| TC-004-01 | 建立商家，填或不填位置與取餐說明 | 讀回的資料與輸入相同；空白的選填欄位存成 null；接單開關為暫停 | menu.http › 建立後讀回完整資料，新商家不接單；menu.http › 選填欄位可省略或空白，存成 null；MerchantsPage › 新增商家只送有填的欄位，之後重新載入並顯示暫停接單 |
| TC-004-02 | 名稱空白、30 字、31 字；位置與取餐說明 101 字 | 30 字可以；空白、31 字、101 字被拒，前端不送請求 | menu.http › 名稱與長度限制（以字元計）；MerchantsPage › 名稱 31 字被擋下，不送請求 |

#### 菜單（FR-005、FR-007、FR-009）

| ID | 目的與輸入 | 預期結果 | 自動化測試 |
| --- | --- | --- | --- |
| TC-005-01 | 暫停接單後送單，重新開啟後再送 | 暫停時回 `MERCHANT_NOT_ACCEPTING`、可用量不變；開啟後成功 | stock-reservation › 暫停接單與不存在的商家都回 MERCHANT_NOT_ACCEPTING，庫存不變；orders.http › MERCHANT_NOT_ACCEPTING；menu.http › 切換後 GET /merchants 反映 |
| TC-005-02 | 送單交易與暫停交易同時進行，兩種先後順序 | 送單先鎖商家：送單成功，之後的送單被拒；暫停先更新：送單等待，暫停提交後被拒 | stock-reservation › 送單先鎖商家：暫停更新等到送單提交後才完成，之後的送單被拒；stock-reservation › 暫停先更新且未提交：送單等待，暫停提交後被拒，庫存不變 |
| TC-007-01 | 單價 0、-1、1、9999、10000、1.5 | 1 與 9999 可以儲存，其他被拒；前端擋下 0、10000、1.5 | menu.http › 單價範圍與型別；ProductsPage › 單價 0、10000、1.5 在前端擋下 |
| TC-007-02 | 商品名稱空白、50 字、51 字 | 50 字可以，空白與 51 字被拒 | menu.http › 名稱長度；ProductsPage › 名稱超過 50 字被擋下 |
| TC-007-03 | 下架商品；用含下架商品、其他商家商品、不存在商品的購物車送單 | 學生菜單沒有下架商品；送單回 `PRODUCT_UNAVAILABLE`，可用量不變 | menu.http › 下架商品不在公開菜單，但在商家列表；listed 預設為 true；stock-reservation › 下架、其他商家、不存在的商品都是 PRODUCT_UNAVAILABLE；orders.http › PRODUCT_UNAVAILABLE（扣減一起回滾） |
| TC-007-04 | 商家 A 修改商家 B 的商品 | 404，B 的商品不變 | menu.http › 更新 A 的商品不影響 A 的其他商品；A 改 B 的商品得 404 |
| TC-009-01 | 可用量 -1、0、9999、10000、1.5；直接寫入資料庫違規值 | 0 與 9999 可以，其他被拒；資料庫 CHECK 也擋下 | menu.http › 範圍 0～9999 的整數；menu.http › 直接寫入違規值會失敗 |
| TC-009-02 | 可用量 3，同一商品兩筆各 2 份 | 整單 `INSUFFICIENT_STOCK`，可用量仍為 3 | stock-reservation › 同商品加總、不同商品保留，並依編號排序；stock-reservation › 同商品兩筆各 2、可用 3：INSUFFICIENT_STOCK available 3，庫存不變 |
| TC-009-03 | 可用量 1，10 筆送單同時進行；兩張訂單以相反明細順序同時送出 | 恰好 1 筆成功，可用量最後為 0，不為負；不會死結；E2E 兩位學生只有一位成功 | stock-reservation › 10 筆並行搶最後 1 份：恰好 1 筆成功，最終 0；stock-reservation › 相反明細順序 (A,B) 與 (B,A) 並行不會死結，總量一致；db › FOR UPDATE 列鎖讓並行扣減只有一個成功；S3 |
| TC-009-04 | 可用量設為 0 | 商品仍為上架；學生菜單顯示售完，不能加入購物車 | ProductsPage › 可用量歸零後仍是上架；pages › 菜單：售完商品不能加入；商家暫停時顯示橫幅 |
| TC-009-05 | 可用量 9999 的商品，取消一張含該商品的待確認訂單 | 加回後超過 9999；已下架的商品也加回 | stock-reservation › 加回後可超過 9999；order-commands › 商品已下架或可用量被設為 9999，仍加回（9999 + q） |

#### 點餐與送單（FR-010～FR-015）

| ID | 目的與輸入 | 預期結果 | 自動化測試 |
| --- | --- | --- | --- |
| TC-010-01 | 訂單成立後修改商品名稱、單價與商家名稱 | 訂單內容不變 | orders.http › 改商品名稱、單價與商家名稱後，訂單不變 |
| TC-011-01 | 購物車有 A 商家商品時加入 B 商家商品，選擇不確認與確認 | 不確認：保留原購物車；確認：清空後加入新商品 | pages › 加入其他商家的商品要先確認；取消則保留原購物車；pages › 確認後清空舊購物車並加入新商品 |
| TC-011-02 | 數量 0、1.5、20、21；備註 100 字（含 emoji 等代理對）與 101 字 | 數量 0、21、1.5 被拒且不改購物車；備註 100 字可以送出，101 字被拒 | pages › 數量 0、21、1.5 被拒（顯示訊息，不改購物車）；pages › 菜單加入購物車時數量 0 與 21 也被拒；pages › 合計等於各筆小計之和；備註超過 100 個字（以 code point 計）被拒；可移除明細；orders.http › 備註 100 個字元（含代理對）可通過，20 筆也可 |
| TC-012-01 | 前端夾帶錯誤的小計與合計送單 | 伺服器自行計算，合計等於各筆小計之和；畫面合計也相同 | orders.http › 小計與合計由伺服器計算，前端夾帶的金額無效；pages › 合計等於各筆小計之和；備註超過 100 個字（以 code point 計）被拒；可移除明細 |
| TC-013-01 | 商品改價或改名後，用舊資料送單 | 409 `PRICE_CHANGED` 並附新名稱與新價格，可用量不變 | stock-reservation › 同商品兩筆預期單價 50、60，現價 60：整單 PRICE_CHANGED，庫存不變；stock-reservation › 名稱變更回 PRICE_CHANGED 並附新名稱；orders.http › PRICE_CHANGED |
| TC-013-02 | 收到 `PRICE_CHANGED` 後學生確認新價格 | 畫面顯示新價格；確認後以新價格與新的送單識別送出並成立 | submit › 收到 409 PRICE_CHANGED 顯示新價格；確認後以新價格與新的 Idempotency-Key 送出並成立；stock-reservation › 兩筆都預期 60：成功，按總數扣減，快照為 60 |
| TC-014-01 | 分別造成暫停接單、商品不可用、改價、可用量不足、資料庫錯誤 | 每一種都不成立訂單、可用量不變、回傳原因；同時有多種原因時回 `PRODUCT_UNAVAILABLE`；畫面標示受影響的明細 | orders.http › MERCHANT_NOT_ACCEPTING；orders.http › PRODUCT_UNAVAILABLE（扣減一起回滾）；orders.http › PRICE_CHANGED；orders.http › INSUFFICIENT_STOCK；orders.http › 資料庫錯誤：500 INTERNAL_ERROR、可用量不變、日誌有原識別；stock-reservation › 不可用與價格變動並存時只回 PRODUCT_UNAVAILABLE；stock-reservation › 保留成功後呼叫端回滾，庫存不變；submit › INSUFFICIENT_STOCK：標示受影響的明細 |
| TC-015-01 | 用同一送單識別送兩次；兩位學生用相同識別 | 第二次回 200 與相同主體，可用量只扣一次；不同學生各自成立訂單 | orders.http › 重送同識別回 200 與相同主體，可用量只扣一次；orders.http › 不同學生可用相同識別，各有自己的訂單 |
| TC-015-02 | 同一送單識別同時送出 | 只成立一張訂單 | orders.http › 同識別並行 POST，… （`it.each` 產生的所有組合） |
| TC-015-03 | 送單回應遺失後重新整理；10 分鐘內外重試；兩個分頁同時送出 | 先查詢原識別，查得到就顯示原單；10 分鐘內只用原識別與原內容重試，之後只查詢；兩個分頁沿用同一個識別 | submit › 回應遺失（斷線）後重新整理：只發 GET /orders/by-submission/:key 並找到原單；submit › 查詢得到 404：保留識別，不重送；submit › 未滿 10 分鐘可用原識別與原內容重試；恰滿 10 分鐘與之後只能查詢；submit › 兩個分頁：分頁 2 按送出沿用分頁 1 的識別；orders.http › 送單前 404、送單後 200 |
| TC-015-04 | 學生連點送出、送單回應遺失 | 只成立一張訂單，可用量只扣一次 | S4 |

#### 訂單處理（FR-016～FR-023）

| ID | 目的與輸入 | 預期結果 | 自動化測試 |
| --- | --- | --- | --- |
| TC-016-01 | 依序接單、備妥、核對取餐碼完成 | 每一步都成功，各轉換時間只寫一次 | state-machine › %s 對 %s 做 %s → %s（`it.each` 的每一列）；order-commands › 待確認 → 製作中 → 可取餐 → 已完成，每個時間欄位只寫一次，其他欄位為 null |
| TC-016-02 | 列舉所有「狀態 × 動作 × 角色」組合 | 不在狀態表上的全部拒絕；管理員不能做任何轉換；終止狀態不再改變 | state-machine › 其餘「狀態 × 動作 × 角色」全部拒絕（含終止狀態）；state-machine › ADMIN 什麼都不能做；state-machine › 終止狀態不再改變 |
| TC-016-03 | 商家接單與學生取消同時發生；兩個商家分頁同時備妥與取消；用舊畫面的狀態操作 | 只有一方成功，另一方 409 並附目前狀態；畫面顯示「訂單狀態已改變」並重新查詢 | order-commands › 並行（a）：商家接單與學生取消同一張待確認訂單，只有一方成功；order-commands › 並行（b）：兩個商家分頁對製作中訂單分別 ready 與 cancel，只有一方成功；order-commands › expectedStatus 與目前不符 → 409 並附目前狀態；state-machine › 預期狀態與目前狀態不同一律回 null（即使轉換本身合法）；mvp-state-machine 的 3 個測試；商家 OrdersPage › 409 顯示「訂單狀態已改變」並立刻重新查詢；pages › 取消時收到 409：顯示「訂單狀態已改變」並更新為實際狀態 |
| TC-017-01 | 學生取消製作中的訂單 | 409，訂單不變 | order-commands › 學生取消製作中訂單 → 409 |
| TC-017-02 | 拒單與商家取消時原因缺少、空白、100 字（含全形）、101 字 | 100 字可以，其他 400；前端沒填原因時不送請求；記錄取消者與原因 | order-commands › 拒單與商家取消缺原因、空白、101 字 → 400；100 字（含全形）可；order-commands › cancelled_by 與 cancel_reason：學生取消 STUDENT、拒單與商家取消 MERCHANT；商家 OrdersPage › 拒單沒有原因時在前端擋下，不送請求 |
| TC-018-01 | 學生取消、商家拒單含兩種商品的待確認訂單 | 只加回這張訂單的合併數量，其他商品不變 | order-commands › 學生取消與商家拒單：只加回訂單的合併數量（雞腿飯 2+3、紅茶 1），其他商品不變；stock-reservation › 加回合併後的數量，下架商品也加回；S5 |
| TC-018-02 | 同一張訂單先後取消兩次；兩個取消同時送出 | 第二個回 409，可用量只加回一次 | order-commands › 重複取消：第二次 409，只加回一次；order-commands › 兩個並行取消：一個 200、一個 409，只加回一次 |
| TC-018-03 | 從製作中、可取餐取消；完成；未取 | 可用量都不變 | order-commands › 商家從製作中、可取餐取消不加回；完成、未取也不加回；state-machine › 只有待商家確認 → 已取消才加回 |
| TC-019-01 | 商家輸入錯誤取餐碼，再輸入正確取餐碼 | 錯誤時 422、狀態不變、訊息不含取餐碼；正確時變成已完成 | order-commands › 錯誤取餐碼 → 422，狀態不變，訊息不含任一取餐碼；正確 → 已完成；商家 OrdersPage › 完成：取餐碼錯誤顯示 422 訊息並保留對話框，正確則完成 |
| TC-019-02 | 讀取商家訂單清單與每個操作的回應；學生讀取自己的訂單 | 商家端沒有取餐碼與學生電子郵件；學生看得到取餐碼 | order-commands › 商家清單與每個操作回應都沒有取餐碼與學生欄位；學生看得到取餐碼；商家 OrdersPage › 顯示訂單內容，且沒有取餐碼；pages › 詳情顯示取餐碼、明細與小計；備註以純文字顯示；S2 |
| TC-020-01 | 對各狀態的訂單標記未取 | 只有可取餐成功，備妥時間與未取時間都保留 | order-commands › 只有可取餐可標記未取，備妥時間與未取時間都保留 |
| TC-021-01 | 學生查詢訂單清單與別人的訂單 | 只列自己的訂單，新到舊，每頁 20 筆；查別人的訂單 404 | orders.http › 只列自己的訂單，新到舊，每頁 20 筆；orders.http › 別的學生查不到；pages › 滿 20 筆時可翻到下一頁 |
| TC-021-02 | 商家查詢訂單清單，切換狀態篩選 | 只含所屬商家的訂單；預設顯示三個進行中狀態；可多選篩選；不認得的狀態 400 | order-commands › 商家清單：只含所屬訂單、新到舊、預設三個狀態、可多選篩選、不認得的狀態 400；商家 OrdersPage › 預設狀態篩選，切換後 status 參數改變並重新查詢 |
| TC-023-01 | 訂單頁開著，時間經過、切回前景、網路恢復 | 每 5 秒查詢一次；回到前景或網路恢復時立刻查詢；連續兩次失敗才顯示資料可能過時 | usePolling › 立刻查一次，之後每 5 秒查一次；usePolling › 回到前景時立刻查詢；usePolling › 網路恢復（online）時立刻查詢；usePolling › 連續兩次失敗才 stale，成功後清除；商家 OrdersPage › 5 秒輪詢後出現新訂單；pages › 訂單列表每 5 秒更新；下一頁依 page 查詢 |
| TC-023-02 | 學生送單後量測商家看板出現新訂單的時間；商家接單後量測學生頁顯示製作中的時間 | 兩個量測值都不超過 10,000 ms | S2（量測值寫在 `results.json` 的 `timings`） |

#### 非功能需求（NFR、DR）

| ID | 目的與輸入 | 預期結果 | 自動化測試 |
| --- | --- | --- | --- |
| TC-N01-01 | 備註、原因含 `<script>` | 以純文字顯示，不執行；前端程式不使用 `dangerouslySetInnerHTML` | no-html › web/src 不使用 dangerouslySetInnerHTML；商家 OrdersPage › 備註與原因以純文字顯示；pages › 詳情顯示取餐碼、明細與小計；備註以純文字顯示；S2 |
| TC-N01-02 | 造成各種 4xx、5xx 錯誤；登入與送單成功 | 回應與日誌都不含驗證碼、取餐碼、Session 編號；未知例外不洩漏內部訊息 | identity.http › 任何 4xx、5xx 回應都不含驗證碼；identity.http › 日誌不含驗證碼與 Session 編號；orders.http › 成功的日誌：201 附訂單編號，不含取餐碼；app.e2e › 未知例外回 500 且不洩漏訊息 |
| TC-N01-03 | 登入成功 | Session cookie 的屬性與 SDS 相同，回應主體不含 Session 編號 | identity.http › Set-Cookie 屬性完全相符，主體不含 Session 編號 |
| TC-N04-01 | 驗收展示在三個執行環境 | S1 在桌面 Chromium 1280×800 通過；S2～S5 在手機 Chromium 與手機 WebKit（寬 360 px）都通過，沒有橫向捲動 | S1～S5（Playwright 的 3 個 project） |
| TC-N06-01 | 操作執行中、成功、失敗、斷線、逾時 | 先顯示「處理中」，伺服器回應後才顯示成功；斷線或逾時顯示「連線中斷，結果未確認」 | useAction › 執行中為 loading，回應後才成功；useAction › ApiError 顯示伺服器訊息，NetworkError 顯示結果未確認；client › fetch 失敗拋出 NetworkError「連線中斷，結果未確認」；SettingsPage › 伺服器回應後才切換並顯示結果；SettingsPage › 網路錯誤時顯示「連線中斷，結果未確認」且不切換 |
| TC-DR-01 | 顯示金額與時間；查詢資料庫連線時區 | 金額為整數元；資料庫連線與畫面時間都是 `Asia/Taipei` | db › 連線時區為 Asia/Taipei；format › 金額；format › 時間用台北時區 |

### 4.3 假設與限制

- NFR-004 的 Edge 和 Chrome 都使用 Chromium 引擎，所以只用 Chromium 測試；手機 Safari 用 Playwright 的 WebKit 模擬，不是實機。
- NFR-001 的 HTTPS 由 E 層經 `https://localhost` 操作來確認；憑證是自簽的。
- 不在 §2 的測試（資料庫遷移、健康檢查、靜態檔快取、時鐘、API client 的基本行為）是支援性測試，不列為案例，但仍在 CI 執行。

## 附錄 A 修改紀錄

| 版本 | 日期 | 作者 | 說明 |
| --- | --- | --- | --- |
| 0.1 | 2026-12-14 | Claude Code（AI 草稿） | 依需求 v1.0 與 `feat/mvp-acceptance` 上的測試建立 |

## 附錄 B 參考文件

| 文件 | 位置 |
| --- | --- |
| MVP 需求 v1.0 | [需求](./需求.md) |
| MVP SDS | [SDS](./SDS.md) |
| 驗收展示結果 | `mvp/acceptance/2026-12-07/results.json` |
| 用語 | [CONTEXT.md](../CONTEXT.md) |

## 附錄 C 核准

以下組員確認已讀過本規格，同意以上測試案例足以驗收 MVP。之後修改本文件，要再經以下組員同意。

| 姓名 | 角色 | 日期 |
| --- | --- | --- |
| 【待填】 | 【待填】 | 【待填】 |
| 【待填】 | 【待填】 | 【待填】 |
