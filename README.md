# 校園點餐系統

提供學生線上點餐、商家接單備餐、管理員管理查詢的校園點餐系統。本專案同時是研究案例：以 Waterfall 流程走過需求、設計、實作、測試與交付，記錄 AI 在各階段參與了什麼、人做了哪些判斷，以及哪些地方後來需要重做。

## 文件導覽

依閱讀順序排列，版本與修訂日期見各文件開頭。

| 文件 | 用途 |
| --- | --- |
| [PRD](docs/PRD.md) | 產品目標、範圍、功能需求與驗收方向 |
| [SRS](docs/SRS.md) | 軟體需求規格，是設計與驗收的需求依據 |
| [SRS 決議紀錄](docs/SRS_決議紀錄.md) | SRS 待決議事項的決議結果與後續範圍變更 |
| [SAD](docs/SAD.md) | 系統架構設計入口：架構概覽、關鍵規則，以及各模組文件與圖表索引 |
| [SDS](docs/SDS.md) | 軟體設計規格書（HW5）：依課程範本描述各元件的詳細設計，以及章節分工 |
| [SDS 審查標準](REVIEW.md) | AI 工具與組員共用的 SDS 審查標準；prompt 由 `scripts/build_review_prompt.py` 產生 |
| [UML 系統架構圖](docs/UML_系統架構.md) | 一張圖看系統由哪幾塊組成、誰依賴誰 |
| [術語一致性檢查](docs/術語一致性檢查.md) | PRD、SRS、SAD 之間的術語問題與處理狀態 |
| [領域詞彙](CONTEXT.md) | 已確認的領域用語及應避免的說法 |

## 腳本

都以 Python 3 執行，只用標準函式庫。

| 腳本 | 用途 |
| --- | --- |
| `scripts/check_sds.py` | SDS 機械檢查：需求對應、章節、設計決策、術語、圖、連結、待填標記；`--final` 為定版模式 |
| `scripts/sds_status.py` | 依 repo 內容檢查實際進度，與 [SDS 工作追蹤](docs/SDS_工作追蹤.md) 對照 |
| `scripts/build_review_prompt.py` | 產生 SDS 審查 prompt，供 Claude、Codex、Antigravity 共用（見 [REVIEW.md](REVIEW.md)） |
| `scripts/extract_sad_diagrams.py` | 把 SAD 的 Mermaid 圖抽成 `docs/diagrams/` 底下的 `.mmd` |
| `scripts/build_sds_docx.py` | 繳交前把 SDS 轉成 `build/SDS.docx`，本文連結的圖會先產生成圖片（需要 pandoc、Node.js；`.puml` 另需 Java＋PlantUML） |

## AI 使用紀錄

見 [AI_usage_record](AI_usage_record/README.md)。
