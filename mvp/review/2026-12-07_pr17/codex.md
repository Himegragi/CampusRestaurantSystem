Codex（GPT-6）
b0955f4

Important 2 則、Nit 1 則、Pre-existing 0 則

PR #17「身分與角色」。以 WSL `gh` 核對 GitHub 基準及最新提交，待審範圍為 `git diff 2ad9d58...b0955f4`，共 34 個變更檔案。

## 規範

### P3 [Nit] Identity 模組匯出內部實作

`IdentityModule` 匯出 `LoginCodeRepository`、`SessionStore`、`CodeHasher` 等內部元件。SDS §2.1 只允許透過列出的介面互動。目前正式模組依賴授權介面，測試可從測試模組取得內部提供者。建議縮小匯出清單。 [IdentityModule](https://github.com/Himegragi/CampusRestaurantSystem/blob/b0955f4/server/src/identity/identity.module.ts#L24)

## 需求

### P1 [Important] Compose 部署指引漏掉建立第一位管理員

根目錄部署指引啟動 Compose 後即可使用系統，但啟動指令只做遷移及啟動 app。後端 README 另有 `seed:admin` 指令，部署流程未要求在首次登入前執行。若登記的信箱先登入，系統會建立學生帳號，之後 seed 會拒絕該信箱。依 FR-002 與 SDS §3.1.2，請把管理員信箱設定、遷移和 seed 的先後順序寫進 Compose 部署步驟，並用空庫走一次。 [部署指引](https://github.com/Himegragi/CampusRestaurantSystem/blob/b0955f4/README.md#L26-L33)、[seed 實作](https://github.com/Himegragi/CampusRestaurantSystem/blob/b0955f4/server/src/identity/seed-admin.ts#L6-L20)

### P2 [Important] 重抽達上限仍可能重發相同驗證碼

`requestCode` 重抽 10 次後會無條件寫入及寄信，即使新舊雜湊仍相同。正常使用亂數時機率極低，但此分支違反 FR-001「重寄後舊碼作廢」與 SDS §3.1.2 的重寄規則。請在上限時保留原紀錄並回報失敗，並以固定產生舊值的測試替身驗證。既有測試只驗證碰撞一次後抽到新碼。 [重抽及儲存](https://github.com/Himegragi/CampusRestaurantSystem/blob/b0955f4/server/src/identity/login.service.ts#L54-L62)

SDS §3.1.6 的寄碼冷卻與 `Retry-After`、並行兌換、Session、角色與帳號管理均有測試對應。寄信畫面的 429 行為在 #22 查核。
