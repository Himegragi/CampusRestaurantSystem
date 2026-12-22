# Complex Conditionals 重構紀錄（agent 重構）

整理日期：2026-12-22

工具：Claude Code（VS Code 擴充功能），模型 `claude-opus-5-5`。對話時間：2026-12-22 23:03 起（台北時間），共 8 組問答。

本檔收錄使用者提問與 AI 回覆的重點；未收錄讀檔、搜尋、指令執行等工具呼叫的完整輸出，也未收錄模型的內部推理。

## 內容概要

- 起因：#27、#28、#30 被組員關閉（GitHub 上沒有留言），使用者詢問期末的重構要求與可做的重構。
- 第 1～5 組：AI 讀期末要求與講義 Ch.9 原文，依講義的 smell 清單掃描程式，整理 Duplicated Code、Complex Conditionals、Global Variables 三類的所有實例，並區分哪些理由出自講義、哪些是 AI 依程式推論。
- 第 6 組：Duplicated Code（3-A）由使用者在 VS Code 人工重構，AI 只提供操作清單，沒有修改程式。
- 第 7 組：Complex Conditionals（4-A～4-G）交給 AI 重構。AI 在獨立的 git worktree 上完成，共 11 個 commit，每個 commit 只在一處做一次 Extract Method；**沒有修改任何測試**；每個 commit 後都執行型別檢查與測試，結果都和重構前相同。commit 與 PR 不列 AI 為共同作者，AI 未 merge。

---

## 1. 期末的重構要求

提問時間：**2026-12-22 23:03:59 +08:00**（原始 UTC `2026-12-22T15:03:59.656Z`）。

**使用者提問**

> 問一下重構需求是甚麼

**AI 回覆重點**

- 依期末要求 PDF 原文整理：
  - slide 7：至少指出 3 個 code smell，一個用 IDE 人工重構、一個交給 agent，重構前後測試都要通過；核心模組要報告 coverage 與 mutation score。
  - slide 3、4：重構名稱用 Ch.9 目錄的名字；一次只做一個有名稱的重構；agent 若改或刪測試才讓測試通過，該步驟失敗。
  - slide 8：展示重構前後、重構名稱、diff 與前後都通過的測試。
  - slide 5、9：PR 要小、CI 要綠、要有具名的人審查且只有人能合併；agent PR 要附 prompt 與對話紀錄。
- 對照已關閉的 #27、#28、#30：內容都符合要求，缺的是人審查與合併；關閉原因需詢問關閉的組員。

## 2. 有哪些重構可以做

提問時間：**2026-12-22 23:05:32 +08:00**（原始 UTC `2026-12-22T15:05:32.355Z`）。

**使用者提問**

> 重構有甚麼可以實作

**AI 回覆重點**

- 把 `pypdf` 安裝在暫存資料夾，抽出講義文字，確認講義的重構目錄（p.5、p.15～30、p.40：Extract Method、Inline Method、Move Method、Extract Class、Renaming、Remove Dead Code）與 smell 清單（p.62）。
- 依講義名稱列出 6 個候選：Move Method（商家 controller 從學生 controller 匯入解析函式）、Primitive Obsession → Extract Class（Email）、Duplicated Code、Complex Conditionals（`describeError`）、Long Method（`StockReservation.check`）、Global Variables（前端模組層級狀態，不建議現在做）。

## 3. 各候選分別是什麼問題

提問時間：**2026-12-22 23:09:12 +08:00**（原始 UTC `2026-12-22T15:09:12.951Z`）。

**使用者提問**

> 解釋一下分別是甚麼問題

**AI 回覆重點**

- 逐項說明現在的程式、會造成的麻煩與重構後的樣子；另補充 60 秒冷卻在兩個檔案各寫一次的問題。

## 4. 這些理由是否出自講義

提問時間：**2026-12-22 23:11:01 +08:00**（原始 UTC `2026-12-22T15:11:01.828Z`）。

**使用者提問**

> 這是蔣俋提供重構的原因嗎

（「蔣俋」為「講義」的同音輸入。）

**AI 回覆重點**

- 不完全是：smell 與重構手法的名稱出自講義，部分理由也是講義原文（附頁碼）；具體的出錯情境是 AI 依本專案程式推論的。
- Complex Conditionals 不在 p.62 的清單，出自 p.65 的問卷排名圖，講義沒有展開說明；報告應註明理由是組員自己的分析。

## 5. 規劃 Duplicated Code、Complex Conditionals、Global Variables

提問時間：**2026-12-22 23:14:26 +08:00**（原始 UTC `2026-12-22T15:14:26.708Z`）。

**使用者提問**

> 3 4 6 規劃一下有哪些

**AI 回覆重點**

- 掃描後端與前端，列出 Duplicated Code 7 組（3-A～3-F）、Complex Conditionals 7 處（4-A～4-G）、Global Variables 3 處（6-A～6-C）。
- 建議：Duplicated Code 由人工重構（3-A），Complex Conditionals 交給 agent，Global Variables 只指出不重構，因為改動會改到測試（`client.test.ts`）或改變行為（缺設定時從寄信失敗變成啟動失敗）。

## 6. Duplicated Code 的 VS Code 操作清單

提問時間：**2026-12-22 23:22:05 +08:00**（原始 UTC `2026-12-22T15:22:05.099Z`）。

**使用者提問**

> 好，寫 3 的 VS Code 操作清單

**AI 回覆重點**

- 提供 3-A（`isObject` 5 處、`parseId` 2 處集中到 `server/src/shared/request-parsing.ts`）的逐步操作：Move to file、Ctrl+. 加入 import、F2 改名，以及每步後的檢查與 commit。由使用者人工執行，AI 沒有修改程式。

## 7. 重構全部 Complex Conditionals

提問時間：**2026-12-22 23:25:57 +08:00**（原始 UTC `2026-12-22T15:25:57.718Z`）。

**使用者提問**

> 4 你幫規劃改一下全部問題

**AI 處理**

- 為了不影響使用者正在進行的人工重構，在獨立的 git worktree 建立分支 `refactor/complex-conditionals`（從 `main` 的 `e560b38` 開始）。
- 重構前基準：後端型別檢查通過、17 個測試檔 198 項測試全數通過；前端型別檢查通過、14 個測試檔 105 項測試全數通過。
- 本機 Node 為 v26.12.1，內建的 `localStorage` 會蓋掉 jsdom 的版本，使 `main` 上就有 31 項前端測試失敗；以 `NODE_OPTIONS=--no-experimental-webstorage` 執行後全部通過。CI 使用 Node 24，不受影響。重構前後的前端測試都用同一設定。
- 每處一個 commit，手法都是 Extract Method：

| 項目 | 位置 | 抽出的函式或元件 |
| --- | --- | --- |
| 4-A | `server/src/orders/student-order.controller.ts` `describeError` | `logged()`、`httpExceptionCode()` |
| 4-B | `server/src/orders/order.service.ts` `cancelledBy` | `resolveCancelledBy()`（同已關閉的 #27） |
| 4-E | `server/src/identity/login-code-check.ts` `checkCode` | `isRedeemable()`、`sameHash()`，上限改為 `MAX_FAILED_ATTEMPTS` |
| 4-C | `web/src/auth/AuthProvider.tsx` | `meErrorMessage()` |
| 4-D | `web/src/student/storage.ts` `validateQuantity` | `quantityText()` |
| 4-F | `web/src/student/MerchantListPage.tsx` | `MerchantListStatus` |
| 4-F | `web/src/student/MenuPage.tsx` | `MenuLoadStatus`、`menuErrorMessage()` |
| 4-F | `web/src/student/OrdersPage.tsx` | `OrderListStatus` |
| 4-F | `web/src/student/OrderDetailPage.tsx` | `OrderLoadStatus`、`orderErrorMessage()` |
| 4-F | `web/src/student/CartPage.tsx` | `RetryOption` |
| 4-G | `web/src/merchant/OrdersPage.tsx` | `firstLoadFailed()` |

- 重構後：後端 198 項、前端 105 項測試全數通過，型別檢查無錯誤，前端 `npm run build` 成功；`git diff` 確認沒有修改任何測試檔。
- Stryker 只對 Stryker 範圍內有改到的 `order.service.ts` 執行，重構前 81.34%（抓到 109、沒抓到 23、沒測到 2，與 #29 公布的分數相同），重構後 81.48%（抓到 110、沒抓到 23、沒測到 2）。沒抓到的數量不變；多出的 1 個 mutant 來自新抽出的 `resolveCancelledBy()`，已被測試抓到。
- 4-F 的頁面改寫依據：`useFetch`、`usePolling` 有資料時必定不是載入中、也沒有錯誤，所以「有資料就顯示內容，否則交給狀態元件」與原本的三元連鎖結果相同；輸出的 DOM 不變。

## 8. 更正 PR 說明中 usePolling 的說法

提問時間：**2026-12-23 00:18:16 +08:00**（原始 UTC `2026-12-22T16:18:16.473Z`）。

**使用者提問**

> 請修正 PR 說明：「usePolling 有資料時沒有錯誤」不正確，更新失敗時會保留舊資料並帶有錯誤。原本的程式在這種情況也是顯示舊資料，所以結果不變，程式不用改。

**AI 處理**

- 確認使用者的指正正確：`usePolling` 更新失敗時會保留同一個 key 的舊資料，並設定 `error`；`useFetch` 失敗時以 `{ path, error }` 取代狀態，所以有資料時確實沒有錯誤。
- 核對受影響的三處（學生 `OrdersPage`、`OrderDetailPage`，以及商家 `OrdersPage` 的 `firstLoadFailed()`）：原本的程式在有資料時同樣顯示資料、不看錯誤，結果不變，程式未修改。
- 更正 PR #35 說明「影響範圍」的這一點。第 7 組最後一點的同一說法有誤，以本節為準（依專案規則，不改寫既有紀錄）。
