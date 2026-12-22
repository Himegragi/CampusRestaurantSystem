# 覆蓋率比較（coverage）

量測 [白箱](../whitebox/README.md)、[黑箱](../blackbox/README.md)、[無框架](../noframework/README.md) 三套測試各自執行到多少受測程式（`server/src`、`web/src`），並比較「有測試框架」（白箱 ＋ 黑箱）與「沒有測試框架」（無框架）的差異。

## 結果（2026-12-22，受測程式 commit beba1e3，測試含對齊 STS v0.3 的修改）

量測時執行的測試都通過（黑箱沒有加 `-Slow`，略過驗證碼逾期 1 個）。敘述與分支覆蓋率如下（函式、行、各模組與各檔案見每次執行產生的 `report.md`）：

| | 後端 敘述 | 後端 分支 | 前端 敘述 | 前端 分支 |
| --- | ---: | ---: | ---: | ---: |
| 白箱（Vitest） | 89.0% | 81.5% | 91.9% | 83.1% |
| 黑箱（Playwright） | 88.8% | 80.0% | 86.6% | 75.6% |
| **有框架合計** | **92.8%** | **86.4%** | **92.0%** | **84.5%** |
| **無框架** | **89.9%** | **81.3%** | **26.2%** | **21.2%** |

**後端的差距小**（敘述差 2.9 個百分點）。三套都會經過同一個後端。820 個敘述逐一比較：

- 兩邊都執行到 736 個，只有有框架 25 個，只有無框架 1 個，三套都沒有 58 個。
- 只有有框架執行到的 25 個：
  - 9 個在測試專用的 `RecordingEmailSender` 裡。
  - 4 個是黑箱的瀏覽器載入靜態檔時設定快取標頭（`main.ts`）。
  - 其餘 12 個只有白箱執行到：輸入格式與查無資料的檢查、缺少 `LOGIN_CODE_SECRET`、seed-admin 遇到非管理員帳號，以及用 spy 製造的失敗（送單時的未知例外）。
- 只有無框架執行到的 1 個：建立帳號時服務層的信箱格式檢查（`account.service.ts` 第 48 行）。
- 三套都沒執行到的 58 個大多是防禦性的檢查，例如缺少環境變數、資料庫連不上（503）、migration 失敗、非 JSON 請求（415）、格式錯誤的請求內容。

**前端的差距大**（敘述 92.0% 對 26.2%）。無框架沒有瀏覽器，也沒有 jsdom、React Testing Library，所以只能執行 7 個不碰 React 的模組：送單、購物車、儲存、API client、格式、兩個驗證。

| 前端範圍 | 敘述數 | 有框架合計 | 無框架 |
| --- | ---: | ---: | ---: |
| 無框架能執行的 7 個模組 | 308 | 89.6% | 83.8% |
| 畫面元件與 React hook | 676 | 93.0% | 0% |

所以差距主要不是來自「有沒有測試框架」本身，而是來自執行環境：兩邊都能執行的程式（後端、不碰 React 的前端模組），覆蓋率相近；需要畫面的程式，只有帶瀏覽器或 jsdom 的有框架套件跑得到。

白箱與黑箱各自都比合計低，兩者互補：白箱補上製造的失敗與時間控制，黑箱補上真正的部署（伺服器啟動、真的寄信、migration、seed-admin）與真實瀏覽器。

## 怎麼算

各工具自己的覆蓋率報告（Vitest 的 coverage、c8 等）對「敘述」「分支」的切法不同，數字不能直接比較。這裡三套用同一份項目清單、同一種方法計算：

1. **項目清單（分母）**：用 TypeScript 編譯器解析原始碼，列出四種項目。三套共用這份清單，所以分母相同。
   - 敘述：可執行的敘述（只有型別的宣告、import 不算）
   - 分支：if 的兩條路（沒有 else 也算一條）、`? :` 的兩邊、`&&`／`||`／`??` 的每個運算元、switch 的每個 case
   - 函式：所有有本體的函式、方法、箭頭函式
   - 行：有敘述開始的行
2. **有沒有執行到（分子）**：三套都用 V8 引擎的區塊覆蓋率（記錄每段程式執行了幾次），經 source map 對回原始碼。每個項目取它開頭第一個對得到的位置，查那裡的執行次數；大於 0 就算執行到。

| 套件 | 資料來源 |
| --- | --- |
| 白箱 | Vitest 執行的程式。用自訂的 coverage provider（[lib/vitest-provider.mjs](lib/vitest-provider.mjs)）取得 V8 原始資料與實際執行的程式碼，含 globalSetup（建立範本資料庫時的 migration） |
| 黑箱 | Docker 裡的後端（`NODE_V8_COVERAGE`）＋ Chromium 執行的前端（Playwright 的 `page.coverage`） |
| 無框架 | Docker 裡的後端（同上）＋ 測試程序自己直接匯入執行的 `server/src`、`web/src` 的 `.ts` |

「有框架合計」是白箱或黑箱任一套執行到就算。

## 執行

需要 Node.js 24 以上與 Docker Desktop，白箱、黑箱已經執行過 `npm ci`。

```powershell
cd testing/coverage
npm ci                                   # 第一次
node run.mjs                             # 三套都跑，約 4～10 分鐘（含兩次重建系統；第一次建置映像較久）
node run.mjs --only whitebox             # 只量測白箱（不需要 Docker）
node run.mjs --only blackbox,noframework # 只量測這兩套
node run.mjs --analyze results/<資料夾>   # 不跑測試，用某次的原始資料重新產生報告
```

依序執行：白箱 → 重建系統、黑箱、取出覆蓋率 → 重建系統、無框架、取出覆蓋率 → 換算。每套都從乾淨的系統開始，彼此的資料不混在一起。結束時關閉系統；沒有 `.env` 時會自動建立，結束後刪除（加 `--keep` 則保留系統與 `.env`）。

> 重建系統會執行 `docker compose down -v`，刪除本機系統的資料庫內容（和平常 `docker compose up` 是同一套）。本機有要保留的資料時，先不要執行。

結果寫在 `results/<時間>_<commit>/`：

| 檔案 | 內容 |
| --- | --- |
| `report.md` | 整體與前後端的四種覆蓋率、逐項比較（兩者都有／只有一邊／都沒有）、各模組與各檔案、只有一邊執行到的函式、診斷 |
| `report.html` | 逐行檢視：每行標示三套是否執行到，底色表示有框架與無框架的比較，並列出沒走到的分支 |
| `summary.json` | 整體數字 |
| `meta.json`、`raw/` | 執行紀錄與原始資料（`--analyze` 用） |

## 量測時對系統與其他套件做了什麼

量測用的系統是同一份程式，只差在：

- 前端建置時產生 source map、不壓縮（覆蓋率才能對回原始碼）。
- app 容器設定 `NODE_V8_COVERAGE`，並載入 [lib/container-hook.cjs](lib/container-hook.cjs)：收到 `SIGUSR2` 時寫出覆蓋率，因為容器的 PID 1 是 `sh`，關閉系統時 node 收不到結束訊號。

這些都在執行時產生於 `.work/`（`Dockerfile` 是 `server/Dockerfile` 的副本、`compose.coverage.yaml` 疊加在 `compose.yaml` 上），不修改 `compose.yaml`、`server/Dockerfile`。映像另外命名為 `campus-restaurant-app-coverage`，不覆蓋平常的映像。

| 套件 | 修改 |
| --- | --- |
| 白箱 | 不修改；以命令列參數掛上自訂 provider |
| 黑箱 | `lib/fixtures.ts` 呼叫新增的 `lib/coverage.ts`：只有設定 `BLACKBOX_JS_COVERAGE` 時才收集瀏覽器覆蓋率，平常行為不變 |
| 無框架 | 不修改；以 `--no-rebuild` 執行，並設定 `NODE_V8_COVERAGE` |

## 限制

- **執行到不等於驗證過**：覆蓋率只說明測試期間這段程式跑過，不說明結果有被檢查。案例是否通過看各套件自己的報告。
- 黑箱的前端只收集 Chromium（桌面與手機版 Chrome）；手機版 Safari（WebKit）沒有這項功能，但同樣的學生端測試在手機版 Chrome 也會跑。
- 黑箱沒有加 `-Slow`，等 10 分鐘的驗證碼逾期測試不會執行。
- 分支不含 `?.`、參數預設值、try／catch。
- 前端打包時被移除的未使用程式，在黑箱一律算沒有執行到（瀏覽器本來就不會執行）。報告的「診斷」列出這類對不到位置的項目數。
- 和時間、並行有關的路徑（例如重試、等鎖）每次執行可能略有不同，覆蓋率會有小幅差異。

## 檔案

| 位置 | 內容 |
| --- | --- |
| `run.mjs` | 入口：依序執行三套測試、收集原始資料、產生報告 |
| `lib/sources.mjs` | 從 TypeScript 原始碼列出項目（分母） |
| `lib/evaluate.mjs` | V8 覆蓋率 ＋ source map → 每個項目的執行次數 |
| `lib/load.mjs` | 讀取各套件的原始資料 |
| `lib/analyze.mjs` | 合計、有框架與無框架的逐項比較 |
| `lib/report.mjs` | 產生 `report.md`、`report.html`、`summary.json` |
| `lib/docker.mjs` | 產生覆蓋率版本的 compose 設定、取出伺服器的覆蓋率 |
| `lib/vitest-provider.mjs` | 白箱用的 Vitest 自訂 coverage provider |
| `lib/container-hook.cjs` | 載入 app 容器的 node 程序，收到訊號時寫出覆蓋率 |
| `../blackbox/lib/coverage.ts` | 黑箱用：收集 Chromium 的覆蓋率 |
