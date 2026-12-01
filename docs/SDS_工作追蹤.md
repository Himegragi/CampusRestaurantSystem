# SDS 工作追蹤

> 建立 2026-11-30｜[回 SDS 索引](./SDS.md)

完成一項就更新「狀態」欄並和成果一起 commit。每個元件的撰寫步驟見 [SDS 撰寫流程](./SDS_撰寫流程.md)。

執行 `python scripts/sds_status.py` 可依 repo 內容檢查實際進度，列出和本表不符的項目與下一步可以做的工作。AI 工具的更新規則見 [AGENTS.md](../AGENTS.md#工作追蹤)。負責人填在 [SDS 索引〈章節與分工〉](./SDS.md#章節與分工)。

**狀態**：✅ 完成｜🟡 已有初稿，待確認｜⬜ 未開始　**★**：關鍵路徑　**👤**：由人決定，只有人能改成 ✅

**關鍵路徑**：G1、G2 → R1 → R2 → R3、R4 → F3。F2 只依賴 P3，可以提早做。

## 1. 準備

| # | 工作 | 依賴 | 狀態 | 完成條件 |
| --- | --- | --- | --- | --- |
| P1 | 開新分支，commit 目前成果並合併到 main | — | ✅ | 組員都能從 main 開始工作 |
| P2 👤 | 在 [SDS 索引](./SDS.md) 的分工表填上負責人 | P1 | ⬜ | 每列都有負責人 |
| P3 👤 | 每位組員準備 PlantUML（V1.2024.6 以上），產生 Resources 範例圖 | — | ✅ | ELK 版面能正確產生圖片 |
| P4 | 封面參考文件 R2 改成 SRS 修訂 7 | — | ✅ | 版本與 SRS 一致 |

## 2. 設計決策

| # | 工作 | 依賴 | 狀態 | 完成條件 |
| --- | --- | --- | --- | --- |
| D1 👤 | 確認 [DD-1～DD-5](./SDS/02_設計決策與理由.md)：至少保留 3 個，刪掉「（候選）」，填上討論者 | — | 🟡 | 決策都經團隊確認 |
| D2 👤 | 確認 [HO-1](./SDS/02_設計決策與理由.md#ho-1-保留給人類決定) 的理由，補上參與討論的組員 | — | 🟡 | 理由是團隊自己的話 |

## 3. 圖

| # | 工作 | 依賴 | 狀態 | 完成條件 |
| --- | --- | --- | --- | --- |
| G1 ★ 👤 | [Resources 類別圖](./diagrams/sds-3-5-resources-class.mmd)定稿，處理兩個待確認的地方（`consume` 函式、Resources → Merchant 依賴） | P3 | 🟡 | 負責人確認 |
| G2 ★ | 畫 Orders 類別圖 | — | ⬜ | `.mmd` 在 GitHub 上能正確顯示 |
| G3 | 畫其他 7 個元件的類別圖 | — | 🟡 | 每個元件都有類別圖 |
| G4 | 把〈圖檔規劃〉列出的 14 張 SAD Mermaid 圖抽成 `.mmd` 檔 | — | ✅ | 對照 [SDS 索引〈圖檔規劃〉](./SDS.md#圖檔規劃) |
| G5 | 2.1 架構圖 `architecture-modules.mmd`：以抽出的 SAD 圖 3 為基礎調整 | — | 🟡 | 元件與依賴方向和 2.1 本文一致 |
| G6 👤 | 決定是否把 G1 發現的缺口補回 SAD（含 3.2 類別圖註解列出的待同步項目：SAD 圖 3、SAD 11 錯誤碼與 `GET /merchants`、SAD 12 商家畫面、SAD 02／05 依決議 R-08） | G1 | ⬜ | SAD 和 SDS 一致 |
| G7 | 同步 3.2 類別圖的決定（2026-12-01）：Resources 類別圖 `getBusinessSections` 補 `tx`、Orders 類別圖加 `ActiveOrderReader`、Identity 類別圖加 `AccountStatusPort`；SAD 圖 3 補 Resources → Merchant、SAD 11 補 `INVALID_MERCHANT_TRANSITION` 交給 G6 決定 | G1、G2 | ⬜ | 各類別圖與 [3.2-A](./diagrams/sds-3-2-merchant-class.mmd)、[3.2-B](./diagrams/sds-3-2-merchantlifecycle-class.mmd) 一致 |
| G8 | 畫商家停用循序圖 [`merchant-disable.mmd`](./diagrams/merchant-disable.mmd)（圖 3.2-D） | — | 🟡 | 預覽、確認、重驗與衝突分支和 3.2.2 一致 |

繪圖規則見 [diagrams/README.md](./diagrams/README.md)。

## 4. 撰寫

| # | 工作 | 依賴 | 狀態 | 完成條件 |
| --- | --- | --- | --- | --- |
| W1 | 填寫 3.1～3.9 各元件 | G1～G4 | 🟡 | 每個元件的 6 個小節都完成 |
| W2 | 填寫第 1、2、4、5 章 | D1 | ⬜ | 同上 |

## 5. 審查與實作

| # | 工作 | 依賴 | 狀態 | 完成條件 |
| --- | --- | --- | --- | --- |
| R1 ★ | 對 Resources 和 Orders 跑設計原則審查，交給 3 個工具，保留完整輸出 | G1、G2 | ⬜ | `review/runs/` 裡有 prompt 和各工具的輸出 |
| R2 ★ 👤 | 團隊逐則決定接受或拒絕，填進[附錄 A](./SDS/06_附錄.md) | R1 | ⬜ | 至少 8 則，接受和拒絕各至少 2 則，每則都有理由 |
| R3 ★ | 實作 1 則接受的修改：TypeScript 骨架加單元測試並執行；鎖定 SOUP 版本 | R2 | ⬜ | 測試通過 |
| R4 ★ | 把接受的修改同步到類別圖和 SDS 本文 | R2 | ⬜ | 圖文一致 |
| R5 | 撰寫 `check_sds.py`（L2 機械檢查） | — | ✅ | 能檢查需求對應、術語、圖檔、待填標記 |
| R6 👤 | 每個元件跑一致性審查，並依風險取得人工核准 | W1、R5 | ⬜ | 有 `merged.md`，高風險元件 2 人核准 |

審查標準與 prompt 產生方式見 [REVIEW.md](../REVIEW.md)。

## 6. 定版

| # | 工作 | 依賴 | 狀態 | 完成條件 |
| --- | --- | --- | --- | --- |
| F1 | 清除所有 `【待填】`，不適用的章節都寫「N/A：理由」 | W1、W2 | ⬜ | 搜尋結果為 0 |
| F2 ★ | 建立 Markdown → Word 的轉檔流程 | P3 | ✅ | Word 有圖片、看不到 HTML 註解 |
| F3 👤 | 最終一致性審查，打上 git tag | F1、R4 | ⬜ | 有 `sds-v1.0` tag |
