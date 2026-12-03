# 校園點餐系統 軟體設計規格書（SDS）

> SDS 草稿｜MVP 版 v1.0｜2026-12-02｜需求依據：[MVP 需求](./需求.md)

| 項目 | 內容 |
| --- | --- |
| 文件名稱 | 校園點餐系統 軟體設計規格書（Software Design Specification）MVP 版 |
| 版本 | v1.0 (初審) |
| 日期 | 2026-12-02 |
| 團隊 | Sam 汪不小心腳踏兩條船 |
| 作者 | Himegragi、gavin101213、effwe |
| Git repo | https://github.com/Himegragi/CampusRestaurantSystem |

This Template is the property of Cyrille Michaud. License terms: see http://blog.cm-dm.com/post/2011/11/04/License

## 1 簡介

### 1.1 文件概述

本文件描述校園點餐系統 MVP 的詳細設計。MVP 範圍見 [R1]：學生先點餐，商家接單備餐，學生看到「可取餐」再去拿；送單不會重複，商品不會超賣。第 2 章說明架構與設計決策，第 3 章逐一說明三個元件，第 4、5 章列出第三方軟體與關鍵需求。

### 1.2 參考文件

#### 1.2.1 專案參考文件

| # | 文件 | 說明 |
| --- | --- | --- |
| [R1] | `mvp/需求.md` | MVP 需求 v1.0，本文件的需求依據 |
| [R2] | `docs/SRS.md` | SRS v0.6 修訂 7，完整版需求；MVP 沿用其需求編號 |
| [R3] | `docs/SAD.md` | SAD v0.6，完整版架構；本文件沿用其技術選型，但不含背景工作 |
| [R4] | `CONTEXT.md` | 領域詞彙 |
| [R5] | `mvp/審查紀錄.md` | 設計審查的意見、決定與 AI 完整輸出 |

#### 1.2.2 標準參考文件

N/A：本系統不是醫療器材軟體，範本列出的 ISO 14971、IEC 62304 等醫療標準不適用。

## 2 軟體架構概觀

### 2.1 元件與依賴

系統由一個 React 前端與一個 NestJS 後端組成，資料都存在同一個 PostgreSQL。後端是模組化單體，分成三個元件：

| 元件 | 負責 | 依賴 |
| --- | --- | --- |
| 3.1 Identity | 登入、Session、角色檢查、建立帳號 | —（只有資料表外鍵參照 Menu 的 `merchants`） |
| 3.2 Menu | 商家資料、接單開關、商品、可用量 | Identity（`AuthGuard`） |
| 3.3 Orders | 送單、訂單狀態操作、訂單查詢 | Identity（`AuthGuard`）、Menu（`MenuForOrders`） |

依賴只有上表的方向。元件之間只透過列出的介面互動，不讀寫其他元件的資料表（DD-1）。唯一的例外是 `accounts.merchant_id` 以外鍵參照 `merchants`，只用來保證商家存在，不讀寫其中的資料；圖 2-A 以虛線表示，建立資料表時 `merchants` 要先於 `accounts`。

```mermaid
---
title: 圖 2-A 元件與依賴：三個元件、一個資料庫，箭頭指向被依賴的一方
config:
  flowchart:
    curve: step
  markdownAutoWrap: false
---
flowchart LR
    UI["瀏覽器（React）<br/>學生、商家、管理員畫面<br/>購物車存在 localStorage"]
    PX["proxy（Caddy）<br/>HTTPS"]
    subgraph APP["app（NestJS 單一程序）"]
        OR["Orders<br/>送單、狀態操作、查詢"]
        MN["Menu<br/>商家、商品、可用量"]
        ID["Identity<br/>登入、Session、AuthGuard"]
    end
    DB[("PostgreSQL")]
    MP["Mailpit"]

    UI -- "JSON；訂單頁每 5 秒輪詢" --> PX
    PX --> APP
    OR -- "MenuForOrders" --> MN
    OR -- "AuthGuard" --> ID
    MN -- "AuthGuard" --> ID
    ID -. "accounts.merchant_id 外鍵" .-> MN
    APP -- "Db（交易）" --> DB
    ID -- "EmailSender" --> MP
```

### 2.2 共用基礎設施

| 名稱 | 作用 | 使用者 |
| --- | --- | --- |
| `Db` | PostgreSQL 連線池。`transaction(fn)` 在同一條連線上執行：`fn` 回傳 `{ commit: true, value }` 就提交，`{ commit: false, value }` 就回滾，兩者都回傳 `value`；拋出例外（連線或 SQL 錯誤）就回滾並往外拋。業務失敗用回傳值表示，交易結束後才轉成 HTTP 回應。交易物件 `Tx` 只在 `fn` 內有效，其他元件的交易內方法只能用它執行 SQL，不能提交、回滾或保存 | 全部 |
| `Clock` | `now()` 取得伺服器時間（`Asia/Taipei`，DR-002）；測試時換成固定時間。SQL 不直接用 `now()`，時間一律由 `Clock` 傳入 | Identity、Orders |
| `EmailSender` | `send(to, subject, text)`；模擬交付時寄到 Mailpit | Identity |
| Repository 慣例 | 需要鎖列，或必須和其他寫入一起成敗的方法，第一個參數是 `Tx`；其他方法直接使用連線池 | 全部 |
| 錯誤格式 | 回應 `{ code, message, details? }`；HTTP 狀態與錯誤碼見各元件的 3.x.3 | 全部 |
| 前端畫面狀態 | 每個操作都顯示載入中、成功或失敗；伺服器回應前不顯示成功；斷線時顯示「連線中斷，結果未確認」（NFR-006） | 前端 |

### 2.3 執行環境

| 項目 | 內容 |
| --- | --- |
| 部署 | Docker Compose 單機：`proxy`（Caddy，提供 HTTPS）、`app`（NestJS，同時提供前端靜態檔）、`db`（PostgreSQL）、`mailpit` |
| 後端 | Node.js + TypeScript + NestJS，單一程序，沒有背景工作 |
| 前端 | React + TypeScript 響應式網站；購物車存在瀏覽器的 localStorage（DD-3） |
| 瀏覽器 | 學生端：手機版 Chrome、Safari，寬度 360 px 以上；商家與管理端：桌面版 Chrome、Edge，寬度 1024 px 以上（NFR-004） |
| 範圍限制 | 單一校園、僅繁體中文；沒有付款、退款、收款功能（DC-001、DC-002） |

#### 共通需求對應

| 需求 | 負責的設計 | 驗證方式 |
| --- | --- | --- |
| NFR-004 相容 | 2.3 瀏覽器 | 在四種瀏覽器上走完[需求 §7](./需求.md#7-驗收展示)的展示流程 |
| NFR-006 易用 | 2.2 前端畫面狀態 | 模擬伺服器錯誤與斷線，畫面不顯示成功 |
| DR-001 金額 | 金額欄位都用整數（`integer`） | 合計等於小計總和，沒有小數 |
| DR-002 時間 | `Clock` 取伺服器時間；欄位用 `timestamptz` | 修改瀏覽器時間不影響訂單時間 |
| DC-001、DC-002 範圍 | 只有一個校園；沒有付款相關的資料表與畫面 | 檢查畫面與 API 清單 |

### 2.4 設計決策與理由

| # | 決策 | 原則 | 主要取捨 | 核准者 |
| --- | --- | --- | --- | --- |
| DD-1 | 送單只透過兩個深介面 | Deep module、資訊隱藏 | 呼叫端簡單，但介面只適用於送單 | gavin101213 |
| DD-2 | 可用量用資料庫列鎖保護 | KISS | 實作簡單，但熱門商品的送單要排隊 | gavin101213 |
| DD-3 | 購物車只存在瀏覽器 | YAGNI、KISS | 少一張表與五個 API，但換裝置後購物車就不見 | gavin101213 |
| DD-4 | 送單去重靠訂單表的唯一限制 | KISS、YAGNI | 不必另建紀錄表，但失敗的送單只留在日誌 | gavin101213、effwe |
| DD-5 | 用輪詢顯示最新狀態 | KISS、YAGNI | 不必管理長連線，但會增加讀取量 | gavin101213 |
| HO-1 | 保留給人類決定：MVP 不做取餐時段 | — | 學生無法預約時間，換來文件與實作量減半 | effwe（2026-12-02） |

#### DD-1 送單只透過兩個深介面

- **背景**：送單時要一起檢查商家、商品、價格與可用量，再扣減可用量，漏掉一步就可能超賣（FR-014、NFR-002）。
- **決策**：Orders 對外只公開 `submitOrder`、`applyCommand` 兩個寫入方法。Menu 只提供 Orders 兩個方法：`reserveForOrder` 負責檢查並扣減，`releaseForOrder` 負責加回。Controller 不自己組合步驟，Orders 也不讀寫 `products` 表。
- **原則**：Deep module、資訊隱藏。介面很小，鎖與檢查順序藏在元件內部。
- **取捨**：`reserveForOrder` 是為送單量身設計的，其他用途無法重用；失敗原因要用回傳值表示，型別比較複雜。
- **替代方案**：Orders 直接查詢並扣減 `products`。這樣少一層介面，但庫存規則會分散在兩個元件。

#### DD-2 可用量用資料庫列鎖保護

- **背景**：兩人同時搶最後一份時，只能有一人成功（FR-009）。
- **決策**：在送單交易中，依商品編號排序後用 `SELECT … FOR UPDATE` 鎖住商品，檢查完再扣減；資料表另外加上 `CHECK (available >= 0)`。
- **原則**：KISS。直接使用 PostgreSQL 已有的保證，不另做分散式鎖或佇列。
- **取捨**：同一商品的送單會排隊等待，熱門商品在尖峰時可能變慢。MVP 不做負載驗收，日後需要時再改成單一條件更新。
- **替代方案**：樂觀鎖（版本號加重試，衝突時要重試，程式較複雜）；Redis 計數器（多一個服務，且和訂單不在同一個交易裡）。

#### DD-3 購物車只存在瀏覽器

- **背景**：購物車不保留可用量（FR-011），而且送單時伺服器本來就要重新檢查（FR-013、FR-014）。
- **決策**：購物車存在前端的 localStorage，伺服器沒有購物車的資料表與 API。
- **原則**：YAGNI、KISS。
- **取捨**：換手機或清除瀏覽器資料後，購物車就不見了；價格變動要到送單時才會發現。
- **替代方案**：伺服器端購物車。可以跨裝置使用，但要多一張資料表、約五個 API，以及清理規則。

#### DD-4 送單去重靠訂單表的唯一限制

- **背景**：重複點擊與網路重送，不能成立兩張訂單（FR-015）。
- **決策**：前端在第一次送出前產生一個 UUID 並保存，結果確定前的重送都沿用它，放在 `Idempotency-Key` 標頭；`orders` 表對 `(student_id, submission_key)` 設唯一限制。用同一個識別再送一次，就回傳原本的訂單。
- **原則**：KISS、YAGNI。
- **取捨**：失敗的送單不存進資料庫，只在日誌留下一行（3.3.2 送單日誌），重送時會重新檢查，有可能這次就成功；用同一個識別送出不同內容，仍然回傳原訂單，不會報錯。
- **替代方案**：另建送單處理紀錄表，保存成功與失敗的結果 24 小時（完整版 SAD 的做法），但要多一張表與到期清理。

#### DD-5 用輪詢顯示最新狀態

- **背景**：狀態改變後，10 秒內就要在畫面上看到（FR-023）。
- **決策**：訂單頁每 5 秒重新查詢一次，不使用 WebSocket 或推播。
- **原則**：KISS、YAGNI。
- **取捨**：開著的頁面越多，資料庫的讀取量越大；狀態最多延遲 5 秒才出現。
- **替代方案**：WebSocket 或 Server-Sent Events。更即時，但要處理連線管理與斷線重連。

#### HO-1 保留給人類決定：MVP 不做取餐時段

- **決策**：MVP 只保留可用量，不做取餐時段與時段容量（[R1] 決議 M-01）。
- **替代方案**：保留取餐時段與容量，設計與文件量大約增加一倍；或連可用量也不做，設計上幾乎沒有需要處理的難題。
- **取捨**：沒有取餐時段，學生不知道預計幾點可以拿，尖峰時可能在櫃台前等；換來的是文件與實作量減半。
- **為什麼保留給人類**：要不要讓學生選時間，會影響學生與商家的實際營運，屬於產品價值的判斷。AI 能列出影響與工作量，但無法替營運結果負責。
- **決定者**：專案負責人，2026-12-02。

## 3 軟體元件

### 3.1 帳號元件（Identity）

#### 3.1.1 設計描述

負責登入、Session、角色檢查，以及由管理員建立帳號；不負責商家資料（Menu）。

| 類別 | 職責 |
| --- | --- |
| `AuthController` | `POST /auth/code`、`POST /auth/login`、`POST /auth/logout`、`GET /auth/me` |
| `AccountAdminController` | `GET /admin/accounts`、`POST /admin/accounts`（管理員） |
| `LoginService` | `requestCode(email)` 寄出驗證碼；`login(email, code)` 驗證並建立 Session；`logout(sessionId)` |
| `LoginCodeRepository` | 執行 `login_codes` 的 SQL：`issue`（含 60 秒條件的單句寫入）、`lockByEmail`、`recordFailure`、`markUsed` |
| `AccountService` | `listAccounts()`、`createAccount(input)`、`getProfile(accountId)`；`findOrCreateStudent(tx, email)` |
| `SessionStore` | `create(tx, accountId)`、`resolve(sessionId)`、`revoke(sessionId)` |
| `AuthGuard` | 從 cookie 取得 Session，產生 `Actor`；搭配 `@Roles(...)` 指定允許的角色 |
| `Actor`（值物件） | 依角色分成 `StudentActor`、`MerchantActor`、`AdminActor`，都有 `accountId`、`role`；只有 `MerchantActor` 有 `merchantId`，而且不可為空。需要商家編號的方法只收 `MerchantActor` |

| 資料表 | 欄位 |
| --- | --- |
| `accounts` | `id`、`email`（唯一）、`role`（`STUDENT`／`MERCHANT`／`ADMIN`）、`merchant_id`（唯一，可為空，外鍵指向 `merchants`） |
| `login_codes` | `email`（主鍵）、`code_hash`、`sent_at`、`expires_at`、`failed_attempts`、`used_at` |
| `sessions` | `id`（256 位元隨機值）、`account_id`、`expires_at` |

```mermaid
---
title: 圖 3.1-A Identity 類別圖：誰負責登入、Session 與角色檢查
config:
  flowchart:
    curve: step
  markdownAutoWrap: false
---
classDiagram
    direction LR
    class AuthController {
        +requestCode(body) void
        +login(body) LoginResult
        +logout(sid) void
        +me(actor) AccountView
    }
    class AccountAdminController {
        +listAccounts(actor) AccountView[]
        +createAccount(actor, body) AccountId
    }
    class LoginService {
        +requestCode(email) void
        +login(email, code) Session
        +logout(sessionId) void
        -checkCode(row, codeHash, now) boolean
    }
    class LoginCodeRepository {
        +issue(email, codeHash, now) boolean
        +lockByEmail(tx, email) LoginCode
        +recordFailure(tx, email) void
        +markUsed(tx, email, now) void
    }
    class AccountService {
        +listAccounts() AccountView[]
        +createAccount(input) AccountId
        +getProfile(accountId) AccountView
        +findOrCreateStudent(tx, email) Account
    }
    class SessionStore {
        +create(tx, accountId) Session
        +resolve(sessionId) Actor
        +revoke(sessionId) void
    }
    class AuthGuard {
        +canActivate(context) boolean
    }
    class Actor {
        <<union>>
        StudentActor
        MerchantActor
        AdminActor
    }
    class Db {
        <<interface>>
        +transaction(fn) T
    }
    class EmailSender {
        <<interface>>
        +send(to, subject, text) void
    }
    class MailpitEmailSender
    class Clock {
        <<interface>>
        +now() Date
    }

    AuthController --> LoginService
    AuthController --> AccountService
    AccountAdminController --> AccountService
    LoginService --> LoginCodeRepository
    LoginService --> Db
    LoginService --> AccountService
    LoginService --> SessionStore
    LoginService --> EmailSender
    LoginService --> Clock
    AuthGuard --> SessionStore
    AuthGuard ..> Actor : 產生
    MailpitEmailSender ..|> EmailSender
```

#### 3.1.2 流程

**登入**（FR-001）

1. `requestCode`：以 `normalizeEmail` 處理信箱，用 `crypto.randomInt` 產生 6 位數字，並取一次 `$now = Clock.now()`。以 HMAC-SHA256（伺服器密鑰）存雜湊並覆寫該信箱原有的驗證碼，舊碼因此作廢；`sent_at` 設為 `$now`，`expires_at` 設為 `$now` 加 10 分鐘，`failed_attempts` 歸 0，`used_at` 清為 NULL。寫入用一句 `INSERT … ON CONFLICT (email) DO UPDATE … WHERE login_codes.sent_at <= $now - interval '60 seconds'`，不另開交易；沒有寫入任何列，代表 60 秒內已寄過，回傳 429 `RESEND_TOO_SOON` 且不寄信，保留舊碼原有狀態。因為判斷與寫入是同一句，同時送出兩次也只會寄一封。寫入後才寄信；寄信失敗就回傳 503 `EMAIL_SEND_FAILED`，不還原寫入（舊碼已作廢），60 秒後才能重寄，前端顯示倒數。其他情況不論信箱有沒有帳號，都回傳 202。
2. `login`：在同一個交易內，以 `SELECT … FOR UPDATE` 鎖住該信箱的驗證碼列。
   - 沒有驗證碼、已使用、已過期，或錯誤次數已達 5 次：回傳 `CODE_INVALID`。
   - 雜湊不符：`failed_attempts` 加 1，以 `commit: true` 結束交易，再回傳 `CODE_INVALID`。
   - 雜湊相符：寫入 `used_at`；用信箱找帳號，找不到就建立學生帳號；建立 Session（24 小時後到期），提交後設定 cookie。

   因為鎖住了同一列，同一組驗證碼同時兌換兩次時，只有一次成功。SQL 由 `LoginCodeRepository` 執行；上述哪一種情況，由純函式 `checkCode(row, codeHash, now)` 判斷，單元測試不需資料庫。`logout` 刪除 Session；`GET /auth/me` 由 `AccountService.getProfile` 讀取信箱。

**信箱正規化**：`normalizeEmail` 去除前後空白並轉成小寫。寄碼、登入、建立帳號與 `seed:admin` 都先經過它，`accounts.email` 與 `login_codes.email` 只存正規化後的值。

**受保護請求**（FR-002）：`AuthGuard` 讀取 cookie `sid`，查詢尚未到期的 Session 與對應帳號。找不到就回傳 401；角色不在 `@Roles` 的允許清單中就回傳 403；通過後把 `Actor` 交給 controller。資料歸屬由各元件把 `Actor` 的 `accountId`、`merchantId` 加進查詢條件來檢查（3.2.4、3.3.4）。

**建立帳號**（FR-002）：管理員送出 `{ email, role, merchantId? }`，`role` 只能是 `MERCHANT` 或 `ADMIN`；建立 `MERCHANT` 時必須帶 `merchantId`。資料庫的唯一限制會擋住重複的信箱（`EMAIL_TAKEN`），以及同一商家的第二個帳號（`MERCHANT_HAS_ACCOUNT`）；`merchantId` 不存在時外鍵限制失敗，回傳 404。學生帳號只能在登入時自動建立。管理員用 `GET /admin/accounts` 查看已建立的商家與管理員帳號。第一位管理員在部署時用 `npm run seed:admin` 建立，信箱取自環境變數 `FIRST_ADMIN_EMAIL`。

#### 3.1.3 介面

| 介面 | 呼叫者 | 輸入 | 輸出 | 錯誤 |
| --- | --- | --- | --- | --- |
| `POST /auth/code` | 任何人 | `{ email }` | 202 | 400 `VALIDATION_ERROR`、429 `RESEND_TOO_SOON`、503 `EMAIL_SEND_FAILED` |
| `POST /auth/login` | 任何人 | `{ email, code }` | 200 `{ role }`，並設定 cookie | 422 `CODE_INVALID` |
| `POST /auth/logout` | 已登入者 | — | 204 | — |
| `GET /auth/me` | 已登入者 | — | `{ accountId, email, role, merchantId }` | 401 `UNAUTHENTICATED` |
| `GET /admin/accounts` | 管理員 | — | 商家與管理員帳號 `[{ accountId, email, role, merchantId }]`，不含學生 | — |
| `POST /admin/accounts` | 管理員 | `{ email, role, merchantId? }` | 201 `{ accountId }` | 400、404（商家不存在）、409 `EMAIL_TAKEN`、`MERCHANT_HAS_ACCOUNT` |
| `AuthGuard`、`@Roles()` | Menu、Orders 的 controller | 請求 | `Actor` | 401 `UNAUTHENTICATED`、403 `FORBIDDEN` |

**重複送出**：60 秒內重送 `requestCode` 得到 429，舊碼狀態不變；滿 60 秒才會產生新碼，並讓舊碼作廢。`login` 成功後如果重送，會因為驗證碼已使用而得到 `CODE_INVALID`；這時前端改呼叫 `GET /auth/me`，確認是否已經登入。

#### 3.1.4 元件安全設計

- 驗證碼只存雜湊；系統運作日誌不記錄驗證碼與 Session id（NFR-001）。
- 同一組驗證碼錯 5 次就作廢，同一信箱 60 秒內不能重寄，所以每分鐘最多猜 5 次；一天最多約 7,200 次，猜中機率約 0.7%。每小時寄送上限仍然延後（[R1] §2），MVP 接受這個風險。
- Session id 用 `crypto.randomBytes(32)` 產生；登出時刪除，24 小時後到期。
- `requestCode` 的回應（202 或 429）與信箱是否已有帳號無關，不透露帳號是否存在。

#### 3.1.5 介面安全設計

所有介面都由瀏覽器呼叫，跨越信任邊界。

| 威脅 | 防護 |
| --- | --- |
| 猜驗證碼 | 每組錯 5 次作廢、10 分鐘後到期；同一信箱 60 秒內不能重寄；剩餘風險見 3.1.4 |
| 竊取 Session | cookie 設定 `HttpOnly`、`Secure`；只能透過 HTTPS 傳送 |
| 跨站請求偽造 | cookie 設定 `SameSite=Lax`；API 只接受 `application/json`，跨站表單無法送出 |
| 提升權限 | 角色只從 Session 讀取，不採信請求帶來的角色；`/admin/*` 只允許管理員 |

#### 3.1.6 需求對應

| 需求 | 負責的設計 | 驗證方式 |
| --- | --- | --- |
| FR-001 登入 | `LoginService`；鎖住 `login_codes` 的列；`sent_at` 條件寫入 | 單元測試：逾期、已作廢、錯 5 次；整合測試：同一組驗證碼同時兌換兩次只成功一次；59 秒時重寄得到 429，登入成功後，滿 60 秒重寄的新碼可再次登入且只能使用一次；寄信失敗得到 503，之後 60 秒內重寄得到 429（以固定 `Clock` 測試） |
| FR-002 角色與授權 | `AuthGuard`、`@Roles`；`accounts.merchant_id` 唯一限制 | 以三種角色呼叫每個端點；修改請求中的編號；為同一商家建立第二個帳號會被拒；以含大寫的信箱建立商家帳號後，用小寫信箱登入得到商家角色 |
| NFR-001 安全 | 3.1.4、3.1.5 | 檢查 cookie 屬性；搜尋日誌，確認沒有驗證碼 |

### 3.2 菜單元件（Menu）

#### 3.2.1 設計描述

負責商家資料、接單開關、商品與可用量，也負責送單時的「檢查並保留」，但只提供給 Orders 使用。不負責訂單狀態（Orders）與帳號（Identity）。

| 類別 | 職責 |
| --- | --- |
| `MerchantAdminController` | `POST /admin/merchants`、`PATCH /admin/merchants/:id`（管理員） |
| `MerchantSelfController` | `GET /merchant/me`、`PATCH /merchant/accepting`（商家） |
| `ProductController` | `GET /merchant/products`、`POST /merchant/products`、`PATCH /merchant/products/:id`（商家） |
| `PublicMenuController` | `GET /merchants`、`GET /merchants/:id/menu`（不需登入） |
| `MenuService` | 以上操作的業務規則與欄位驗證 |
| `MenuForOrders`（介面） | `reserveForOrder(tx, request)`、`releaseForOrder(tx, lines)`；只給 Orders 使用。`ReserveResult` 是 `ReserveOk` 或 `ReserveRejected`，以 `ok` 區分 |
| `StockReservation` | 實作 `MenuForOrders`：鎖住商品、檢查、扣減與加回 |
| `MerchantRepository`、`ProductRepository` | 執行 SQL |

| 資料表 | 欄位 |
| --- | --- |
| `merchants` | `id`、`name`、`location`、`pickup_instructions`、`accepting`（預設 false） |
| `products` | `id`、`merchant_id`、`name`、`unit_price`（CHECK 1～9999）、`listed`、`available`（CHECK ≥ 0）、`updated_at` |

```mermaid
---
title: 圖 3.2-A Menu 類別圖：管理介面與給 Orders 的保留介面分開
config:
  flowchart:
    curve: step
  markdownAutoWrap: false
---
classDiagram
    direction LR
    class MerchantAdminController {
        +create(actor, body) MerchantId
        +update(actor, id, body) MerchantView
    }
    class MerchantSelfController {
        +me(actor) MerchantView
        +setAccepting(actor, body) MerchantView
    }
    class ProductController {
        +list(actor) ProductView[]
        +create(actor, body) ProductView
        +update(actor, id, body) ProductView
    }
    class PublicMenuController {
        +listMerchants() MerchantSummary[]
        +getMenu(merchantId) MenuView
    }
    class MenuService {
        +createMerchant(input) MerchantId
        +updateMerchant(id, patch) MerchantView
        +setAccepting(merchantId, accepting) MerchantView
        +createProduct(merchantId, input) ProductView
        +updateProduct(merchantId, productId, patch) ProductView
        +listMerchants() MerchantSummary[]
        +getMenu(merchantId) MenuView
        +getMerchant(merchantId) MerchantView
        +listProducts(merchantId) ProductView[]
    }
    class MenuForOrders {
        <<interface>>
        +reserveForOrder(tx, request) ReserveResult
        +releaseForOrder(tx, lines) void
    }
    class StockReservation {
        -mergeLines(lines) Line[]
        -check(merchant, products, lines) Failure
    }
    class ReserveOk {
        <<value>>
        +ok = true
        +merchantName
        +snapshotsByProductId
    }
    class ReserveRejected {
        <<value>>
        +ok = false
        +code
        +products
    }
    class MerchantRepository {
        +findById(id) Merchant
        +lockShared(tx, id) Merchant
        +insert(input) MerchantId
        +update(id, patch) Merchant
    }
    class ProductRepository {
        +listByMerchant(merchantId, listedOnly) Product[]
        +insert(merchantId, input) Product
        +lockByIds(tx, ids) Product[]
        +decreaseAvailable(tx, id, quantity) void
        +increaseAvailable(tx, id, quantity) void
        +update(merchantId, id, patch) Product
    }

    MerchantAdminController --> MenuService
    MerchantSelfController --> MenuService
    ProductController --> MenuService
    PublicMenuController --> MenuService
    MenuService --> MerchantRepository
    MenuService --> ProductRepository
    StockReservation ..|> MenuForOrders
    StockReservation --> MerchantRepository
    StockReservation --> ProductRepository
    StockReservation ..> ReserveOk : 成功時回傳
    StockReservation ..> ReserveRejected : 失敗時回傳
```

#### 3.2.2 流程

**送單時保留**（`reserveForOrder`，在 Orders 的交易內執行；FR-005、007、009、013、014）

輸入為 `merchantId` 與多筆 `{ productId, quantity, expectedName, expectedUnitPrice }`。

1. 以 `SELECT … FROM merchants WHERE id = $id FOR SHARE` 讀取並鎖住商家。商家不存在或 `accepting = false` 時，回傳 `MERCHANT_NOT_ACCEPTING`。
2. 保留原始明細，另依 `productId` 加總數量，供鎖列、檢查可用量及扣減使用。
3. 以 `SELECT … FROM products WHERE id = ANY($ids) ORDER BY id FOR UPDATE` 鎖住商品。依編號排序，可以避免兩筆訂單互相等待而死結（DD-2）。
4. 檢查全部商品，依以下優先順序回傳第一類失敗，並列出所有受影響的商品：
   - 商品不存在、不屬於該商家或已下架：`PRODUCT_UNAVAILABLE`
   - 任一原始明細的 `expectedName` 或 `expectedUnitPrice` 與鎖定商品不同：`PRICE_CHANGED`，附上最新的名稱與單價
   - `available` 小於合併後的數量：`INSUFFICIENT_STOCK`，附上目前的可用量
5. 全部通過後，對每項商品執行 `UPDATE products SET available = available - $q`，並回傳商家名稱，以及以 `productId` 為鍵的商品快照 `snapshotsByProductId`（名稱與商品單價）。

並行時，第二筆送單會在步驟 3 等第一筆提交，之後讀到的是已扣減的可用量。商家同時修改可用量，也會在同一列等待。步驟 1 的共享鎖不會讓送單彼此等待，但會擋住切換接單開關的 `UPDATE merchants`。暫停接單與送單同時發生時，以先鎖住商家列的一方為準：送單先鎖住，暫停要等它提交才完成，訂單照常成立；暫停先寫入，送單要等暫停提交，之後讀到 `accepting = false` 而被拒。因此商家看到「已暫停接單」時，之前的訂單都已成立並會出現在訂單頁，之後不會再成立新訂單（FR-005）。鎖的順序一律先商家、後商品，不會死結。

**加回**（`releaseForOrder`；FR-018）：同一商品先加總數量，依商品編號排序後，執行 `UPDATE products SET available = available + $q`；商品已下架也照樣加回。只有 Orders 在訂單從待商家確認改成已取消時才會呼叫，「只加回一次」由 Orders 保證（3.3.2）。

**商家與商品維護**（FR-004、005、007、009）：`PATCH` 只更新請求中有提供的欄位。商家端的 `/merchant/*` 條件加上 `merchant_id = actor.merchantId`，更新到 0 列就回傳 404；管理員的 `/admin/merchants/:id` 不受此限。新增商品時沒有指定 `listed`，預設為上架。可用量直接設成商家填寫的新值；不檢查版本，兩個分頁同時修改時，以後送出的為準（商家帳號本來就是共用的）。

**學生菜單**（FR-007）：`GET /merchants` 回傳全部商家與 `accepting`；`GET /merchants/:id/menu` 只回傳 `listed = true` 的商品與 `available`，可用量為 0 的商品在畫面上顯示「售完」。

#### 3.2.3 介面

| 介面 | 呼叫者 | 輸入 | 輸出 | 錯誤 |
| --- | --- | --- | --- | --- |
| `POST /admin/merchants` | 管理員 | `{ name, location?, pickupInstructions? }` | 201 `{ merchantId }` | 400 |
| `PATCH /admin/merchants/:id` | 管理員 | 同上，可只送部分欄位 | 200 商家 | 400、404 |
| `GET /merchant/me` | 商家 | — | 商家資料與 `accepting` | — |
| `PATCH /merchant/accepting` | 商家 | `{ accepting }` | 200 商家 | 400 |
| `GET /merchant/products` | 商家 | — | 全部商品（含下架） | — |
| `POST /merchant/products` | 商家 | `{ name, unitPrice, available, listed? }` | 201 商品 | 400 |
| `PATCH /merchant/products/:id` | 商家 | 上述欄位，可只送部分 | 200 商品 | 400、404 |
| `GET /merchants` | 任何人 | — | `[{ id, name, location, accepting }]` | — |
| `GET /merchants/:id/menu` | 任何人 | — | 商家資料與上架商品 `[{ id, name, unitPrice, available }]` | 404 |
| `reserveForOrder` | Orders | 見 3.2.2 | `{ ok: true, merchantName, snapshotsByProductId }` 或 `{ ok: false, code, products }` | 業務拒絕用回傳值表示；資料庫錯誤照常拋出 |
| `releaseForOrder` | Orders | `[{ productId, quantity }]` | — | — |

**效能**：每次送單鎖住的列數等於訂單中的商品項數。熱門商品的送單會排隊；以 30 家商家的規模來說，可以接受（DD-2）。

#### 3.2.4 元件安全設計

- 商家只能操作自己的資料：所有 `/merchant/*` 的查詢都加上 `merchant_id = actor.merchantId`，`merchantId` 一律不從請求讀取。
- 欄位長度與數值範圍先在 `MenuService` 驗證，資料庫的 CHECK 再擋一次。可用量的上限 9,999 只限制商家輸入；資料庫只檢查 `available >= 0`，加回後可以超過 9,999，拒單與取消不會因此失敗。
- 前端以純文字顯示商品名稱，不使用 `dangerouslySetInnerHTML`（NFR-001）。

#### 3.2.5 介面安全設計

| 威脅 | 防護 |
| --- | --- |
| 改網址中的 `:id`，修改其他商家的商品 | 查詢條件加上 `merchant_id`，查不到就回傳 404 |
| 送出負數或過大的可用量 | `MenuService` 只接受 0～9,999；資料庫 CHECK 再擋負數 |
| 學生或商家呼叫 `/admin/*` | `@Roles('ADMIN')` |
| 從外部呼叫 `reserveForOrder` | 不對外提供，只能在後端程序內呼叫 |

#### 3.2.6 需求對應

| 需求 | 負責的設計 | 驗證方式 |
| --- | --- | --- |
| FR-004 商家資料 | `MenuService.createMerchant`、`updateMerchant` | 建立後讀回的資料正確；名稱空白或 31 字被拒；新商家的 `accepting` 為 false |
| FR-005 接單開關 | `merchants.accepting`；`reserveForOrder` 步驟 1 | 暫停接單後送單，得到 `MERCHANT_NOT_ACCEPTING`；整合測試：送單交易鎖住商家時切換暫停，暫停在送單提交後才完成，之後的送單被拒 |
| FR-007 商品 | `MenuService` 驗證；學生菜單只回傳上架商品 | 單價 0、-1、10000、1.5 被拒；下架商品不在菜單中，送單得到 `PRODUCT_UNAVAILABLE` |
| FR-009 可用量 | `StockReservation`：依序鎖列、合併數量；CHECK ≥ 0 | 單元測試：合併數量；整合測試：兩人同時搶最後 1 份，只有 1 人成功；可用量設為 9,999 後拒單，加回成功 |
| FR-013 送單前再確認 | `reserveForOrder` 比對名稱與單價 | 同商品兩筆預期單價 50、60，現價 60：整單回傳 `PRICE_CHANGED` 且庫存不變；兩筆均確認後保留各自備註並按總數扣減 |

### 3.3 訂單元件（Orders）

#### 3.3.1 設計描述

負責送單、訂單狀態操作與訂單查詢；可用量如何檢查與扣減，則交給 Menu（DD-1）。

| 類別 | 職責 |
| --- | --- |
| `StudentOrderController` | `POST /orders`、`GET /orders`、`GET /orders/:id`、`POST /orders/:id/cancel` |
| `MerchantOrderController` | `GET /merchant/orders`、`POST /merchant/orders/:id/:action` |
| `OrderService` | 只有兩個寫入方法：`submitOrder(actor, key, request)`、`applyCommand(actor, orderId, command)`；另有查詢方法。回應在這裡組成：學生拿到 `OrderView`，商家拿到 `MerchantOrderView`（圖中 `applyCommand` 依角色回傳其中一種，寫成 `ActorOrderView`）；controller 不接觸完整的 `Order` |
| `OrderStateMachine` | 純函式（圖中的 `OptionalOrderStatus` 表示 `OrderStatus` 或 `null`）：`next(status, expectedStatus, action, role)` 回傳新狀態或 `null`；`releasesStock(from, to)` |
| `PickupCodeGenerator` | 產生 4 位數字的取餐碼 |
| `OrderRepository` | 執行 SQL |

| 資料表 | 欄位 |
| --- | --- |
| `orders` | `id`（訂單編號）、`student_id`、`merchant_id`、`merchant_name`（快照）、`submission_key`、`status`、`total`、`pickup_code`、`cancel_reason`、`cancelled_by`（`STUDENT`／`MERCHANT`）、`created_at`、`accepted_at`、`ready_at`、`completed_at`、`cancelled_at`、`uncollected_at`；唯一限制 `(student_id, submission_key)` |
| `order_items` | `order_id`、`product_id`、`product_name`、`unit_price`、`quantity`、`subtotal`、`note` |

`OrderStateMachine` 的轉換表（FR-016～020）：

| `action` | 角色 | 從 | 到 | 加回可用量 | 寫入時間 |
| --- | --- | --- | --- | --- | --- |
| `cancel` | 學生 | 待商家確認 | 已取消 | 是 | `cancelled_at` |
| `reject` | 商家 | 待商家確認 | 已取消 | 是 | `cancelled_at` |
| `accept` | 商家 | 待商家確認 | 製作中 | — | `accepted_at` |
| `cancel` | 商家 | 製作中、可取餐 | 已取消 | 否 | `cancelled_at` |
| `ready` | 商家 | 製作中 | 可取餐 | — | `ready_at` |
| `complete` | 商家 | 可取餐 | 已完成 | — | `completed_at` |
| `uncollected` | 商家 | 可取餐 | 未取 | — | `uncollected_at` |

```mermaid
---
title: 圖 3.3-A Orders 類別圖：兩個寫入方法、純函式狀態機
config:
  flowchart:
    curve: step
  markdownAutoWrap: false
---
classDiagram
    direction LR
    class StudentOrderController {
        +submit(actor, key, body) OrderView
        +list(actor, page) OrderView[]
        +get(actor, id) OrderView
        +cancel(actor, id, expectedStatus) OrderView
    }
    class MerchantOrderController {
        +list(actor, statuses) MerchantOrderView[]
        +act(actor, id, action, body) MerchantOrderView
    }
    class OrderService {
        +submitOrder(actor, key, request) OrderView
        +applyCommand(actor, orderId, command) ActorOrderView
        +listForStudent(actor, page) OrderView[]
        +getForStudent(actor, id) OrderView
        +listForMerchant(actor, statuses) MerchantOrderView[]
    }
    class OrderStateMachine {
        <<pure>>
        +next(status, expectedStatus, action, role) OptionalOrderStatus
        +releasesStock(from, to) boolean
    }
    class PickupCodeGenerator {
        +generate() string
    }
    class OrderRepository {
        +findByKey(studentId, key) Order
        +lockOwned(tx, id, owner) Order
        +insert(tx, order, items) Order
        +updateStatus(tx, id, change) void
    }
    class MenuForOrders {
        <<interface>>
        +reserveForOrder(tx, request) ReserveResult
        +releaseForOrder(tx, lines) void
    }
    class Db {
        <<interface>>
        +transaction(fn) T
    }
    class Clock {
        <<interface>>
        +now() Date
    }
    class OrderStatus {
        <<enumeration>>
        PENDING_ACCEPTANCE
        PREPARING
        READY_FOR_PICKUP
        COMPLETED
        CANCELLED
        UNCOLLECTED
    }

    StudentOrderController --> OrderService
    MerchantOrderController --> OrderService
    OrderService --> OrderStateMachine
    OrderService --> PickupCodeGenerator
    OrderService --> OrderRepository
    OrderService --> MenuForOrders
    OrderService --> Db
    OrderService --> Clock
    OrderStateMachine ..> OrderStatus
```

```mermaid
---
title: 圖 3.3-B 訂單狀態圖：誰可以把訂單從哪個狀態改到哪個狀態
---
stateDiagram-v2
    state "待商家確認 PENDING_ACCEPTANCE" as PENDING_ACCEPTANCE
    state "製作中 PREPARING" as PREPARING
    state "可取餐 READY_FOR_PICKUP" as READY_FOR_PICKUP
    state "已完成 COMPLETED" as COMPLETED
    state "已取消 CANCELLED" as CANCELLED
    state "未取 UNCOLLECTED" as UNCOLLECTED

    [*] --> PENDING_ACCEPTANCE : 送單成功（扣可用量）
    PENDING_ACCEPTANCE --> PREPARING : accept（商家）
    PENDING_ACCEPTANCE --> CANCELLED : cancel（學生）或 reject（商家），加回可用量
    PREPARING --> READY_FOR_PICKUP : ready（商家）
    PREPARING --> CANCELLED : cancel（商家），不加回
    READY_FOR_PICKUP --> COMPLETED : complete（商家，取餐碼正確）
    READY_FOR_PICKUP --> UNCOLLECTED : uncollected（商家）
    READY_FOR_PICKUP --> CANCELLED : cancel（商家），不加回
    COMPLETED --> [*]
    CANCELLED --> [*]
    UNCOLLECTED --> [*]
```

#### 3.3.2 流程

**送單**（`submitOrder`；FR-010～015）

```mermaid
---
title: 圖 3.3-C 送單循序圖：重送、檢查失敗與同時送出時各回傳什麼
---
sequenceDiagram
    autonumber
    actor S as 學生（瀏覽器）
    participant O as OrderService
    participant M as MenuForOrders
    participant DB as PostgreSQL

    S->>O: POST /orders（Idempotency-Key）
    O->>DB: 依 (student_id, submission_key) 查詢
    alt 已有訂單（重送）
        O-->>S: 200 原訂單
    else 第一次送出
        O->>DB: BEGIN
        O->>M: reserveForOrder(tx, request)
        M->>DB: 鎖住商家 SELECT … FOR SHARE
        M->>DB: 依商品編號排序 SELECT … FOR UPDATE
        alt 全部通過
            M->>DB: 扣減 available
            M-->>O: ok = true 與快照（商家名稱、商品名稱、單價）
            O->>DB: INSERT orders、order_items
        else 不接單、已下架、價格變動或可用量不足
            M-->>O: ok = false 與原因
        end
        alt 寫入成功
            O->>DB: COMMIT
            O-->>S: 201 新訂單
        else 檢查失敗或唯一限制衝突
            O->>DB: ROLLBACK（扣減一起撤銷）
            O->>DB: 用同一個識別再查詢一次
            alt 查到（同一識別同時送出，先到的已成立）
                O-->>S: 200 先成立的訂單
            else 查不到
                O-->>S: 409 原因（可用量不變）
            end
        end
    end
```

1. 檢查格式：`Idempotency-Key`（UUID）必填；明細 1～20 筆，每筆數量 1～20、備註 0～100 字。
2. 以 `(student_id, submission_key)` 查詢訂單。已經存在就直接回傳 200 與該訂單（重送）。
3. 開啟交易，呼叫 `reserveForOrder`；回傳 `ok: false` 時以 `commit: false` 結束交易，跳到第 5 步。
4. 逐筆依原始明細的 `productId` 取快照，保留各筆數量與備註，以快照單價計算小計與合計，產生取餐碼，寫入 `orders`（狀態為待商家確認，含商家名稱快照）與 `order_items`，提交後回傳 201。寫入時違反唯一限制，就回滾並跳到第 5 步。
5. 回滾會一起撤銷可用量的扣減。接著用同一個識別再查詢一次：查到訂單，代表同一個識別同時送出了兩次、先到的已經成立，回傳 200 與該訂單；查不到才回傳 409 與失敗原因。

第 5 步一定要再查一次：同時送出時，後到的請求要等先到的提交後才拿得到商品的鎖，這時可用量可能已經被先到的訂單用完；如果直接回傳「可用量不足」，學生會以為送單失敗。

前端在第一次送出前產生識別，連同送出的內容與保存時間存進 localStorage，以學生帳號編號區分，登出時清除；送出期間按鈕停用，購物車不能修改。逾時、斷線或 5xx 時保留識別，重試沿用同一個識別與內容；重新整理時如果目前帳號有結果未確認的送單，而且保存未滿 10 分鐘，就自動用同一個識別重送一次，取得確定的結果；超過 10 分鐘就不重送，清除識別並提示到「我的訂單」確認。收到 201 或 200 時清除識別並清空購物車；收到 400 或 409 時只清除識別，學生修改購物車或確認新價格後再送，會產生新的識別。同一個識別重送時不比對內容，一律回傳原訂單。失敗的送單不保存，重送時會重新檢查（DD-4）。

**送單日誌**：每次送單結束時寫一行日誌，成功與失敗都記：時間、`student_id`、`merchantId`、`submission_key`、HTTP 狀態碼，以及訂單編號（201、200）或錯誤碼（400、409）。學生反映「按了送出卻沒有訂單」時，依帳號與時間就能查出每次送單的結果。日誌不記取餐碼與電子郵件（NFR-001）。

**狀態操作**（`applyCommand`；FR-016～020）

1. 先檢查格式：`expectedStatus` 必填；`reject` 與商家的 `cancel` 必須填寫原因（1～100 字），否則回傳 400。接著開啟交易，`OrderService` 把 `Actor` 轉成 `owner`（`{ studentId }` 或 `{ merchantId }`），`lockOwned` 用 `SELECT … FROM orders WHERE id = $id FOR UPDATE` 加上對應的 `student_id` 或 `merchant_id` 條件鎖住訂單，查不到就回傳 404。
2. 前端將使用者操作時畫面上的狀態放入 `command.expectedStatus`。鎖列後呼叫 `OrderStateMachine.next(目前狀態, expectedStatus, action, role)`；預期狀態與目前狀態不同，或轉換不合法，均回傳 `null`。此時，回傳 409 `ORDER_STATE_CHANGED` 與目前狀態。
3. `complete` 要比對取餐碼，不符就回傳 422 `PICKUP_CODE_MISMATCH`，狀態不變。
4. `releasesStock(from, to)` 為真時，讀取明細並呼叫 `releaseForOrder`。
5. `OrderService` 組好 `change` 交給 `updateStatus(tx, id, change)`，然後提交。`change` 含新狀態、`Clock.now()`、原因，以及取消者：改成已取消時，學生操作記 `STUDENT`，商家操作記 `MERCHANT`。每個新狀態只對應轉換表「寫入時間」欄的一個時間欄位，`OrderRepository` 依新狀態寫入，不再判斷其他規則。

接單與學生取消同時送出時，後到的請求會在步驟 1 等待，之後讀到新狀態，在步驟 2 被拒（FR-016）。重複送出取消也會在步驟 2 被拒，所以可用量只會加回一次（FR-018）。操作成功但回應遺失時，重送會得到 409 與目前狀態，前端收到 409 就重新載入訂單、顯示實際狀態。

**查詢與自動更新**（FR-021、023）：學生用 `GET /orders` 查詢訂單（由新到舊，每頁 20 筆），用 `GET /orders/:id` 查看單筆訂單（含取餐碼）。商家用 `GET /merchant/orders?status=…` 查詢，預設顯示待商家確認、製作中與可取餐；商家查詢的 SQL 不選取 `pickup_code` 與 `student_id`，回應的 `MerchantOrderView` 不含取餐碼與學生資料。訂單頁每 5 秒重新查詢一次（DD-5），由共用的 `usePolling` 負責：上一個請求還沒回來就跳過這一次，回應不會亂序；切換篩選條件或離開頁面時停止計時，並丟棄舊請求的回應；分頁回到前景或網路恢復時立刻查詢一次。

#### 3.3.3 介面

| 介面 | 呼叫者 | 輸入 | 輸出 | 錯誤 |
| --- | --- | --- | --- | --- |
| `POST /orders` | 學生 | 標頭 `Idempotency-Key`；`{ merchantId, lines: [{ productId, quantity, note, expectedName, expectedUnitPrice }] }` | 201 新訂單；200 重送 | 400；409 `MERCHANT_NOT_ACCEPTING`、`PRODUCT_UNAVAILABLE`、`PRICE_CHANGED`、`INSUFFICIENT_STOCK` |
| `GET /orders`、`GET /orders/:id` | 學生 | `page` | 訂單、明細與取餐碼 | 404 |
| `POST /orders/:id/cancel` | 學生 | `{ expectedStatus }` | 200 `OrderView` | 400、404、409 `ORDER_STATE_CHANGED` |
| `GET /merchant/orders` | 商家 | `status`（可多個） | `MerchantOrderView` 清單 | 400 |
| `POST /merchant/orders/:id/:action` | 商家 | `action` 為 `accept`、`reject`、`cancel`、`ready`、`complete`、`uncollected` 之一；必填 `expectedStatus`，拒單或取消另附 `reason`，交付另附 `pickupCode` | 200 `MerchantOrderView` | 400、404、409 `ORDER_STATE_CHANGED`、422 `PICKUP_CODE_MISMATCH` |

商家查詢及狀態操作一律由 `OrderService` 以同一份白名單組成 `MerchantOrderView`：`id`、`merchantId`、`merchantName`、`status`、`total`、`items`、`cancelReason` 及六個訂單時間欄位（`createdAt`、`acceptedAt`、`readyAt`、`completedAt`、`cancelledAt`、`uncollectedAt`）。`items` 只含商品編號、名稱、單價、數量、小計與備註。學生的 `OrderView` 另含 `pickupCode`。

#### 3.3.4 元件安全設計

- 資料歸屬直接寫在 SQL 條件中；查不到一律回傳 404，不透露訂單是否存在。
- 取餐碼只出現在學生收到的回應中。商家只能輸入取餐碼，不能讀取；日誌也不記錄取餐碼（NFR-001）。
- 商家收到的回應不含 `student_id` 與電子郵件（NFR-007）。
- 金額由伺服器依快照單價計算，不採信前端送來的金額；前端只送 `expected` 名稱與單價供比對。

#### 3.3.5 介面安全設計

| 威脅 | 防護 |
| --- | --- |
| 改訂單編號，查看別人的訂單 | SQL 條件，查不到就回傳 404 |
| 重放送單請求 | 送單識別與唯一限制，最多成立一張訂單 |
| 竄改價格 | 伺服器自行計價，並比對 `expected` 單價 |
| 學生呼叫商家的操作 | `@Roles('MERCHANT')` |
| 猜取餐碼 | 只有所屬商家能呼叫 `complete`；MVP 不鎖定錯誤次數（[R1] §2 延後） |

#### 3.3.6 需求對應

| 需求 | 負責的設計 | 驗證方式 |
| --- | --- | --- |
| FR-010 訂單快照 | `orders.merchant_name` 與 `order_items` 的快照欄位 | 訂單成立後修改商品名稱與單價，訂單內容不變 |
| FR-011 購物車 | 前端購物車（DD-3） | 前端元件測試：加入其他商家的商品前要確認；數量 0 與 21 被拒 |
| FR-012 金額 | 伺服器重算小計與合計 | 合計等於小計總和 |
| FR-014 整單檢查 | `submitOrder` 與 `reserveForOrder` 在同一個交易 | 每種失敗原因各寫一個整合測試，確認可用量不變，日誌有一行對應的錯誤碼 |
| FR-015 不重複送單 | `(student_id, submission_key)` 唯一限制；失敗或衝突後用同一識別再查詢 | 同一個識別同時送出兩次，只有一張訂單、可用量只扣一次，兩個回應都是這張訂單（含只剩最後 1 份的情況）；端對端測試：訂單成立後丟棄回應，重新整理頁面，仍只有一張訂單 |
| FR-016 狀態推進 | `OrderStateMachine`；鎖住訂單列 | 單元測試：轉換表中的每個轉換與不合法的轉換；整合測試：接單與學生取消競爭；兩個商家分頁從製作中分別備妥與取消。每組都只允許一次成功，另一方收到 409 |
| FR-017 取消與拒單 | `applyCommand` 步驟 1、5 | 學生取消製作中的訂單被拒；商家沒填原因被拒；學生取消與商家拒單的 `cancelled_by` 分別為 `STUDENT`、`MERCHANT` |
| FR-018 可用量處理 | `releasesStock` 只在待商家確認改成已取消時為真 | 重複送出取消，可用量只加回一次 |
| FR-019 取餐碼 | `PickupCodeGenerator`；`complete` 比對取餐碼 | 錯誤的取餐碼得到 422；檢查商家清單與每個成功操作的 HTTP 回應，皆無取餐碼及學生識別欄位 |
| FR-020 未取 | `uncollected` 操作 | 只有可取餐的訂單可以標記未取 |
| FR-021 訂單查詢 | 查詢條件中的 `student_id`、`merchant_id` | 跨學生、跨商家查詢得到 404 |
| FR-023 自動更新 | 前端每 5 秒輪詢（`usePolling`） | 從狀態改變提交到另一端畫面更新，量測不超過 10 秒（頁面在前景）；切換篩選條件後，舊請求的回應不覆蓋畫面 |
| NFR-002 一致性 | 交易、列鎖、唯一限制、CHECK | 同 FR-009、FR-015 的並行測試 |
| NFR-007 隱私 | `MerchantOrderView` 不含學生資料 | 檢查商家端回應的欄位 |

## 4 SOUP 識別

版本為規劃的主版本，實作時以 `package.json` 與 `compose.yaml` 鎖定的確切版本為準。

| 名稱 | 用途 | 版本 | 授權 | 對應需求 |
| --- | --- | --- | --- | --- |
| Node.js | 後端執行環境 | 24 LTS | MIT | — |
| TypeScript | 前後端程式語言 | 5 | Apache-2.0 | — |
| NestJS | 後端框架，管理元件與依賴注入 | 11 | MIT | FR-002（Guard） |
| node-postgres（`pg`） | 連線 PostgreSQL、執行參數化 SQL | 8 | MIT | — |
| React | 前端介面 | 19 | MIT | NFR-004、NFR-006 |
| Vite | 前端建置 | 7 | MIT | — |
| Vitest | 單元與整合測試 | 3 | MIT | — |
| PostgreSQL | 資料庫：交易、列鎖、唯一限制、CHECK | 17 | PostgreSQL License | FR-009、FR-015、NFR-002 |
| Caddy | 反向代理，提供 HTTPS | 2 | Apache-2.0 | NFR-001 |
| Mailpit | 模擬交付時接收驗證碼郵件 | 1 | MIT | FR-001 |
| Docker Compose | 單機部署 | 2 | Apache-2.0 | — |

## 5 關鍵需求

| 需求 | 內容 | 負責元件 | 怎麼保證 |
| --- | --- | --- | --- |
| FR-009、NFR-002 | 不超賣 | Menu | 在同一個交易中依序鎖住商品列，檢查後再扣減；CHECK ≥ 0 作為最後防線 |
| FR-015 | 同一次送單只成立一張訂單 | Orders | `(student_id, submission_key)` 唯一限制；失敗或衝突時回滾，再用同一識別查詢，查到就回傳先成立的訂單 |
| FR-016、FR-018 | 狀態不亂跳，可用量只加回一次 | Orders | 鎖住訂單列後由 `OrderStateMachine` 判斷；終止狀態不能再轉換 |
| FR-010 | 訂單快照成立後不變 | Orders | 快照欄位存在 `order_items`，沒有任何修改介面 |
| FR-002 | 角色與資料歸屬 | Identity、全部 | `AuthGuard` 檢查角色；歸屬寫在 SQL 條件中 |

## 附錄 圖目錄

圖都以 Mermaid 程式碼內嵌在本文中，隨本檔 commit 到 Git；轉成 Word 時才產生成圖片。

| 圖 | 小節 |
| --- | --- |
| 圖 2-A 元件與依賴 | 2.1 |
| 圖 3.1-A Identity 類別圖 | 3.1.1 |
| 圖 3.2-A Menu 類別圖 | 3.2.1 |
| 圖 3.3-A Orders 類別圖 | 3.3.1 |
| 圖 3.3-B 訂單狀態圖 | 3.3.1 |
| 圖 3.3-C 送單循序圖 | 3.3.2 |
