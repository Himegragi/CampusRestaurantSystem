Claude Code（Claude Opus 5.5）
d350138

Important 1 則、Nit 3 則、Pre-existing 0 則

待審範圍：`git diff feat/mvp-web...feat/mvp-acceptance`（PR #23）。依據：需求 7 驗收展示、6 非功能需求。

五個展示情境都有對應的 e2e 測試，斷言和 `mvp/acceptance/2026-12-07/README.md` 的說法一致：情境 3 檢查一個 201、一個 409 `INSUFFICIENT_STOCK`，伺服器只有 1 張訂單；情境 4 用 `route.fetch()` 後 `abort` 模擬回應遺失，確認重新整理後沒有 POST；FR-019 同時檢查商家畫面文字與 API 回應。

## Important

**P1｜Important（待確認）｜`e2e/playwright.config.ts:28`、`mvp/acceptance/2026-12-07/README.md`**

- 問題：NFR-004 要求商家與管理端在 1024 px 以上可用，但桌面測試的寬度是 1280×800，驗收紀錄也寫 1280 px。#22 的 PR 說明把「1024 px 桌面寬度確認版面」留到本階段，本階段沒有完成。商家看板是 7 欄的表格，外層沒有橫向捲動容器，1024 px 時長備註可能撐出畫面。
- 依據：需求 NFR-004；SDS 2.3「共通需求對應」NFR-004。
- 建議：新增 1024×768 的桌面 project，至少跑情境 1 與商家看板，加上「沒有橫向捲動」的檢查與截圖。
- 另需由人決定：SDS 2.3 寫「在四種瀏覽器上走完展示流程」，本次用 WebKit 引擎代替 Safari、用 Chromium 代替 Edge。README 已列為限制，是否接受由組員決定。

## Nit

**P2｜Nit｜`web/src/` 共 14 個檔案**

- 問題：用語與 360 px 導覽列的修正屬於 #22 的畫面程式，卻改在本分支，違反 #18「3. 修改改在哪一層」。只合併 #22 時，`main` 會暫時帶著這些問題。
- 建議：見 #22 P1，移到 `feat/mvp-web` 後再往上合併；本分支合併後就不會再有這些差異。

**P3｜Nit｜`e2e/run.ps1:13`、`e2e/global-setup.ts:44`**

- 問題：寫死個人電腦的路徑 `D:\Docker\DockerDesktop\resources\bin`。路徑不存在時會略過，不會出錯，但其他組員看不懂用途。
- 建議：拿掉，改在 README 說明 `docker` 需在 PATH 中；或改讀環境變數。

**P4｜Nit｜`e2e/run.ps1:28,40`**

- 問題：`docker compose down -v` 作用在與平常部署相同的 compose 專案（`campus-restaurant`），會刪掉本機展示用的資料庫 volume。README 有寫會執行這個指令，但沒有提醒會清掉既有資料。
- 建議：用獨立的專案名稱（`docker compose -p campus-e2e ...`），或在 README 明確警告。

## 驗證表對應（需求 §7、FR-023）

| 項目 | 測試 |
| --- | --- |
| §7-1～§7-5 | `e2e/tests/scenario-1`～`scenario-5`，手機 Chromium 與 WebKit 各跑一次（情境 1 為桌面） |
| FR-023 兩個方向 | `scenario-2` 以 `timing()` 記錄，結果 1.2～3.4 秒 |
| NFR-001、NFR-006、FR-019 | `scenario-2` 的 `<script>` 備註、延遲 0.7 秒的處理中狀態、商家畫面與 API 不含取餐碼 |
| NFR-004 | 360 px 有；1024 px 沒有（見 P1） |

Playwright 不在 SDS 4 SOUP 表中，與 #19 P3 合併處理。
