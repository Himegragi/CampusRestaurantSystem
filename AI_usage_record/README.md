# AI 使用紀錄索引

本資料夾收錄本專案使用 AI agent（Claude Code、Codex）的對話紀錄。[AI LOG](AI_LOG.md) 是依文件階段整理的協作彙整；各段原始對話放在 `sessions/`，下表依對話開始日期排列。時間皆為台北時間（UTC+08:00）。

| 日期 | 工具 | 紀錄 | 主題 |
| --- | --- | --- | --- |
| 2026-10-24 | Claude Code | [SRS 改寫為純需求規格](sessions/2026-10-24_Claude_SRS改寫為純需求規格.md) | 把 SRS 改寫成純需求規格，移出設計內容，精簡編號，定為 v0.5 |
| 2026-10-24 | Claude Code | [SRS 附錄 B 待決議事項](sessions/2026-10-24-165150-srsv05md-grill-with-docs-b.md) | 用 grilling 技能逐題決議 SRS v0.5 附錄 B（終端畫面匯出） |
| 2026-10-24 | Claude Code | [SAD 依賴圖與 SRS 驗收事項](sessions/2026-10-24_Claude_SAD依賴圖與SRS驗收事項.md) | 依賴圖的連線、SRS 是否放驗收事項、決議紀錄搬檔 |
| 2026-10-26 | Claude Code | [SAD v0.5 可讀性與邏輯檢查](sessions/2026-10-26_Claude_SAD_v0.5可讀性與邏輯檢查.md) | SAD v0.5 與模組文件的可讀性、邏輯缺口、圖號 |
| 2026-10-27 | Codex | [EGM 審查與文件流程討論](sessions/2026-10-27_Codex_EGM審查與文件流程討論.md) | 安裝 EGM skills、審查 SAD v0.5、審查人力與標準、文件機械感、Q1～Q7 改寫 |
| 2026-11-03 | Codex | [SAD v0.6 架構與先備知識問答](sessions/2026-11-05_SAD_v0.6_架構與先備知識問答.md) | Worker、先備知識、去重、訂單狀態、UML 總覽、圖 11 |
| 2026-11-05 | Codex | [術語對齊與商品、庫存模組精簡](sessions/2026-11-05_Codex_術語對齊與商品庫存模組精簡.md) | PRD/SRS/SAD 術語對齊，精簡 Catalog 與 Resources 模組，commit 與分支 |
| 2026-12-07 | Claude Code | [MVP 六階段實作](sessions/2026-12-07_Claude_MVP六階段實作.md) | Opus 拆分與審查、Sonnet 子代理實作 MVP 六個階段（PR #17、#19～#23），Docker 安裝與 §7 驗收展示 |
| 2026-12-22 | Claude Code | [cancelledBy 重構](sessions/2026-12-22_Claude_cancelledBy重構.md) | 以 Extract Method 把 `OrderService.applyCommand` 中 `cancelledBy` 的巢狀三元運算子抽成 `resolveCancelledBy()`，重構前後跑測試與型別檢查（#27）；審查人工抽出的 `buildOrderItems()` 並另開 PR（#28）；對照期末要求檢查，命名第三個 code smell 並起草一頁 AI 使用紀錄（#30） |
