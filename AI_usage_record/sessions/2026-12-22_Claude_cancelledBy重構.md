# cancelledBy 巢狀三元運算子重構紀錄

整理日期：2026-12-22

工具：Claude Code（VS Code 擴充功能），模型 `claude-opus-5-5`。對話時間：2026-12-22 21:13 起（台北時間），共 2 組問答。

本檔收錄使用者提問與 AI 回覆的重點；未收錄讀檔、搜尋、指令執行等工具呼叫的完整輸出，也未收錄模型的內部推理。

## 內容概要

- 針對 `server/src/orders/order.service.ts` 中 `cancelledBy` 的巢狀三元運算子（Code Smell：Nested Conditional），以 Extract Function 抽出模組層級函式 `resolveCancelledBy()`。
- 重構前後都執行 `npm test` 與 `npm run typecheck`，結果相同：型別檢查無錯誤，17 個測試檔、197 項測試全數通過。
- 未修改任何測試。第 1 組問答只改工作區；第 2 組依使用者要求開分支、commit 並開 PR，commit 與 PR 都不列 AI 為共同作者，未 merge。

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
5. push 分支並以 `main` 為基底開 PR，未 merge。
