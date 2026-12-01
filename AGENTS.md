# AI 工具專案指引

本檔供 Codex、Antigravity 等工具讀取；Claude Code 透過 [CLAUDE.md](CLAUDE.md) 匯入本檔。規則只寫在這裡，避免兩份內容不一致。

## 專案

校園點餐系統的需求與設計文件：PRD、SRS、SAD，以及撰寫中的 SDS。文件導覽見 [README.md](README.md)。

## 寫作規則

- 使用繁體中文。用語依 [CONTEXT.md](CONTEXT.md)，避免其中標為 _Avoid_ 的說法；類別、方法、欄位用 SAD 的英文名稱。
- 需求以 `docs/SRS.md` 為準，決議以 `docs/SRS_決議紀錄.md` 為準（新決議優先）。
- 不要自行改動業務規則或已採納的設計決策。認為有問題時提出建議，由人決定。
- `AI_usage_record/` 是研究紀錄：可以新增紀錄，不要改寫既有紀錄。

## SDS 撰寫與審查

- 依 [docs/SDS_撰寫流程.md](docs/SDS_撰寫流程.md) 撰寫：只根據來源起草，來源沒寫的標 `【待確認】`。
- 起草時：每個主張附出處（例如「SRS FR-009」、「SAD 05〈資源處理矩陣與營業日〉」）；保留 HTML 註解與 YAML 區塊；只改被指定的檔案。完成後回覆【待確認】清單與建議，建議不寫進文件。
- 圖依 [docs/diagrams/README.md](docs/diagrams/README.md) 繪製。
- 審查 SDS 時，依 [REVIEW.md](REVIEW.md) 的標準與回報格式；審查 prompt 用 `scripts/build_review_prompt.py` 產生。
- 修改 SDS 後、commit 前，執行 `python scripts/check_sds.py`，有錯誤要先修正。

## 工作追蹤

- 開始 SDS 相關工作前，先執行 `python scripts/sds_status.py`，再讀 [docs/SDS_工作追蹤.md](docs/SDS_工作追蹤.md)，確認要做的項目的依賴都已完成。
- 完成後，在同一個 commit 更新追蹤表中該項的「狀態」欄。
- AI 只能把狀態改成 🟡，或把 `sds_status.py` 判定通過、且沒有 👤 標記的項目改成 ✅。標 👤 的項目由人決定，只有人能改成 ✅。
- 發現新工作時，加到追蹤表對應的章節並標 ⬜，不要自行開始做。
