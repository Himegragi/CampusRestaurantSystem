Claude Code（Claude Opus 5.5）
b0955f4

Important 0 則、Nit 2 則、Pre-existing 0 則

待審範圍：`git diff feat/mvp-runtime-db...feat/mvp-identity-login-rules`（PR #17）。依據：SDS 3.1 帳號元件、需求 5.1。

沒有 Important。寄碼與兌換流程（advisory lock、取鎖後取時間、`findSentAt` 讀已提交值、`checkCode` 三種結果、MISMATCH 才寫入）、Session、`AuthGuard` 與建立帳號的錯誤碼都和 SDS 3.1.2、3.1.3 一致。

## Nit

**P1｜Nit｜`server/src/identity/identity.module.ts:24`**

- 問題：`IdentityModule` 匯出了 `LoginCodeRepository`、`CodeHasher`、`LoginService`、`EMAIL_SENDER` 等內部類別。Menu、Orders 匯入本模組只是為了 `AuthGuard`，匯出內部類別等於允許其他元件直接讀寫 `login_codes`、`accounts`。
- 依據：SDS 2.1「元件之間只透過列出的介面互動，不讀寫其他元件的資料表」（DD-1）。
- 建議：只匯出 `AuthGuard` 與它需要的 `SessionStore`。測試用 `app.get()` 取得 provider 不受匯出影響。

**P2｜Nit｜`server/src/identity/email-sender.ts:13-15`**

- 問題：`MAILPIT_URL`、`MAIL_FROM` 在每次寄信時才檢查。`LOGIN_CODE_SECRET` 缺少時啟動就失敗（`code-hasher.ts:10`），這兩個缺少時 app 照常啟動，要到第一次寄碼才回 503，部署時不容易發現。
- 建議：移到建構子檢查，與 `CodeHasher` 一致。

## 驗證表對應（SDS 3.1.6）

| 列 | 測試 |
| --- | --- |
| FR-001 驗證碼兌換 | `login-code-check.test.ts`；`identity.http.test.ts` 的 INVALID／MISMATCH（第 6 次不加計）／MATCH／同時兌換 |
| FR-001 寄碼 | `identity.http.test.ts` 的 59.5 秒、恰滿 60 秒、舊碼已用、重抽、兩個首次並行、等鎖跨過 60 秒、45 秒失敗 `15`、`0` 的兩種情形、第 65 秒 `55`；「前端重新開頁收到 429」在 #22 `LoginPage.test.tsx` |
| FR-002 | 三種角色打每個端點、忽略本文帶的角色與編號、第二個商家帳號、管理員帶 `merchantId`、大寫信箱 |
| NFR-001 | cookie 屬性、4xx／5xx 與日誌不含驗證碼；「`<script>` 照原字顯示」在 #22、#23 |

沒有缺少測試的列。

## 其他檢查項目

- 權限：`/admin/accounts` 為 `@Roles('ADMIN')`；`/auth/me`、`/auth/logout` 需登入；角色只從 Session 讀取。
- 洩漏：驗證碼只存 HMAC；寄信失敗不記錄例外內容；登入回應主體不含 Session 編號；202／429／503 與信箱是否有帳號無關。
- 跨站請求偽造：寫入類請求非 JSON 回 415，cookie 為 `SameSite=Lax`。
