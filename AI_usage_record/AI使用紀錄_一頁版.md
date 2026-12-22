# AI 使用紀錄（一頁版）

> 期末報告草稿｜2026-12-22｜【待填】由組員補上｜完整紀錄：[對話紀錄索引](README.md)、[AI LOG](AI_LOG.md)、[審查紀錄](../mvp/審查紀錄.md)、[審查完整輸出](../mvp/review/)

## 工具與模型

| 工具 | 模型 | 用途 |
| --- | --- | --- |
| Claude Code | Claude Opus 5.5 | SRS、SAD、SDS 撰寫與審查；拆分實作工作、審查程式；重構 #27 |
| Claude Code 子代理 | Claude Sonnet 5.5 | 實作 MVP 六個階段（#17、#19～#23）；STS 審查 |
| Codex | GPT-6、GPT-6.2 Sol、GPT-6.2／6.3 Astra | SAD 討論；SDS、STS 與 PR #17～#23 的審查 |
| Antigravity | Gemini 4 Neon | SDS、STS 審查 |
| OpenCode | Muse Ember 1.1 | STS 審查 |

## 問了什麼

| 階段 | 主要要求 |
| --- | --- |
| 需求與架構 | 依 PRD 撰寫 SRS、SAD 與 UML（Mermaid），把 SRS 改寫為純需求規格 |
| 設計 | 起草 SDS，再用不同公司的工具做設計原則審查與一致性審查 |
| 實作 | 依 SDS 實作 MVP 六個階段，每階段一支 PR：Opus 拆分與審查，Sonnet 子代理撰寫 |
| 測試 | 審查 STS；以 Playwright 跑需求 §7 的五個驗收展示 |
| 重構 | 以 Extract Method 重構巢狀條件（#27）；審查組員的人工重構（#28）；命名第三個 code smell（[重構說明](../refactoring/README.md)） |

## 接受與拒絕

審查紀錄中由人決定的 AI 意見：設計原則審查 21 則（採用 17、部分採用 2、拒絕 2），PR #17～#23 程式碼審查的 Important 12 則（全部接受），STS 審查 5 則（採用 2、拒絕或維持原案 2、改採其他做法 1）。拒絕的例子：

- **P12** 把 `MenuService` 拆成兩個服務：只有 7 個方法，拆開多一個類別與兩條依賴，MVP 得不到好處（KISS）。
- **P13** 商家六種操作拆成六個端點：只多原因與取餐碼兩個欄位，白名單加一個輸入格式就夠（KISS）。
- **C6** AI 修訂時自行把購物車改存 IndexedDB 並加上跨分頁協調：FR-015 沒有要求，又與 DD-3 的理由衝突，改回 localStorage。
- **S1** 刪除重複的子集合測試：執行成本幾乎為零，失敗時較容易看出是哪一類錯誤，所以保留。

## AI 出錯的一次

PR #19 由 Sonnet 子代理實作，測試沿用部署環境的 `DATABASE_URL`，執行測試會清空該資料庫。Codex 與 Claude 的程式碼審查都抓到這個問題（審查紀錄 PR19-2）。修正為忽略 `DATABASE_URL`，外部資料庫只接受名稱以 `_test` 結尾的 `TEST_DATABASE_URL`，並以 `server/test/test-database-url.test.ts` 驗證。教訓：AI 寫的測試也要審查，尤其是會刪除資料的部分。

## 省下或多花的時間

【待填：組員估計省下與多花的時間】。可參考的紀錄：MVP 六個階段的實作對話在 2026-12-07 13:35～16:48 完成，開出 6 支 PR（[紀錄](sessions/2026-12-07_Claude_MVP六階段實作.md)）；多花的時間包括審查 AI 輸出、處理 C6 這類過度設計【待填：時數】。

## 人工把關

- AI 可以寫程式與測試，只有人能合併；AI 不能為了讓測試通過而修改測試（#27、#28 都沒有改測試）。
- 範圍增減與審查意見的接受或拒絕由人決定，記在審查紀錄；AI 依決議 M-02 只決定 MVP 範圍內的細節。
- commit 與 PR 不列 AI 為共同作者。由 AI 實作並開立的 PR：#17、#19～#23、#27、#28；其餘【待填】。
