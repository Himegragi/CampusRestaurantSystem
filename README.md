# 校園點餐系統

提供學生線上點餐、商家接單備餐、管理員管理查詢的校園點餐系統。本專案同時是研究案例：以 Waterfall 流程走過需求、設計、實作、測試與交付，記錄 AI 在各階段參與了什麼、人做了哪些判斷，以及哪些地方後來需要重做。

## 現行工作：MVP

**從 [mvp/](mvp/README.md) 開始讀。** 目前只做 MVP：學生先點餐，商家接單備餐，學生看到「可取餐」再去拿；送單不會重複，商品不會超賣。只需要讀兩份文件：[MVP 需求](mvp/需求.md)（約 10 分鐘）與 [MVP SDS](mvp/SDS.md)（約 25 分鐘）。

## 完整版文件（參考，不再修改）

MVP 決定前寫好的完整版需求與設計，保持原樣，只在想了解延後的功能時參考。內容和 `mvp/` 不一致時，以 `mvp/` 為準。依閱讀順序排列，版本與修訂日期見各文件開頭。

| 文件 | 用途 |
| --- | --- |
| [PRD](docs/PRD.md) | 產品目標、範圍、功能需求與驗收方向 |
| [SRS](docs/SRS.md) | 軟體需求規格，是設計與驗收的需求依據 |
| [SRS 決議紀錄](docs/SRS_決議紀錄.md) | SRS 待決議事項的決議結果與後續範圍變更 |
| [SAD](docs/SAD.md) | 系統架構設計入口：架構概覽、關鍵規則，以及各模組文件與圖表索引 |
| [SDS（舊草稿）](docs/SDS.md) | 依完整版撰寫到一半的 SDS，已停止；現行版本見 [mvp/SDS.md](mvp/SDS.md) |
| [SDS 審查標準](REVIEW.md) | AI 工具與組員共用的 SDS 審查標準；prompt 由 `scripts/build_review_prompt.py` 產生 |
| [UML 系統架構圖](docs/UML_系統架構.md) | 一張圖看系統由哪幾塊組成、誰依賴誰 |
| [術語一致性檢查](docs/術語一致性檢查.md) | PRD、SRS、SAD 之間的術語問題與處理狀態 |
| [領域詞彙](CONTEXT.md) | 已確認的領域用語及應避免的說法 |

## 本機啟動（Docker Compose）

需要 Docker Compose 2。

1. 執行 `cp .env.example .env`，設定 `FIRST_ADMIN_EMAIL` 為首位管理員的信箱，並依需要修改密碼。
2. 執行 `docker compose up --build -d`。`app` 會先執行資料庫 migration，完成後才啟動。
3. 等 `docker compose ps` 顯示 `app` 為 healthy 後，執行 `docker compose exec app npm run seed:admin`。請在開放任何人登入前完成這一步，否則管理員信箱若先登入，系統會建立學生帳號，初始化指令便會拒絕該信箱。
4. 開啟 `https://localhost`；瀏覽器會警告 Caddy 內建 CA 不受信任，本機開發可略過。
5. 系統寄出的信都進 Mailpit，網址 `http://127.0.0.1:8025`。

後端的開發與測試方式見 [server/README.md](server/README.md)，前端見 [web/README.md](web/README.md)。

## 腳本

都以 Python 3 執行，只用標準函式庫。`check_sds.py`、`sds_status.py`、`build_review_prompt.py`、`extract_sad_diagrams.py` 屬於完整版 SDS 的舊流程，MVP 不使用。

| 腳本 | 用途 |
| --- | --- |
| `scripts/check_mvp.py` | MVP 文件檢查：需求對應、連結、圖、字數上限、待填數量 |
| `scripts/check_sds.py` | SDS 機械檢查：需求對應、章節、設計決策、術語、圖、連結、待填標記；`--final` 為定版模式 |
| `scripts/sds_status.py` | 依 repo 內容檢查實際進度，與 [SDS 工作追蹤](docs/SDS_工作追蹤.md) 對照 |
| `scripts/build_review_prompt.py` | 產生 SDS 審查 prompt，供 Claude、Codex、Antigravity 共用（見 [REVIEW.md](REVIEW.md)） |
| `scripts/extract_sad_diagrams.py` | 把 SAD 的 Mermaid 圖抽成 `docs/diagrams/` 底下的 `.mmd` |
| `scripts/build_sds_docx.py` | （可選）把 SDS 轉成 Word；MVP 版加 `--source mvp/SDS.md`。預設輸出 `build/SDS.docx`，本文連結的圖會先產生成圖片（需要 pandoc、Node.js；`.puml` 另需 Java＋PlantUML） |

## AI 使用紀錄

見 [AI_usage_record](AI_usage_record/README.md)。
