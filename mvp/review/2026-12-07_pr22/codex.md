Codex（GPT-6）
3c77530

Important 4 則、Nit 1 則、Pre-existing 0 則

PR #22「學生、商家與管理端畫面」。以 WSL `gh` 核對 GitHub 基準及最新提交，待審範圍為 `git diff 7cd38d9...3c77530`，共 76 個變更檔案。

## 規範

### P5 [Nit] 畫面用語修正在上層分支

本版仍有「店家」、「可供應量」等用語。#23 的 `cab1d67` 已調整名詞及 360 px 導覽列，依 AGENTS.md 的領域用語與 #18 的堆疊流程，應在 #22 納入修正並向 #23 傳遞。 [學生導覽列](https://github.com/Himegragi/CampusRestaurantSystem/blob/3c77530/web/src/student/StudentShell.tsx#L24-L35)、[畫面修正](https://github.com/Himegragi/CampusRestaurantSystem/commit/cab1d67)、[堆疊流程](https://github.com/Himegragi/CampusRestaurantSystem/pull/18)

## 需求

### P1 [Important] 送單識別未持久保存時仍發送請求

當 localStorage 可讀但寫入因空間用盡而失敗時，`writeRaw` 改存記憶體，`readRaw` 仍只讀 localStorage，`submitCart` 也繼續發出 POST。若首筆已成立而回應遺失，識別讀不回來，後續送出可產生新識別與第二張訂單。用 Node 24 模擬寫入失敗，已確認寫入後讀回 `null`。依 FR-015、SDS §3.3.2，須確認識別已持久保存才送單，並讓儲存失敗的畫面有明確提示。 [讀寫與備援](https://github.com/Himegragi/CampusRestaurantSystem/blob/3c77530/web/src/student/storage.ts#L39-L54)、[送單](https://github.com/Himegragi/CampusRestaurantSystem/blob/3c77530/web/src/student/submit.ts#L120-L141)

### P2 [Important] 合法的既有可用量會阻擋編輯商品

FR-009 與 M-04 允許拒單或取消把可用量加回到 9,999 以上。`ProductsPage` 先驗證完整表單，再組出只包含變更欄位的 PATCH。以既有可用量為 10,000 的商品更名、改價或下架，會被表單拒絕。已用該提交的驗證函式確認 10,000 被拒。請在編輯時只驗證變更的欄位，保留新增商品的全表驗證。 [可用量驗證](https://github.com/Himegragi/CampusRestaurantSystem/blob/3c77530/web/src/merchant/ProductsPage.tsx#L21-L30)、[編輯送出](https://github.com/Himegragi/CampusRestaurantSystem/blob/3c77530/web/src/merchant/ProductsPage.tsx#L163-L175)

### P3 [Important] 購物車欄位報錯時仍能送出舊值

無效數量和備註保留在畫面，儲存內容仍是上一次的有效值。送單按鈕只檢查忙碌與空購物車，學生看到無效數量時仍可成立一張採用舊數量的訂單。依 FR-011，應阻擋送單直到欄位修正，並補測無效欄位不發出 POST。現有數量測試只驗證儲存維持舊值。 [送出按鈕](https://github.com/Himegragi/CampusRestaurantSystem/blob/3c77530/web/src/student/CartPage.tsx#L235-L246)、[欄位處理](https://github.com/Himegragi/CampusRestaurantSystem/blob/3c77530/web/src/student/CartPage.tsx#L274-L295)、[現有測試](https://github.com/Himegragi/CampusRestaurantSystem/blob/3c77530/web/src/student/pages.test.tsx#L89-L103)

### P4 [Important] 寄信失敗的冷卻期間可能顯示寄送成功

後端寄信失敗時保留冷卻期。使用者重新開頁後收到 429，登入畫面跳到輸入驗證碼並顯示「驗證碼已寄到」。依 SDS §3.1.2、§3.1.3 與 NFR-006，429 應提示冷卻與倒數，成功訊息應由 202 觸發。 [429 處理](https://github.com/Himegragi/CampusRestaurantSystem/blob/3c77530/web/src/auth/LoginPage.tsx#L27-L41)、[畫面訊息](https://github.com/Himegragi/CampusRestaurantSystem/blob/3c77530/web/src/auth/LoginPage.tsx#L85-L90)

SDS §3.3.6 的正常儲存情境、原識別查證與重試、換帳號、放棄送單及輪詢，有元件或單元測試對應。P1～P4 是未被現有斷言涵蓋的情境。
