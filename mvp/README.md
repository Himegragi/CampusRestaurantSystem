# MVP 版（現行工作）

這個資料夾就是目前要做的範圍。只需要讀兩份文件：

| 文件 | 內容 | 閱讀時間 |
| --- | --- | --- |
| [需求](./需求.md) | 做什麼、不做什麼、怎麼驗收 | 約 10 分鐘 |
| [SDS](./SDS.md) | 怎麼做：架構、設計決策、3 個元件與 6 張圖（HW5） | 約 25 分鐘 |

其他檔案：

- [工作清單](./工作清單.md)：剩下的工作、誰負責
- [審查](./審查.md)：請 AI 審查設計時用的 prompt（HW5 Part B）
- [審查紀錄](./審查紀錄.md)：每次審查的意見、決定與完整輸出

## 和完整版的關係

`docs/` 底下的 PRD、SRS、SAD 是完整版，保持原樣、不再修改，只在想了解延後的功能時參考。`docs/SDS/` 是依完整版寫到一半的舊草稿，已經停止。MVP 沿用 SRS 的需求編號；內容不一樣時，以本資料夾為準。延後的功能列在[需求 §2](./需求.md#2-範圍)。

## 不讓文件再變長的規則

1. **字數上限**：需求不超過 4,000 字，SDS 不超過 10,000 字（只算中文字），由 `python scripts/check_mvp.py` 檢查。要加內容，先刪內容。
2. **只寫實作或驗收需要的內容**：不寫背景故事、不重複其他小節，也不逐句附出處（寫需求編號就夠了）。
3. **AI 決定細節，人決定範圍**（決議 M-02）：數值、介面、資料表、錯誤碼由 AI 直接決定並寫進文件；增減功能、HO 決策、審查意見要不要接受，由人決定。

## 指令

| 指令 | 用途 |
| --- | --- |
| `python scripts/check_mvp.py` | 檢查需求對應、連結、圖的標題、`mvp/diagrams/` 與 SDS 的圖是否一致、字數上限與待填數量 |
| `python scripts/check_mvp.py --write-diagrams` | 改了 SDS 的圖之後，重新產生 `mvp/diagrams/*.mmd` |
| `node --test "mvp/**/*.test.ts"` | 執行單元測試（Node.js 24 以上） |
| `python scripts/build_sds_docx.py --source mvp/SDS.md --appendix mvp/審查紀錄.md --appendix mvp/審查.md --out build/SDS_MVP.docx` | （可選）轉成 Word，附錄附上審查紀錄與 prompt（需要 pandoc 與 Node.js） |

PR 與 push 到 main 時，GitHub Actions（[check.yml](../.github/workflows/check.yml)）會自動執行單元測試與 `check_mvp.py`，紀錄在 repo 的 Actions 頁面。
