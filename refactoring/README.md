# 重構（Refactoring）

期末要求 2-3：命名至少三個 code smell，一個人工重構、一個由 agent 重構，重構前後測試都要通過。code smell 與重構的名稱依課程講義 Ch.9（7_Refactoring）。

| # | Code smell | 位置 | 重構 | 誰做 | PR |
| --- | --- | --- | --- | --- | --- |
| 1 | Complex Conditionals（巢狀三元運算子） | `OrderService.applyCommand` 決定 `cancelledBy` | Extract Method：`resolveCancelledBy()` | Agent：Claude Code（`claude-opus-5-5`） | [#27](https://github.com/Himegragi/CampusRestaurantSystem/pull/27) |
| 2 | Long Method | `OrderService.submitOrder` 組出訂單明細 | Extract Method：`buildOrderItems()` | 人工（gavin101213）；AI 審查後把 `ReserveOk` 改為 `type` 匯入，並開 PR | [#28](https://github.com/Himegragi/CampusRestaurantSystem/pull/28) |
| 3 | Primitive Obsession | Identity 模組的信箱 | 建議 Replace Primitive with Object，本次不做 | — | — |

Long Method、Primitive Obsession 出自講義 p.62 的目錄；目錄中沒有條件式的項目，Complex Conditionals 取自 p.65 的排名表。Extract Method 見 p.5～11。

## 1 Complex Conditionals：`cancelledBy` 的巢狀三元運算子

Before（[order.service.ts](../server/src/orders/order.service.ts) 的 `applyCommand`）：

```ts
cancelledBy: to === 'CANCELLED' ? (role === 'STUDENT' ? 'STUDENT' : 'MERCHANT') : undefined,
```

After：

```ts
function resolveCancelledBy(
  to: OrderStatus,
  role: (StudentActor | MerchantActor)['role'],
): StatusChange['cancelledBy'] {
  if (to !== 'CANCELLED') return undefined
  return role === 'STUDENT' ? 'STUDENT' : 'MERCHANT'
}

// applyCommand 內
cancelledBy: resolveCancelledBy(to, role),
```

外層條件改成提早返回，參數物件的每個欄位回到單純取值。參數型別排除 ADMIN，回傳型別取自 `StatusChange`。

## 2 Long Method：`submitOrder` 的訂單明細

`submitOrder` 在交易回呼裡依序保留可用量、組出訂單明細、計算合計、寫入訂單。組明細的 `map` 原樣搬到私有方法：

```diff
 submitOrder
   db.transaction
     menu.reserveForOrder
-    items = request.lines.map(l => { 取快照；回傳名稱、單價、數量、小計、備註 })
+    items = this.buildOrderItems(request, reserved)
     orders.insert(..., total: items.reduce(...), items)
```

## 1、2 的測試

| | `npm run typecheck` | `npm test`（`server/`） |
| --- | --- | --- |
| 重構前（`main` `5ac594d`） | 無錯誤 | 17 個測試檔、197 項通過 |
| #27 重構後 | 無錯誤 | 17 個測試檔、197 項通過 |
| #28 重構後 | 無錯誤 | 17 個測試檔、197 項通過 |

每次都在乾淨的 worktree 執行，兩支 PR 都沒有修改測試。涵蓋這兩段的既有測試：

- #27：`server/test/order-commands.http.test.ts`「cancelled_by 與 cancel_reason」：學生取消記為 STUDENT，拒單與商家取消記為 MERCHANT。
- #28：`server/test/orders.http.test.ts`「FR-010 快照」「FR-012 金額」：改商品名稱與單價後訂單不變；前端夾帶的小計與合計無效，伺服器算出小計 160、75，合計 235。

## 3 Primitive Obsession：信箱用 `string` 表示

講義 p.82 的例子正是「用 String 表示電子郵件地址，而不建立 Email 類別」。本專案的信箱在 Identity 模組從頭到尾都是 `string`：

- 「正規化後檢查格式」這兩行，在四個入口各寫一次：[account.service.ts:47-48](../server/src/identity/account.service.ts#L47-L48)（建立帳號）、[login.service.ts:42-43](../server/src/identity/login.service.ts#L42-L43)（寄驗證碼）、[login.service.ts:94-95](../server/src/identity/login.service.ts#L94-L95)（登入）、[seed-admin.ts:8-9](../server/src/identity/seed-admin.ts#L8-L9)（建立首位管理員）。
- 入口之後的 8 個方法（`LoginCodeRepository` 的 6 個、`AccountService.findOrCreateStudent`、`LoginService.remaining`）都收 `email: string`，型別看不出信箱是否已正規化。`isValidEmail` 的前提「輸入須已正規化」只寫在註解裡（[email.ts:8](../server/src/identity/email.ts#L8)）。

**為什麼是問題**（講義 p.83）：

- 重複邏輯：信箱規則一改，四個入口都要改。
- 容易出錯：新增入口時忘了正規化，型別檢查不會發現。這種錯誤發生過：設計審查 P6 發現只有寄碼時正規化信箱，以含大寫的信箱建立的商家帳號，登入時查不到，會被建成學生帳號（[審查紀錄](../mvp/審查紀錄.md) P6）。當時改成所有入口共用同一個正規化函式，但「每個入口都要記得呼叫」的問題還在。

**建議的重構：Replace Primitive with Object。** 講義 p.84 建議信箱這類值要有自己的型別與驗證方法，和 p.29 Extract Class 把 `areaCode`、`phone` 收成 `Phone` 是同一類作法。TypeScript 可以用品牌型別（branded type），存進資料庫或轉成 JSON 時仍是一般字串：

```ts
export type Email = string & { readonly __brand: 'Email' }

// 唯一能產生 Email 的地方：正規化後檢查格式，不合格回傳 null
export function parseEmail(raw: string): Email | null {
  const email = raw.trim().toLowerCase()
  return email.length <= 254 && EMAIL_PATTERN.test(email) ? (email as Email) : null
}
```

四個入口改成各呼叫一次 `parseEmail()`；上述 8 個方法的參數改成 `Email`，沒經過 `parseEmail()` 的字串在型別檢查時就傳不進去。

**這次不做的理由**：要改 4 個入口、8 個方法的簽章與對應的測試，範圍比前兩項大；期末只要求命名三個、重構兩個。列為技術債（講義 p.104～105），之後修改 Identity 時一起處理。屆時的安全網是 `server/src/identity/email.test.ts`（正規化與格式），以及 `server/test/identity.session-account.test.ts` 中以 `Shop@Example.com` 建立的商家帳號存成小寫的測試。
