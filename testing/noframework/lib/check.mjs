// 判定用的小工具。assert 是 Node 標準函式庫的 node:assert/strict（只是比對函式，不是測試框架）；
// 註冊、執行、計時、統計都由 runner.mjs 自己做。
import assert from 'node:assert/strict'
import { inspect, isDeepStrictEqual } from 'node:util'

export { assert }

const show = (v) => inspect(v, { depth: 6, breakLength: 120 })

/** list 中有一個元素與 item 完全相同 */
export function includesEqual(list, item, label = '') {
  if (!list.some((x) => isDeepStrictEqual(x, item))) {
    assert.fail(`${label ? `${label}：` : ''}找不到 ${show(item)}\n實際內容：${show(list)}`)
  }
}

/** actual 的每個 subset 鍵都與 subset 相同（其他鍵不管） */
export function matchesObject(actual, subset, label = '') {
  const picked = {}
  for (const k of Object.keys(subset)) picked[k] = actual?.[k]
  assert.deepEqual(picked, subset, label || undefined)
}

/** 錯誤回應：狀態碼與錯誤碼（SDS 2.2 的 { code, message, details? }） */
export function expectError(r, status, code, label = '') {
  const where = label ? `${label}：` : ''
  assert.equal(r.status, status, `${where}應回 ${status}，得到 ${r.status} ${r.text}`)
  if (code !== undefined) assert.equal(r.body?.code, code, `${where}錯誤碼：${r.text}`)
}

/** 409 ORDER_STATE_CHANGED，並附目前狀態 */
export function expectStateChanged(r, current, label = '') {
  expectError(r, 409, 'ORDER_STATE_CHANGED', label)
  assert.equal(r.body.message, '訂單狀態已改變', label)
  assert.deepEqual(r.body.details, { status: current }, label)
}

/** 立刻開始一個非同步動作，並先掛上空的 catch，避免還沒 await 就失敗時被當成未處理的錯誤 */
export function started(fn) {
  const p = Promise.resolve().then(fn)
  p.catch(() => {})
  return p
}
