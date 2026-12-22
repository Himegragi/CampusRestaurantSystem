// 單元層級：直接匯入 server/src 的純函式（Node 會去掉 TypeScript 型別後執行），不需要系統在執行。
import { createHash } from 'node:crypto'
import { clearedSessionCookie, readCookie, sessionCookie } from '../../../server/src/identity/cookies.ts'
import { isValidEmail, normalizeEmail } from '../../../server/src/identity/email.ts'
import { checkCode, retryAfterSeconds } from '../../../server/src/identity/login-code-check.ts'
import { ORDER_ACTIONS, next, releasesStock } from '../../../server/src/orders/order-state-machine.ts'
import { assert } from '../lib/check.mjs'
import { MERCHANT_ACTIONS, ROLES, STATUSES, TERMINAL, TRANSITIONS } from '../lib/model.mjs'
import { test } from '../lib/runner.mjs'

// ---------------- 狀態機 ----------------

test('單元：狀態機依狀態表轉換，表以外的「狀態 × 動作 × 角色」全部拒絕', ['TC-016-01', 'TC-016-02', 'TC-017-01', 'TC-020-01'], async () => {
  assert.deepEqual([...ORDER_ACTIONS].sort(), [...MERCHANT_ACTIONS].sort())
  const wrong = []
  let allowed = 0
  for (const status of STATUSES) {
    for (const action of ORDER_ACTIONS) {
      for (const role of ROLES) {
        const expected = TRANSITIONS.find((x) => x.role === role && x.action === action && x.from === status)?.to ?? null
        const got = next(status, status, action, role)
        if (got !== expected) wrong.push(`${role} 在 ${status} 做 ${action}：預期 ${expected}，得到 ${got}`)
        if (got !== null) allowed++
      }
    }
  }
  assert.deepEqual(wrong, [])
  assert.equal(allowed, TRANSITIONS.length, '允許的組合數應等於狀態表的列數')
})

test('單元：管理員什麼都不能做；終止狀態不再改變；預期狀態與目前不同一律拒絕（即使轉換本身合法）', ['TC-016-02', 'TC-016-03', 'TC-020-01'], async () => {
  for (const status of STATUSES) for (const action of ORDER_ACTIONS) assert.equal(next(status, status, action, 'ADMIN'), null, `ADMIN ${status} ${action}`)
  for (const status of TERMINAL) for (const action of ORDER_ACTIONS) for (const role of ROLES) assert.equal(next(status, status, action, role), null, `${role} ${status} ${action}`)
  for (const x of TRANSITIONS) {
    for (const expected of STATUSES.filter((s) => s !== x.from)) {
      assert.equal(next(x.from, expected, x.action, x.role), null, `${x.role} ${x.action}：目前 ${x.from}、預期 ${expected}`)
    }
  }
})

test('單元：只有待商家確認 → 已取消才加回可用量', ['TC-018-03', 'TC-018-01'], async () => {
  for (const from of STATUSES) {
    for (const to of STATUSES) {
      assert.equal(releasesStock(from, to), from === 'PENDING_ACCEPTANCE' && to === 'CANCELLED', `${from} → ${to}`)
    }
  }
})

// ---------------- 驗證碼 ----------------

const hash = (s) => new Uint8Array(createHash('sha256').update(s).digest())
const NOW = new Date('2026-12-20T10:00:00+08:00')
const row = (over = {}) => ({ codeHash: hash('123456'), expiresAt: new Date(NOW.getTime() + 60_000), failedAttempts: 0, usedAt: null, ...over })

test('單元：缺列、已使用、恰好到期或已錯 5 次一律 INVALID；錯 4 次仍區分相符與不符', ['TC-001-02', 'TC-001-04'], async () => {
  assert.equal(checkCode(null, hash('123456'), NOW), 'INVALID', '缺列')
  assert.equal(checkCode(row({ usedAt: NOW }), hash('123456'), NOW), 'INVALID', '已使用')
  assert.equal(checkCode(row({ expiresAt: NOW }), hash('123456'), NOW), 'INVALID', '恰好到期')
  assert.equal(checkCode(row({ expiresAt: new Date(NOW.getTime() + 1) }), hash('123456'), NOW), 'MATCH', '到期前 1 ms')
  assert.equal(checkCode(row({ failedAttempts: 5 }), hash('123456'), NOW), 'INVALID', '已錯 5 次，正確碼也無效')
  assert.equal(checkCode(row({ failedAttempts: 4 }), hash('123456'), NOW), 'MATCH', '已錯 4 次，正確碼')
  assert.equal(checkCode(row({ failedAttempts: 4 }), hash('654321'), NOW), 'MISMATCH', '已錯 4 次，錯誤碼')
  assert.equal(checkCode(row(), new Uint8Array(16), NOW), 'MISMATCH', '長度不同的雜湊')
})

test('單元：Retry-After 以剩餘時間無條件進位，59.5 秒為 1、恰滿 60 秒為 0', ['TC-001-03'], async () => {
  const sent = new Date('2026-12-20T10:00:00Z')
  const at = (ms) => new Date(sent.getTime() + ms)
  assert.equal(retryAfterSeconds(sent, at(0)), 60)
  assert.equal(retryAfterSeconds(sent, at(1)), 60)
  assert.equal(retryAfterSeconds(sent, at(59_500)), 1)
  assert.equal(retryAfterSeconds(sent, at(59_999)), 1)
  assert.equal(retryAfterSeconds(sent, at(60_000)), 0)
  assert.equal(retryAfterSeconds(sent, at(90_000)), 0)
})

test('單元：信箱去除前後空白並轉小寫後檢查格式', ['TC-002-05', 'TC-001-01'], async () => {
  assert.equal(normalizeEmail('  Shop.Owner@Campus.LOCAL \t'), 'shop.owner@campus.local')
  for (const ok of ['a@b.co', 'shop.owner@campus.local']) assert.equal(isValidEmail(ok), true, ok)
  for (const bad of ['', 'a', 'a@b', '@b.co', 'a b@c.co', 'a@b..co', `${'a'.repeat(250)}@b.co`]) assert.equal(isValidEmail(bad), false, bad)
})

// ---------------- Cookie ----------------

test('單元：Session cookie 與清除 cookie 的字串；讀 cookie 標頭', ['TC-N01-03', 'TC-002-01'], async () => {
  const sid = 'a'.repeat(64)
  assert.equal(sessionCookie(sid), `sid=${sid}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=86400`)
  assert.equal(clearedSessionCookie(), 'sid=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0')
  assert.equal(readCookie({ headers: { cookie: `theme=dark; sid=${sid}; x=1` } }, 'sid'), sid)
  assert.equal(readCookie({ headers: { cookie: 'xsid=1; sidx=2' } }, 'sid'), undefined)
  assert.equal(readCookie({ headers: {} }, 'sid'), undefined)
})
