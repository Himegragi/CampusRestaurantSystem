# MVP 六階段實作問答紀錄

整理日期：2026-12-07

工具：Claude Code。主對話模型 `claude-opus-5-5`，負責拆分工作、撰寫任務說明、審查與 git／PR 操作；程式由 `claude-sonnet-5-5` 子代理實作（依使用者在第 1、2 組問答的要求）。對話時間：2026-12-07 13:35～16:48（台北時間），共 7 組問答；第 8 組提問「先做2」產生了本紀錄，未收錄。

本檔依本機原始對話紀錄整理，收錄每組使用者提問與 Claude 顯示給使用者的回覆文字（含工作途中的簡短進度說明，其中幾則當時以英文顯示，照原樣保留）；未收錄讀檔、搜尋、指令執行等工具呼叫與輸出、子代理的完整對話，也未收錄模型的內部推理。

提問時間統一換算為台北時間（Asia/Taipei，UTC+08:00），並保留原始 UTC 時間與來源紀錄的行號。這些是使用者訊息的紀錄時間，不能用來推算人工閱讀時間或 AI 執行時間。

時間來源：本機原始對話紀錄 `C:/Users/user/.claude/projects/D--school-homework-----/c5699f53-5dc8-4bb3-9e8e-0c3f4766e83c.jsonl`。這是本機位置，其他成員的電腦無法開啟。

## 內容概要

- 決定實作 PR 一律由 Sonnet 5.5 子代理撰寫，Opus 負責拆分與審查；每個階段再細分成數個子任務（同一階段內相依的依序做，不相依的同時做）。
- 階段 1～6 各開一支草稿 PR（#19、#17、#20、#21、#22、#23），依序疊在前一支之上，並更新追蹤 PR #18。
- 將 Docker Desktop 安裝到 D 碟（先備份並解除殘留的舊版登記），之後各階段都以 `docker compose up` 實際驗證。
- 階段 6 以 Playwright 在真實瀏覽器跑完需求 §7 的五個展示情境，並保留截圖與 FR-023 量測；驗收時修正了畫面用語與窄螢幕版面。

---

## 1. 可以把實作的pr都用sonnet 5.5 sub agent實作嗎?

提問時間：**2026-12-07 13:35:07 +08:00**（原始 UTC `2026-12-07T05:35:07.054Z`，紀錄第 6 行）。

**使用者提問**

> 可以把實作的pr都用sonnet 5.5 sub agent實作嗎?

**AI 回覆**

可以。我已經把這個做法記成之後的規則：#18 列的六個階段，每支實作 PR 的程式都交給一個 Sonnet 5.5 子代理寫。

**分工**
- **子代理（Sonnet 5.5）**：每個階段開一個，在自己的 git worktree 裡寫程式和測試。完成前要跑 `node --test "mvp/**/*.test.ts"` 和 `python scripts/check_mvp.py`。
- **我（Opus）**：先依 SDS 對應的章節和 AGENTS.md 寫好任務說明交給子代理，再審它的 diff，小問題我直接改。commit、push 和 PR 也由我在 WSL 裡處理，commit 不加 AI 署名。

**要先決定的事**
按照 #18 的相依關係，現在能動工的是階段 1（執行環境與資料庫）和 #17 的階段 2（身分與角色）。階段 2 的登入服務要用到階段 1 的資料庫和交易介面，所以兩個一起開會有點衝突。

- **只開階段 1（建議）**：子代理建好 NestJS、PostgreSQL、資料庫遷移和交易介面，開一支草稿 PR。完成後再接 #17。缺點是暫時只有一條線在跑。
- **階段 1 和 #17 同時開**：兩個子代理一起做，#17 先補角色授權這類不用資料庫的部分。速度比較快，但 token 用量大約多一倍，之後 #17 也可能要改成配合階段 1 的介面。

你回「開始」的話，我就照建議只開階段 1。

## 2. 只開階段 1 opus 可以自己細分工作給sonnet 5.5 做

提問時間：**2026-12-07 13:39:09 +08:00**（原始 UTC `2026-12-07T05:39:09.653Z`，紀錄第 111 行）。

**使用者提問**

> 只開階段 1 opus 可以自己細分工作給sonnet 5.5 做

**AI 回覆**

I'll register the filter as `APP_FILTER` in `AppModule`, so any test app that imports `AppModule` gets it automatically. That's a small change, so I'm doing it myself.

骨架已經 commit 了（`a15a329`）。接下來兩個子代理會同時開工，各自負責不重疊的檔案。

Every check passed. Committing, pushing, and opening a draft PR.

The PR tool can't recognize the worktree path WSL creates, so I'll open the PR with `gh` instead.

階段 1 開好了，是草稿 PR [#19](https://github.com/Himegragi/CampusRestaurantSystem/pull/19)，在 `feat/mvp-runtime-db` 分支，#18 的追蹤表也填上了。本機的型別檢查、編譯和 19 個後端測試全部通過，原本的 `node --test` 和 `check_mvp.py` 也通過。CI 的 `check` 通過了，`server` 和 `docker` 兩個 job 在我結束時還在跑。

**分給三個 Sonnet 子代理**
1. **後端骨架**：建好 `server/` 的 NestJS 專案、統一的錯誤格式 `{ code, message, details? }`、`Clock` 和 `/health`。
2. **資料庫存取**：這個和第 3 個同時進行，兩邊改的檔案不重疊。
   - 依 SDS §2.2 做好 `Db.transaction`：依回傳值決定提交或回滾，拋例外時先回滾再往外拋，`Tx` 離開 `fn` 後就不能再用。
   - 資料庫遷移直接用 SQL 檔，沒有另外裝遷移套件。
   - 測試裡有一個驗證 DD-2 的案例：10 個交易同時鎖同一列，只會有一個成功。
3. **部署與 CI**：`compose.yaml`（Caddy、NestJS、PostgreSQL 17、Mailpit）、Dockerfile、`.env.example`，CI 另外加了 `server` 和 `docker` 兩個 job。

**我自己改的地方**
- 錯誤處理改成在模組裡註冊，之後的測試只要匯入 `AppModule` 就會套用。
- 拿掉 Caddy 的 HSTS 標頭。本機用 `localhost` 時，它會讓瀏覽器在一年內把所有 `http://localhost` 都強制轉成 HTTPS。
- 在 `server/README.md` 補上資料庫和測試的說明。

**要你留意的事**
- **Docker 還沒實際跑過**：這台電腦只有 Docker Desktop 的安裝檔，沒有裝好，所以映像建置要看 CI 的 `docker` job。真正執行 `docker compose up` 的那一次，需要有 Docker 的人確認。
- **本機測試資料庫**：專案路徑有中文，PostgreSQL 的 `initdb` 處理不了。測試會先把 PostgreSQL 執行檔複製到 `%TEMP%\campus-pg-test`（第一次約 100 MB）再啟動，Linux 的 CI 不受影響。
- **多出來的空資料夾**：第一次建 worktree 時路徑轉換出錯，在 `CampusRestaurantSystem\C:\Program Files\Git\mnt\d\...` 留下一串空資料夾。刪除指令被安全檢查擋下了，裡面沒有檔案，git 也不會追蹤，可以自己刪掉。

剛才的分工方式和這台機器上的幾個 git、PR 工具問題，我都記進記憶了，之後的階段會照同樣方式做。

## 3. 可以繼續做嗎?Docker幫我裝在D碟

提問時間：**2026-12-07 13:51:38 +08:00**（原始 UTC `2026-12-07T05:51:38.752Z`，紀錄第 412 行）。

**使用者提問**

> 可以繼續做嗎?Docker幫我裝在D碟

**AI 回覆**

趁 Docker 在安裝，我先開始階段 2（身分與角色）。先讀 SDS §3.1 和 #17 現有的程式。

Uninstall succeeded, and the old data disk is still there. Now installing to D:.

已經裝到 `D:\Docker\DockerDesktop`。接著啟動 Docker，確認引擎能用。

Docker 29.10.1 跑起來了。接著用它實際驗證 #19 的 `docker compose up`。

HTTPS 可以連上，`/health` 回應正常。不過 `http://localhost` 回了 404，不是預期中轉到 HTTPS，我查一下原因。

Looks good. Committing 2a, then starting 2b (login flow, controllers, guard).

審過了，流程和 SDS 一致。我自己跑一次完整檢查，再用 Docker 實際走一遍「寄碼 → 從 Mailpit 讀信 → 登入」。

從寄碼、讀信、登入到查詢身分，整個流程在 Docker 裡都正常。重寄時 429 帶的 `Retry-After` 也正確。接著 commit、push，並更新 #17 的說明。

Docker 已經裝在 D 碟，階段 1 在 Docker 上實際跑過了，階段 2 也做完並推上去。

**Docker**
- 程式裝在 `D:\Docker\DockerDesktop`，資料放在 `D:\Docker\wsl`，版本是 4.101，引擎 29.10.1。
- 第一次安裝失敗，原因是系統還登記著一份殘留的舊版 4.66，安裝程式堅持要裝回 C 碟。我先把舊的資料磁碟備份到 `D:\Docker\backup-20261207`（1.7 GB），解除舊版的登記後重新安裝。舊資料原本就在 D 碟，沒有受影響。確認不需要舊資料的話，備份可以刪掉。

**階段 1：[#19](https://github.com/Himegragi/CampusRestaurantSystem/pull/19)**
- CI 的 `check`、`server`、`docker` 三個 job 全部通過。
- 本機跑 `docker compose up`，四個服務都正常，`https://localhost/health` 回應正常。PR 說明已改成「驗證通過」。
- `http://localhost` 回 404，原因是你 WSL 裡的 Apache 占用了 port 80，請求被它接走。這是本機環境的問題，不是程式的錯。

**階段 2：[#17](https://github.com/Himegragi/CampusRestaurantSystem/pull/17)，在原本的 PR 上接著做**
- #17 已經合併了階段 1，base 改成 `feat/mvp-runtime-db`，所以 diff 只會顯示階段 2 的內容。
- 拆給兩個 Sonnet 子代理：
  1. 資料表、存取元件、Session、寄信元件、`seed:admin`。
  2. 登入流程、`AuthGuard`／`@Roles`、帳號管理 API、只收 JSON 的檢查，以及 SDS 3.1.6 表列的全部測試情境。
- 本機 83 個測試全部通過。在 Docker 裡也實際走過一遍：建立管理員、寄碼、從 Mailpit 讀到驗證碼、登入拿到 cookie、`/auth/me` 回傳正確，重寄回 429。
- #17 這次推上去之後的 CI，我結束時還在跑。

**子代理自己決定、你可以看一下的兩點**
- **寄信方式**：驗證碼信件改用 Mailpit 的 HTTP API 寄送，不用 SMTP，這樣不必新增 SOUP 套件。
- **新的環境變數**：多了 `LOGIN_CODE_SECRET`，是驗證碼雜湊用的密鑰，`.env.example` 和 `compose.yaml` 都已經補上。

**下一步**
兩支 PR 都還是草稿，要不要轉成正式審查、什麼時候合併，由你們決定。合併順序要先 #19 再 #17。

下一個是階段 3（商家與菜單），它會疊在 #17 上面。要繼續的話跟我說一聲，我會照同樣方式拆給 Sonnet 做。

## 4. 繼續

提問時間：**2026-12-07 14:10:26 +08:00**（原始 UTC `2026-12-07T06:10:26.211Z`，紀錄第 667 行）。

**使用者提問**

> 繼續

**AI 回覆**

#17 的 `server` 和 `docker` 都通過了，`check` 還在跑。接下來開始階段 3（商家與菜單）：新開一個 worktree，分支 `feat/mvp-menu` 疊在 #17 上面。

Looks right. Running full verification, then committing and opening the PR.

Confirmed: the database stores `第一餐廳` correctly as 4 UTF-8 characters, so the `????` came from Windows curl's command-line encoding. Opening the stage 3 PR now.

階段 3 做完了，是草稿 PR [#20](https://github.com/Himegragi/CampusRestaurantSystem/pull/20)，疊在 #17 上面。#18 的追蹤表也填上了。

**分給兩個 Sonnet 子代理**
1. **商家與菜單的 API**：資料表 `0003_menu.sql`、管理員管理商家、商家的接單開關與商品管理、不需登入的學生菜單。欄位驗證依需求的字數與數值範圍。商家相關端點的商家編號一律取自登入身分，請求裡夾帶其他商家的編號會被忽略。
2. **`MenuForOrders`**：階段 4 送單時呼叫的「檢查並保留可用量」與「加回可用量」，依 SDS 3.2.2 的鎖定順序和失敗優先順序實作。

**驗證結果**
- **測試**：118 個測試全部通過，我讓它連跑兩次確認不會時好時壞。
- **並行與鎖**：測試涵蓋了：
  - 10 筆訂單搶最後 1 份，只有 1 筆成功。
  - 兩筆訂單用相反順序鎖同樣兩個商品，連續並行 20 對也不會互相卡死。
  - 「暫停接單」和「送單」誰先誰後兩種情況，都在測試裡等資料庫確認真的在等鎖後才繼續，不是靠固定等幾秒。
- **Docker 實測**：管理員建立商家和商家帳號 → 商家登入、開啟接單、新增商品 → 學生菜單讀到正確資料。
- **中文顯示**：實測時中文一度顯示成 `????`，查過是 Windows curl 送命令列參數時的編碼問題。改用 UTF-8 檔案送出後，資料庫正確存成「第一餐廳」4 個字。

**CI**
- #17 這次的 CI 已經全部成功。`gh` 的列表還把 `check` 顯示成跑到一半，但該次執行的結果是 success，只是顯示沒更新。
- #20 的 CI 在我結束時還在跑。

**合併順序**
目前有三支疊在一起的草稿 PR，要依序合併：#19 → #17 → #20。三支都還沒有人審查。

下一個是階段 4（訂單交易與取餐），它是整個系統的核心：建單、重送去重、扣量、狀態轉換、取餐碼核對。要繼續的話跟我說，我會用同樣方式拆給 Sonnet 做。

## 5. 好

提問時間：**2026-12-07 14:22:25 +08:00**（原始 UTC `2026-12-07T06:22:25.039Z`，紀錄第 823 行）。

**使用者提問**

> 好

**AI 回覆**

開始階段 4。先讀 SDS §3.3 和現有的訂單狀態機。

4a 審過了，和 SDS 的送單步驟一致。先 commit，再交給 4b。

審過了。接下來跑完整驗證，然後在 Docker 裡實際走一遍完整的訂單流程。

階段 4 做完了，是草稿 PR [#21](https://github.com/Himegragi/CampusRestaurantSystem/pull/21)，疊在 #20 上面，#18 的追蹤表也填上了。後端的四個階段到這裡全部完成。

**分給兩個 Sonnet 子代理**
1. **4a 送單與查詢**：訂單資料表、送單去重、學生查詢訂單、查證送單結果、送單日誌。
2. **4b 狀態操作與商家端**：訂單狀態機、接單／拒單／取消／備妥／交付／未取、取餐碼核對、商家查詢訂單。

**驗證結果**
- **測試**：183 個測試全部通過，連跑兩次也都通過。
- **並行情境**：下面這幾種情況，測試都會先向資料庫確認兩個請求真的在搶同一筆資料，才放它們繼續。每一組都是只有一方成功，可用量只加回一次。
  - 同一個送單識別同時送出兩次，可用量剩 1 份和剩 2 份都測了。
  - 商家接單和學生取消同時發生。
  - 商家兩個分頁同時按「備妥」和「取消」。
  - 同一張訂單同時取消兩次。
- **Docker 實測**：學生送單成立（合計 190 元）→ 用原識別重送，拿回同一張訂單 → 可用量 5 → 3 → 商家清單看不到取餐碼和學生資料 → 接單 → 備妥 → 輸入錯誤取餐碼被拒 → 輸入正確取餐碼完成 → 學生端看到「已完成」。
- **CI**：#20 三個 job 都通過了，#21 的 CI 在我結束時還在跑。

**你可以看一下的一點**
`mvp/orders/` 裡原本的狀態機被 `審查紀錄.md` 當作 HW5 證據引用，我沒動它，伺服器另外用一份移植版。所以目前狀態機有兩份；以後轉換規則有改，兩份都要一起改。

**目前的 PR 狀態**
四支草稿 PR 疊在一起，要依序合併：#19 → #17 → #20 → #21。四支都還沒有人審查。疊得越多，前面的 PR 審查時一有修改，後面就要跟著同步，所以如果你們方便，可以先開始審 #19。

剩下兩個階段：
- **階段 5**：學生、商家、管理員三種前端畫面（React），是工作量最大的一段。
- **階段 6**：整合驗收，跑完需求 §7 的五個展示情境。

要繼續的話跟我說，階段 5 我會先依畫面拆成幾份再分給 Sonnet。

## 6. 繼續

提問時間：**2026-12-07 14:49:41 +08:00**（原始 UTC `2026-12-07T06:49:41.472Z`，紀錄第 1001 行）。

**使用者提問**

> 繼續

**AI 回覆**

開始階段 5（前端畫面）。先讀需求裡的畫面相關規定和 §7 的驗收展示情境。

5a 完成了，前端骨架、後端提供靜態檔、Docker 映像建置都通過。先 commit，接著學生端和商家／管理員端兩個子代理同時開工。

The student and merchant/admin agents are running in parallel. Meanwhile I'll check #21's CI.

#21's CI passed too. Waiting for the two frontend agents.

The merchant and admin pages are done. Three login-page tests are still asserting the old placeholder text, so they fail now that the real pages are in. I'll fix them myself once the student pages are finished.

Both sides are finished. Fixing the three login-redirect tests that still assert the placeholder text.

All 94 front-end tests pass. The merchant, admin, and student agents each wrote their own one-shot loading hook, so there are three copies. Let me compare them to see whether they can be merged.

商家和管理員的兩份完全一樣，我把它們合併成 `ui/useLoad.ts`。學生端那份的介面不同（以 path 為參數），保留不動。

前端 94 個測試全部通過。接著在 Docker 裡確認：前端頁面確實由後端提供，而且 API 路徑沒有被前端蓋掉。

前端頁面正常，`index.html` 帶 `no-cache`，資源檔帶長期快取；API 路徑也沒有被前端蓋掉。接著關掉容器、commit 並開 PR。

階段 5 做完了，是草稿 PR [#22](https://github.com/Himegragi/CampusRestaurantSystem/pull/22)，#18 的追蹤表也填上了。前端 94 個測試全部通過，Docker 上的整套系統也正常。不過畫面還沒在實體瀏覽器裡實際操作過。

**分給三個 Sonnet 子代理**
1. **骨架（先做）**：
   - 建好 `web/`，用 React 19 + Vite 7。執行時只用 React，沒有另外加套件，所以不必改 SOUP。
   - 共用部分：API 呼叫、登入（含重寄倒數）、每 5 秒輪詢的 `usePolling`、「載入中／成功／失敗」的顯示元件。
   - 後端改成同時提供前端頁面，Dockerfile 和 CI 也一起更新。
2. **學生端**：商家列表、菜單、購物車、我的訂單、訂單詳情，以及 SDS 3.3.2 規定的整套送單恢復流程：
   - 結果不明時只查詢、不自動重送。
   - 首次送出滿 10 分鐘後就只能查詢。
   - 多個分頁共用同一個送單識別。
   - 換帳號時看不到別人留下的購物車和待確認送單。
3. **商家端與管理端**（和學生端同時進行）：
   - 商家：訂單看板（篩選、輪詢、各種狀態操作、輸入取餐碼）、商品管理、接單開關。
   - 管理員：管理商家與帳號。

**我自己改的地方**
- **登入導向測試**：三個測試原本在找舊的「建置中」佔位文字，兩邊換上真的畫面後就失敗了。我改成檢查各區導覽列的連結。
- **重複的程式**：商家和管理員兩邊各寫了一份完全一樣的載入用 hook，我合併成 `ui/useLoad.ts`。學生端那份寫法不同，保留不動。

**驗證結果**
- **測試**：前端 94 個、後端 186 個，全部通過。SDS 3.3.6 列出的前端驗證情境（FR-011、FR-013、FR-015 每一條）都有對應的測試。
- **Docker**：`https://localhost/` 會回傳前端頁面，快取標頭設定正確，API 路徑也照常回應。

**還沒做的**
- **實際操作與版面**：還沒有人在真的瀏覽器裡逐頁操作過，也還沒用手機寬度 360 px 和桌面寬度 1024 px 確認版面，畫面好不好看也只有測試、沒有人看過。
- **更新速度**：FR-023「10 秒內顯示更新」還沒實際量測。

這些都是階段 6 整合驗收的工作。我可以在階段 6 用瀏覽器實際走完需求 §7 的五個展示情境，並截圖存證，要的話跟我說。

**目前的 PR 狀態**
- 五支草稿 PR 疊在一起，要依序合併：#19 → #17 → #20 → #21 → #22。都還沒有人審查。
- #22 的 CI 在我結束時還在跑。

## 7. 繼續

提問時間：**2026-12-07 15:34:36 +08:00**（原始 UTC `2026-12-07T07:34:36.934Z`，紀錄第 1267 行）。

**使用者提問**

> 繼續

**AI 回覆**

開始階段 6（整合驗收與交付）。我的規劃如下：
- **自動化腳本**：用 Playwright 寫一套端到端腳本，在真的瀏覽器裡跑需求 §7 的五個展示情境。
- **兩種裝置**：學生端用 360 px 的手機寬度，商家與管理員端用 1024 px 以上的桌面寬度。
- **證據**：同時量測 FR-023 的更新時間，並把每一步截圖存下來。
- **檢查**：截圖出來後，我會逐張看過，確認版面和內容。

所有情境都通過了。接下來我自己逐張檢查截圖，確認版面和內容。

除了上面那幾個，還有一處：學生導覽列的「待確認」標記也違反用語表，因為「待確認」只能用在「結果待確認」。我把所有畫面文字掃一遍。

跟我預期的一樣：導覽列標記改成「結果待確認」之後，和購物車頁面板的標題文字重複了，測試找到兩個元素。我改成用標題角色來找面板。

前端 94 個測試恢復全綠。現在重新跑一次完整的驗收腳本，讓截圖換成修正用語後的新版畫面。

The suite is running in the background on a freshly started stack. Meanwhile I'll check whether `AI_usage_record/` expects these sessions to be recorded.

The acceptance suite is still running. I'll write up the acceptance report once it finishes.

I've restarted the acceptance suite with the fixed script. It takes about 15 minutes.

The encoding is right now. Let me spot-check a few of the regenerated screenshots to confirm the new terms are in place.

截圖上用語都改好了。不過出現了一個版面問題：在 360 px 寬時，「結果待確認」標記比較長，把「購物車」三個字擠成直排。我看一下導覽列的 CSS。

Now I'll rerun scenario 4 alone to regenerate those screenshots and confirm the layout is fixed.

「購物車」恢復成同一行，標記換到第二行，版面正常了。接著寫驗收報告。

階段 6 做完了，MVP 的六支 PR 全部開好。需求 §7 的五個展示情境，我用真的瀏覽器在完整系統上跑了一遍，9 次執行全部通過。PR 是 [#23](https://github.com/Himegragi/CampusRestaurantSystem/pull/23)，#18 的追蹤表也填上了。

**驗收結果**

| 情境 | 手機 Chrome 引擎（360 px） | 手機 Safari 引擎（360 px） |
| --- | --- | --- |
| 1 管理員建立商家與帳號，商家上架商品並開啟接單（桌面） | 通過 | — |
| 2 學生送單 → 商家接單、備妥 → 輸入取餐碼完成 | 通過 | 通過 |
| 3 兩位學生搶最後 1 份 | 通過 | 通過 |
| 4 連點兩下、回應遺失後重新整理 | 通過 | 通過 |
| 5 取消訂單後可用量加回 | 通過 | 通過 |

- **FR-023 更新速度**：頁面都沒有重新整理，只靠自動更新。實際花的時間在 1.2～3.4 秒之間，上限是 10 秒。
- **一併確認的項目**：商家畫面看不到取餐碼；`<script>` 備註照原字顯示；每個操作都先顯示「處理中…」，伺服器回應後才顯示結果。
- **證據**：報告、59 張截圖和量測數據都放在 `mvp/acceptance/2026-12-07/`。要重跑的話，執行 `e2e/run.ps1`，它會從空的資料庫重新開始。

**截圖時發現並已修正的問題**
- **畫面用語**：有幾個詞是 `CONTEXT.md` 列為「避免使用」的說法，已全部改掉：店家 → 商家、可供應量 → 可用量、總額 → 合計、品項 → 餐點明細，導覽列的「待確認」改成「結果待確認」。
- **手機版面**：改成「結果待確認」後標記變長，在 360 px 寬時把「購物車」擠成直排。已改成標記換到第二行，並用新截圖確認過。
- **執行腳本**：`run.ps1` 在 Windows PowerShell 5.1 下會提早中止，產生的 `.env` 中文註解也會變成亂碼。兩個都修好了，中斷時留下的亂碼 `.env` 已經刪掉。

**限制**
- **沒用實機測**：沒有在實體 iPhone 和 Edge 上操作。Safari 是用相同的瀏覽器引擎模擬，Edge 和 Chrome 用的是同一個引擎。
- **CI 不會跑**：端到端腳本需要 Docker 和瀏覽器，所以沒有放進 CI。

**接下來需要你們決定的事**
1. **審查與合併**：六支草稿 PR 要依序合併：#19 → #17 → #20 → #21 → #22 → #23。都還沒有人審查，#23 的 CI 我結束時還在跑。
2. **AI 使用紀錄**：`AI_usage_record/` 收錄的是匯出的對話紀錄。這次的對話我沒辦法自己匯出，如果作業需要，要由你們匯出後加進去。
