Claude Code（Claude Opus 5.5）
3c77530

Important 0 則、Nit 4 則、Pre-existing 0 則

待審範圍：`git diff feat/mvp-orders...feat/mvp-web`（PR #22）。依據：SDS 2.2、2.4 設計決策、3.1～3.3 的畫面與 API 契約、需求 5、6。

沒有 Important。`web/src/student/submit.ts` 逐條對照 SDS 3.3.2「前端恢復送單」：送出前用 `GET /auth/me` 比對帳號、從 localStorage 重讀、已有識別就只查詢、先存識別再 POST、逾時／斷線／5xx 標記結果待確認、10 分鐘以 `>=` 判斷、從未結果不明才清除識別並處理 `PRICE_CHANGED`。`usePolling` 的跳過、4 秒逾時、連續兩次失敗、丟棄舊回應、回到前景與 `online` 立即查詢都有實作與測試。商家看板不顯示取餐碼，所有伺服器文字都以純文字顯示。

## Nit

**P1｜Nit｜畫面用語與 360 px 導覽列：`web/src/student/StudentShell.tsx:34`、`web/src/student/CartPage.tsx:210,215`、`web/src/student/MenuPage.tsx:43`、`web/src/student/MerchantListPage.tsx`、`web/src/merchant/OrdersPage.tsx:156-157`、`web/src/merchant/ProductsPage.tsx`、`web/src/merchant/MerchantShell.tsx`、`web/src/merchant/SettingsPage.tsx`**

- 問題：畫面用了 CONTEXT.md 標為 _Avoid_ 的「店家」「總額」「品項」「可供應量」「無庫存」，學生導覽列用「待確認」（只能用於「結果待確認」）。改成「結果待確認」後，360 px 寬時導覽列會把「購物車」擠成直排（NFR-004）。
- 依據：AGENTS.md 寫作規則、CONTEXT.md；NFR-004。
- 現況：#23 已修正這些問題，但改在 `feat/mvp-acceptance`。依 #18「3. 修改改在哪一層」，應改在本分支，再往上合併。
- 建議：把 #23 對 `web/src/` 的修改（含 `student.css` 與測試）移到 `feat/mvp-web`，再依序合併到 `feat/mvp-acceptance`。

**P2｜Nit｜`web/src/student/submit.ts:73-75`（待確認）**

- 問題：`queryKey` 一查詢就把識別標成結果待確認。分頁 1 的 POST 還在送、分頁 2 開啟購物車時會自動查詢，分頁 1 之後收到的 409（例如 `PRICE_CHANGED`）就被當成「之前結果不明」，學生必須先放棄這次送單才能改用新價格。SDS 3.3.2 定義的結果不明只有「逾時、斷線或 5xx」。
- 影響：只會讓流程較保守，不會重複成立訂單。程式註解（第 74 行）說明是刻意的，因為重新整理時 POST 可能還沒結束。
- 建議：由組員決定是否接受。接受的話，把理由寫進 PR 說明；不接受的話，改成只在頁面載入時查詢才標記。

**P3｜Nit｜`web/src/student/CartPage.tsx:255-261`**

- 問題：`readHasPending` 直接讀 `localStorage`，繞過 `storage.ts` 的格式檢查與記憶體備援。localStorage 不能用時，進頁面與恢復連線都不會查詢。
- 建議：改用 `readPending(accountId) !== null`。

**P4｜Nit｜`server/.dockerignore`**

- 問題：build context 改成 repo 根目錄後，Docker 只讀根目錄的 `.dockerignore`，`server/.dockerignore` 已不再生效。
- 建議：刪除，以免之後有人改錯檔。

## 驗證表對應（SDS 3.3.6 前端列）

| 列 | 測試 |
| --- | --- |
| FR-011 | `pages.test.tsx` 換商家確認／取消、數量 0／21／1.5、備註 101 字 |
| FR-013 | `submit.test.tsx` 改價後確認並以新識別送出；首送逾時、原識別重試得 `PRICE_CHANGED` 不發新識別的 POST |
| FR-015 結果查證、帳號與購物車、放棄送單 | `submit.test.tsx` 重新整理只發 GET、404 保留、10 分鐘邊界、A／B 帳號、畫面帳號不同就重新載入、兩個分頁、首次 409 可修改、結果待確認後 409 保留、放棄後用新識別 |
| FR-023 | `usePolling.test.tsx` 4 秒逾時、切換條件丟棄舊回應；10 秒量測在 #23 |
| 3.1.6 FR-001 前端重開頁收到 429 | `LoginPage.test.tsx` |
| NFR-001、NFR-006 | `no-dangerous-html.test.ts`、`useAction.test.tsx` |

沒有缺少測試的列。

## 其他檢查項目

- 權限：路由依 `/auth/me` 的角色進入對應畫面；授權仍由伺服器判斷。
- 洩漏：商家畫面與 API 型別都沒有取餐碼與學生資料。
- 錯誤處理：伺服器錯誤直接顯示 `message`；沒有回應時一律顯示「連線中斷，結果未確認」。
