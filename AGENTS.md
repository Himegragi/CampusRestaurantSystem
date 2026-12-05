# AI 工具專案指引

本檔供 Codex、Antigravity 等工具讀取；Claude Code 透過 [CLAUDE.md](CLAUDE.md) 匯入本檔。規則只寫在這裡，避免兩份內容不一致。

## 專案

校園點餐系統。**現行工作都在 [mvp/](mvp/README.md)**：需求以 `mvp/需求.md` 為準，設計寫在 `mvp/SDS.md`。

`docs/` 底下的 PRD、SRS、SRS 決議紀錄、SAD 是完整版參考，`docs/SDS*` 是依完整版寫到一半的舊草稿。這些檔案都不要修改，只有被要求時才讀；內容和 `mvp/` 不一致時，以 `mvp/` 為準。

## 決策分工（決議 M-02）

- **由人決定**：增減功能範圍、HO 決策、審查意見接受或拒絕，以及標 👤 的工作。
- **由 AI 決定**：MVP 範圍內的細節，例如數值、介面、資料表、錯誤碼、類別切分、寫法。直接寫進文件，並在回覆中用一兩句說明決定了什麼，不必另外詢問。
- 發現 MVP 缺少必要的功能時，在回覆中提出，不要自行加入需求。

## 寫作規則

- 使用繁體中文。用語依 `mvp/需求.md` §4 與 [CONTEXT.md](CONTEXT.md)，避免 CONTEXT.md 中標為 _Avoid_ 的說法；類別、方法、欄位用 SDS 的英文名稱。
- **控制長度**：需求不超過 4,000 字，SDS 不超過 10,000 字（只算中文字）。要加內容，先刪內容。
- 只寫實作或驗收需要的內容：不寫背景故事、不重複其他小節，也不逐句附出處（寫需求編號就夠了）。
- 圖以 ` ```mermaid ` 區塊直接寫在 SDS 中，檔頭（`title`）與內容規則依 [docs/diagrams/README.md](docs/diagrams/README.md)，`title` 以圖號開頭。改圖後執行 `python scripts/check_mvp.py --write-diagrams` 更新 `mvp/diagrams/`，不要直接改 `.mmd`。
- `AI_usage_record/` 是研究紀錄：可以新增紀錄，不要改寫既有紀錄。

## 修改之後

- 修改 `mvp/` 後、commit 前，執行 `python scripts/check_mvp.py`，有錯誤要先修正。
- 完成 [mvp/工作清單.md](mvp/工作清單.md) 的項目時，在同一個 commit 更新「狀態」欄。AI 只能把狀態改成 🟡，或把沒有 👤 標記的項目改成 ✅；標 👤 的項目只有人能改成 ✅。
- 審查 SDS 時，用 [mvp/審查.md](mvp/審查.md) 的 prompt；意見與決定記在 [mvp/審查紀錄.md](mvp/審查紀錄.md)，不放進 SDS；只記由人決定的意見，AI 自行修正的細節留在完整輸出。
