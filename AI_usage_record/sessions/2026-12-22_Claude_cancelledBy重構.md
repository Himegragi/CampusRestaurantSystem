# cancelledBy 巢狀三元運算子重構紀錄

整理日期：2026-12-22

工具：Claude Code（VS Code 擴充功能），模型 `claude-opus-5-5`。對話時間：2026-12-22 21:13 起（台北時間），共 6 組問答。

本檔收錄使用者提問與 AI 回覆的重點；未收錄讀檔、搜尋、指令執行等工具呼叫的完整輸出，也未收錄模型的內部推理。

## 內容概要

- 針對 `server/src/orders/order.service.ts` 中 `cancelledBy` 的巢狀三元運算子（Code Smell：Nested Conditional），以 Extract Function 抽出模組層級函式 `resolveCancelledBy()`。
- 重構前後都執行 `npm test` 與 `npm run typecheck`，結果相同：型別檢查無錯誤，17 個測試檔、197 項測試全數通過。
- 未修改任何測試。第 1 組問答只改工作區；第 2 組依使用者要求開分支、commit 並開 PR（#27），commit 與 PR 都不列 AI 為共同作者，未 merge。
- 第 3、4 組審查使用者人工抽出的 `buildOrderItems()`（Long Method → Extract Function），把 `ReserveOk` 改成 `type` 匯入後另開分支與 PR（#28），同樣不列 AI 為共同作者、未 merge。
- 第 5、6 組對照期末要求檢查專案現況，新增重構說明（命名第三個 code smell：Primitive Obsession）與一頁 AI 使用紀錄草稿（#30），並把 #27、#28 說明中的名稱改成講義 Ch.9 的說法（Complex Conditionals、Extract Method）。

---

## 1. 重構 order.service.ts 第 174 行的 cancelledBy

提問時間：**2026-12-22 21:13:36 +08:00**（原始 UTC `2026-12-22T13:13:36.532Z`）。

**使用者提問**

> 請針對 server/src/orders/order.service.ts 第 174 行 cancelledBy 的巢狀三元運算子進行重構。
>
> Code Smell：Nested Conditional
> Refactoring Technique：Extract Function
>
> 請將判斷邏輯獨立成 resolveCancelledBy()。
>
> 要求：
> 1. 保持原有業務邏輯與型別安全。
> 2. 不得修改任何測試。
> 3. 不得修改其他無關程式碼。
> 4. 重構前後執行 npm test 和 npm run typecheck。
> 5. 提供 Before、After、Git Diff。
> 6. 解釋重構原因及改善效果。
> 7. 保留 AI 使用紀錄。
> 8. 不得自行 Merge。

**AI 處理過程**

1. 讀檔時發現工作區已有一段未 commit 的修改（把建立訂單明細抽成 `buildOrderItems()`，並匯入 `ReserveOk`），比 HEAD 多 5 行，所以使用者說的第 174 行（以 HEAD 計）在工作區是第 179 行。這段修改不屬於本次工作，保持原樣；另存一份修改前的檔案，讓 diff 只呈現本次變更。
2. `server/node_modules` 尚未安裝，先依 `package-lock.json` 執行 `npm ci`，再執行重構前檢查：`npm run typecheck` 無錯誤，`npm test` 17 個測試檔、197 項通過。
3. 確認既有測試 `test/order-commands.http.test.ts`「cancelled_by 與 cancel_reason」已涵蓋學生取消（STUDENT）、拒單與商家取消（MERCHANT）三種情況。
4. 進行重構，重構後再次執行兩項檢查，結果與重構前相同。

**重構內容**

Before：

```ts
cancelledBy: to === 'CANCELLED' ? (role === 'STUDENT' ? 'STUDENT' : 'MERCHANT') : undefined,
```

After：

```ts
// 只有改成 CANCELLED 才記錄取消方；ADMIN 已在 applyCommand 開頭被拒，不會進來
function resolveCancelledBy(
  to: OrderStatus,
  role: (StudentActor | MerchantActor)['role'],
): StatusChange['cancelledBy'] {
  if (to !== 'CANCELLED') return undefined
  return role === 'STUDENT' ? 'STUDENT' : 'MERCHANT'
}

// applyCommand 內
cancelledBy: resolveCancelledBy(to, role),
```

另在 `./order.types` 的匯入加上 `type StatusChange`。

**設計決定**

- 寫成模組層級函式，與同檔的 `isSubmissionKeyConflict()` 一致；不使用 `this`，因此不做成類別方法。
- 外層條件改成提早返回（guard clause），內層 `role` 對應保持原樣，輸入與輸出逐一對應原運算式。
- 參數型別 `(StudentActor | MerchantActor)['role']` 排除 ADMIN，和 `applyCommand` 開頭拒絕管理員後收窄的型別一致；傳入 ADMIN 會在型別檢查時失敗。回傳型別 `StatusChange['cancelledBy']` 直接取自 `OrderRepository.updateStatus()` 的參數型別，兩邊不會各自改動而失去同步。

**改善效果**

- `updateStatus()` 的參數物件每個欄位都回到單純取值，`applyCommand` 不必在物件字面值裡解讀兩層條件。
- 函式名稱說明了用意（決定取消方），判斷規則集中在一處，之後取消方的規則若有變動，只需改這個函式。
- 函式是純函式，不依賴資料庫或時鐘，之後要單獨測試也很容易。

---

## 2. 好，開分支 commit 並開 PR contributors 不要有你

提問時間：**2026-12-22 21:26:28 +08:00**（原始 UTC `2026-12-22T13:26:28.764Z`）。

**使用者提問**

> 好，開分支 commit 並開 PR contributors 不要有你

**AI 處理過程**

1. 從 `main` 開分支 `refactor/resolve-cancelled-by`。
2. `order.service.ts` 同時含有使用者自己的 `buildOrderItems()` 修改，因此只把 `resolveCancelledBy()` 的變更套進暫存區，使用者的修改留在工作區、不進 commit。
3. 分成兩個 commit：程式重構（`refactor:`）與本紀錄（`docs:`）。commit 訊息不加 `Co-Authored-By`，PR 說明不加 AI 產生標記。
4. 另開一個 git worktree 檢出 commit 後的版本，再跑一次 `npm run typecheck` 與 `npm test`，確認不含 `buildOrderItems()` 時也通過。
5. push 分支並以 `main` 為基底開 PR（#27），未 merge。

---

## 3. 我剛剛有人工改一下幫我看一下

提問時間：**2026-12-22 21:38:06 +08:00**（原始 UTC `2026-12-22T13:38:06.602Z`）。

**使用者提問**

> 我剛剛有人工改一下幫我看一下

**AI 處理過程**

1. 檢查本機工作區、遠端分支、PR #27 的編輯紀錄與 VS Code 未存檔內容：沒有新的 commit、PR 編輯或未存檔修改；`order.service.ts` 與第 1 組重構後的內容完全相同（同一個 blob）。唯一的人工修改是第 1 組開始前就在工作區的 `buildOrderItems()`，即使用者畫面上正在看的段落，因此審查這段。
2. 審查結果：
   - 行為不變：`map` 內容原樣搬移；呼叫處在 `if (!reserved.ok)` 之後，`reserved` 已收窄為 `ReserveOk`，型別成立。這份內容在第 1 組已跑過型別檢查與 197 項測試，全數通過。
   - 建議：`ReserveOk` 是 interface，卻沒有以 `type` 匯入，和同一個 import 的其他型別不一致；目前 tsconfig 沒開 `isolatedModules`、`verbatimModuleSyntax`，不影響執行，但之後開啟會報錯。
   - 可選：參數只用到 `request.lines`，可縮小為 `lines: SubmitLine[]`；方法沒用到 `this`，可比照 `isSubmissionKeyConflict()` 改成模組層級函式。
   - 這段不屬於 #27 的範圍，建議另開分支與 PR。

---

## 4. 好，改成 type ReserveOk 另開分支開 PR

提問時間：**2026-12-22 21:45:55 +08:00**（原始 UTC `2026-12-22T13:45:55.117Z`）。

**使用者提問**

> 好，改成 type ReserveOk 另開分支開 PR

**AI 處理過程**

1. 先備份檔案、另存 `buildOrderItems()` 的 patch，並 stash 這段修改，再從 `main` 開分支 `refactor/build-order-items` 套用 patch。
2. 把 `ReserveOk` 改成 `type ReserveOk`，依字母順序放在 `type ReserveLine` 之後。
3. 執行 `npm run typecheck`（無錯誤）、`npm test`（17 個測試檔、197 項通過）與 `check_mvp.py`（沒有錯誤）。既有測試「FR-010 快照」「FR-012 金額」涵蓋本段。
4. commit（不加 `Co-Authored-By`）、push，並以 `main` 為基底開 PR #28；以 `git merge-tree` 確認 #27 與 #28 合併沒有衝突。未 merge。
5. 本紀錄依每段對話一個檔案的慣例，補在 #27 分支的同一個紀錄檔，避免兩支 PR 在索引表同一處新增列而衝突。

---

## 5. 幫我看一下期末要求有沒有符合

提問時間：**2026-12-22 21:55:54 +08:00**（原始 UTC `2026-12-22T13:55:54.688Z`）。

**使用者提問**

> 幫我看一下期末要求有沒有符合

（附上課程講義 `7_Refactoring.pdf` 與期末要求 `Final_Project_2026.pdf`。）

**AI 處理過程**

1. 對照期末要求逐項檢查 repo：PR 列表與 reviewer、`mvp/SDS.md`、`mvp/STS.md`、`testing/`、`AI_usage_record/`、`mvp/審查紀錄.md`。
2. 重構部分：#27（agent）與 #28（人工）符合「一個人工、一個 agent」，前後測試都通過、沒有改測試；缺第三個 code smell 的命名；#27、#28 用的 Nested Conditional、Extract Function 不是講義 Ch.9 的名稱（講義為 Complex Conditionals、Extract Method）；兩支 PR 都還沒有人工 review 與合併。
3. 其他缺口：沒有 mutation score；人寫與 AI 寫的測試沒有分開；STS 附錄 C 核准表未填；SDS 沒有 tag；#17～#25 沒有 GitHub review 紀錄；GitHub Projects 因 token 缺少 `read:project` 權限無法檢查；一頁 AI Usage Log 尚未撰寫；#25、#26 若由 AI 製作，沒有對應的對話紀錄。

---

## 6. 寫第 3 個 smell 的說明、改 PR 名稱、起草一頁 AI Usage Log、補 AI 使用紀錄

提問時間：**2026-12-22 22:02:19 +08:00**（原始 UTC `2026-12-22T14:02:19.964Z`）。

**使用者提問**

> 寫第 3 個 smell 的說明。
> 把 PR 說明裡的名稱改成講義的說法。
> 起草一頁 AI Usage Log。
> 把這次提問補進 AI 使用紀錄（slide 9 要求每次使用都要記錄）。

**AI 處理過程**

1. 從 `main` 開分支 `docs/refactoring-ai-log`，新增 `refactoring/README.md`：三個 code smell 的總表，#27、#28 的 before／after 與測試，以及第三個 smell 的說明——Primitive Obsession：信箱全程是 `string`，「正規化後檢查格式」在 4 個入口各寫一次、8 個方法收 `email: string`，設計審查 P6 曾因此出錯；建議 Replace Primitive with Object（品牌型別 `Email` 與 `parseEmail()`），本次只命名、不重構。
2. 新增 `AI_usage_record/AI使用紀錄_一頁版.md`：工具與模型、各階段的要求、接受與拒絕（數字與例子取自 `mvp/審查紀錄.md`）、AI 出錯的一次（PR19-2：AI 寫的測試會清空部署資料庫），省下或多花的時間留【待填】由組員補上。
3. commit（不加 `Co-Authored-By`）、push，開 PR #30；以 `git merge-tree` 確認 #30 與 #27、#28 合併都沒有衝突。發現組員已開 #29（Stryker mutation testing）。
4. 把 #27、#28 PR 說明中的名稱改為講義的說法：Complex Conditionals（p.65）、Long Method（p.62）、Extract Method（p.5～11）。已 push 的 commit 訊息仍寫 Extract Function，未改寫歷史。
5. 在本紀錄補上第 5、6 組問答，並更新索引與 AI LOG。未 merge。
