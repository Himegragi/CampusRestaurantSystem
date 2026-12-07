Codex（GPT-6）
d350138

Important 4 則、Nit 2 則、Pre-existing 0 則

PR #23「整合驗收與交付」。以 WSL `gh` 核對 GitHub 基準及最新提交，待審範圍為 `git diff 3c77530...d350138`，共 94 個變更檔案。

## 規範

### P1 [Important] 一鍵驗收刪除一般部署的資料卷

`run.ps1` 使用一般部署的 Compose 專案與 `down -v`，可刪除既有 PostgreSQL 資料與 Caddy 狀態。`-Keep` 只跳過結束時的清除，啟動前仍會刪除。建議為驗收建立獨立的 Compose 專案、配置對應的埠，讓啟動、seed 與清除都用同一個測試專案。 [啟動與清除](https://github.com/Himegragi/CampusRestaurantSystem/blob/d350138/e2e/run.ps1#L28-L42)、[部署專案設定](https://github.com/Himegragi/CampusRestaurantSystem/blob/d350138/compose.yaml#L1-L19)、[Docker 文件](https://docs.docker.com/reference/cli/docker/compose/down/)

### P5 [Nit] 網頁修正跨越階段

`cab1d67` 的前端用語和窄螢幕導覽列修正屬 #22。依 #18 流程，在 #22 套用並向 #23 傳遞，讓單獨合併 #22 時包含該修正。 [畫面修正](https://github.com/Himegragi/CampusRestaurantSystem/commit/cab1d67)、[堆疊流程](https://github.com/Himegragi/CampusRestaurantSystem/pull/18)

### P6 [Nit] 80 埠被占用時，改用 443 無法讓 Compose 啟動

驗收 README 建議在 80 埠被占用時使用 443，但目前 Compose 啟動時會同時綁定這兩個埠。應寫明兩埠都須可用，或在獨立驗收專案提供可設定的埠。 [驗收指引](https://github.com/Himegragi/CampusRestaurantSystem/blob/d350138/e2e/README.md#L5-L9)、[埠設定](https://github.com/Himegragi/CampusRestaurantSystem/blob/d350138/compose.yaml#L8-L10)

## 需求

### P2 [Important] 桌面 1024 px 與指定瀏覽器的相容性未驗證

情境 1 的設定與情境 2～5 的桌面 fixture 都是 1280×800。報告以 Chromium 和 WebKit 引擎代表指定瀏覽器，目前沒有 1024 px 桌面或完整四款瀏覽器的紀錄。依 NFR-004、SDS §2.3，建議用 1024 px 實測桌面 Chrome、Edge，並補手機 Chrome、Safari 的實機或人工驗收證據。 [專案設定](https://github.com/Himegragi/CampusRestaurantSystem/blob/d350138/e2e/playwright.config.ts#L24-L38)、[桌面 fixture](https://github.com/Himegragi/CampusRestaurantSystem/blob/d350138/e2e/fixtures.ts#L69-L79)、[現有驗收證據](https://github.com/Himegragi/CampusRestaurantSystem/blob/d350138/mvp/acceptance/2026-12-07/README.md#L5-L12)

### P3 [Important] 部分重跑可產生看似整套通過的驗收摘要

Reporter 將本次未執行的舊案例併入摘要，再用本次時間標記結果。若全域設定失敗而沒有任何案例執行，則保留舊結果。驗收 README 將該檔作為逐筆證據，讀者無法僅靠摘要確認同一提交是否完成需求 §7 的展示。請為每次執行記錄 commit、本次選取的環境與整體狀態，並保留全域設定失敗的結果。 [Reporter](https://github.com/Himegragi/CampusRestaurantSystem/blob/d350138/e2e/reporter.ts#L40-L64)、[驗收摘要](https://github.com/Himegragi/CampusRestaurantSystem/blob/d350138/mvp/acceptance/2026-12-07/README.md#L1-L3)

### P4 [Important] 易用性證據未驗證成功訊息確實等到回應

共用驗收函式先等「處理中」再等結果，但未在釋放請求前檢查成功訊息尚未顯示。接單案例也只等 HTTP 200 和結果，README 卻列出接單已檢查處理中。依 NFR-006，建議用可控的請求閘門，在回應前檢查處理中且成功訊息不可見，再釋放請求驗證結果。 [共用驗證](https://github.com/Himegragi/CampusRestaurantSystem/blob/d350138/e2e/helpers.ts#L206-L224)、[接單案例](https://github.com/Himegragi/CampusRestaurantSystem/blob/d350138/e2e/tests/scenario-2-order-flow.spec.ts#L81-L94)、[驗收聲明](https://github.com/Himegragi/CampusRestaurantSystem/blob/d350138/mvp/acceptance/2026-12-07/README.md#L35-L39)

需求 §7 的五個展示情境均有對應案例，提交內的證據紀錄為 9 次通過，FR-023 兩個方向的數值均在 10 秒內。本輪查看測試與證據，未重跑 Playwright 或執行清除資料的腳本。
