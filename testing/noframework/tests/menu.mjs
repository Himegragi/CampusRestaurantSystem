// FR-005 接單開關、FR-007 商品、FR-009 可用量
import { assert, expectError, includesEqual, started } from '../lib/check.mjs'
import { sleep } from '../lib/env.mjs'
import { test } from '../lib/runner.mjs'
import { anon, line, merchant, merchantOrders, mustAct, order, stockOf, student, studentCancel, studentOrder, submit } from '../lib/sys.mjs'

/** 追蹤一個請求是否已經回應 */
function track(p) {
  const s = { done: false, promise: p }
  p.then(
    () => (s.done = true),
    () => (s.done = true),
  )
  return s
}

// ---------------- FR-005 接單開關 ----------------

test('同一商家：新商家送單被拒 → 開啟 → 成立 → 暫停 → 被拒 → 重新開啟 → 成立，每一步核對訂單數與可用量', ['TC-005-01', 'TC-004-01'], async () => {
  const m = await merchant({ accepting: false, products: [{ name: '雞腿飯', unitPrice: 95, available: 10 }] })
  const stu = await student()
  const p = m.p('雞腿飯')
  const check = async (step, orders, stock, accepting) => {
    assert.equal((await merchantOrders(m.api)).length, orders, `${step}：訂單數`)
    assert.equal((await stockOf(m.api))[p.id], stock, `${step}：可用量`)
    assert.equal((await m.api.get('/merchant/me')).body.accepting, accepting, `${step}：GET /merchant/me`)
    assert.equal((await anon().get('/merchants')).body.find((x) => x.id === m.id)?.accepting, accepting, `${step}：GET /merchants`)
  }
  const setAccepting = async (accepting) => {
    const r = await m.api.patch('/merchant/accepting', { accepting })
    assert.equal(r.status, 200, r.text)
    assert.equal(r.body.accepting, accepting)
  }
  const rejected = async (step) => {
    const r = await submit(stu, m.id, [line(p)])
    expectError(r, 409, 'MERCHANT_NOT_ACCEPTING', step)
    assert.equal(r.body.message, '商家目前不接單')
    assert.equal(r.body.details, undefined, `${step}：不附 details`)
  }

  await rejected('新商家')
  await check('1 新商家', 0, 10, false)
  await setAccepting(true)
  assert.equal((await submit(stu, m.id, [line(p)])).status, 201)
  await check('2 開啟後送單', 1, 9, true)
  await setAccepting(false)
  await rejected('暫停後')
  await check('3 暫停後送單', 1, 9, false)
  await setAccepting(true)
  assert.equal((await submit(stu, m.id, [line(p)])).status, 201)
  await check('4 重新開啟後送單', 2, 8, true)
  for (const bad of [{}, { accepting: 'true' }, { accepting: 1 }]) {
    assert.equal((await m.api.patch('/merchant/accepting', bad)).status, 400, JSON.stringify(bad))
  }
})

test('送單先鎖商家：暫停要等送單提交才完成，送單成立，之後的送單被拒', ['TC-005-02'], async (t) => {
  const m = await merchant({ products: [{ name: '排骨飯', unitPrice: 90, available: 10 }] })
  const stu = await student('pauseA')
  const p = m.p('排骨飯')
  // 先鎖住商品：送單交易鎖了商家（FOR SHARE）之後，會停在鎖商品這一步
  const h = await t.db.begin()
  await h.exec('SELECT 1 FROM products WHERE id = $1 FOR UPDATE', [p.id])
  const s = track(started(() => submit(stu, m.id, [line(p)])))
  await t.db.waitBlocked(h.pid, 1)
  const pause = track(started(() => m.api.patch('/merchant/accepting', { accepting: false })))
  // 暫停的 UPDATE 被送單持有的商家鎖擋住（間接被我們擋住）
  await t.db.waitBlocked(h.pid, 2)
  await sleep(300)
  assert.equal(pause.done, false, '送單還沒提交，暫停不應完成')
  await h.commit()
  const [rs, rp] = await Promise.all([s.promise, pause.promise])
  assert.equal(rs.status, 201, `先鎖商家的送單應成立：${rs.text}`)
  assert.equal(rp.status, 200, rp.text)
  expectError(await submit(stu, m.id, [line(p)]), 409, 'MERCHANT_NOT_ACCEPTING', '暫停之後的送單')
  assert.equal((await merchantOrders(m.api)).length, 1)
  assert.equal((await stockOf(m.api))[p.id], 9)
}, { serial: true })

test('暫停先更新且未提交：送單等待，暫停提交後被拒，可用量不變', ['TC-005-02'], async (t) => {
  const m = await merchant({ products: [{ name: '控肉飯', unitPrice: 85, available: 10 }] })
  const stu = await student('pauseB')
  const p = m.p('控肉飯')
  // 與系統暫停接單相同的 UPDATE，先不提交（系統自己的 PATCH 無法從外面停在交易中間）
  const h = await t.db.begin()
  await h.exec('UPDATE merchants SET accepting = false WHERE id = $1', [m.id])
  const s = track(started(() => submit(stu, m.id, [line(p)])))
  await t.db.waitBlocked(h.pid, 1)
  await sleep(300)
  assert.equal(s.done, false, '暫停還沒提交，送單應在等待')
  await h.commit()
  const r = await s.promise
  expectError(r, 409, 'MERCHANT_NOT_ACCEPTING', '暫停提交後')
  assert.equal((await stockOf(m.api))[p.id], 10)
  assert.equal((await merchantOrders(m.api)).length, 0)
  assert.equal((await m.api.get('/merchant/me')).body.accepting, false)
  t.note('TC-005-02', '「暫停先更新」以資料庫通道執行與系統相同的 UPDATE 並暫不提交；「送單先鎖商家」完全由系統自己的兩個請求產生')
}, { serial: true })

// ---------------- FR-007 商品 ----------------

test('商品單價邊界值：1 與 9999 可以，0、-1、10000、1.5、"50" 被拒（新增與修改）', ['TC-007-01'], async () => {
  const m = await merchant({ accepting: false, products: [{ name: '基準商品', unitPrice: 50, available: 1 }] })
  const cases = [
    [0, false],
    [-1, false],
    [1, true],
    [9999, true],
    [10000, false],
    [1.5, false],
    ['50', false],
  ]
  for (const [price, ok] of cases) {
    const r = await m.api.post('/merchant/products', { name: `單價 ${String(price)}`, unitPrice: price, available: 1 })
    assert.equal(r.status, ok ? 201 : 400, `新增單價 ${JSON.stringify(price)}：${r.text}`)
    if (ok) assert.equal(r.body.unitPrice, price)
  }
  const base = m.p('基準商品')
  for (const [price, ok] of cases) {
    const r = await m.api.patch(`/merchant/products/${base.id}`, { unitPrice: price })
    assert.equal(r.status, ok ? 200 : 400, `修改單價 ${JSON.stringify(price)}：${r.text}`)
  }
  const names = (await m.api.get('/merchant/products')).body.map((x) => x.name).sort()
  assert.deepEqual(names, ['單價 1', '單價 9999', '基準商品'].sort())
})

test('商品名稱長度邊界值：空白與 51 字被拒，50 字可以（以字元計）', ['TC-007-02'], async () => {
  const m = await merchant({ accepting: false, products: [{ name: '基準', unitPrice: 50, available: 1 }] })
  const cases = [
    ['空字串', '', false],
    ['只有空白', '   ', false],
    ['50 字', '名'.repeat(50), true],
    ['50 個 emoji', '🍜'.repeat(50), true],
    ['51 字', '名'.repeat(51), false],
    ['不是文字', 123, false],
  ]
  for (const [label, name, ok] of cases) {
    const r = await m.api.post('/merchant/products', { name, unitPrice: 10, available: 1 })
    assert.equal(r.status, ok ? 201 : 400, `新增 ${label}：${r.text}`)
  }
  const base = m.p('基準')
  assert.equal((await m.api.patch(`/merchant/products/${base.id}`, { name: '名'.repeat(51) })).status, 400)
  assert.equal((await m.api.patch(`/merchant/products/${base.id}`, { name: '' })).status, 400)
  assert.equal((await m.api.patch(`/merchant/products/${base.id}`, { name: '改'.repeat(50) })).status, 200)
})

test('下架商品不在學生菜單但在商家列表；listed 預設上架；下架、其他商家、不存在的商品送單回 PRODUCT_UNAVAILABLE', ['TC-007-03', 'TC-014-01'], async () => {
  const m = await merchant({ products: [{ name: '上架品', unitPrice: 40, available: 5 }, { name: '將下架', unitPrice: 45, available: 5 }] })
  const other = await merchant({ products: [{ name: '別家的', unitPrice: 30, available: 5 }] })
  const stu = await student()
  assert.equal(m.p('上架品').listed, true, '新增商品預設上架')
  const down = m.p('將下架')
  assert.deepEqual((await m.api.patch(`/merchant/products/${down.id}`, { listed: false })).body, { ...down, listed: false })
  assert.deepEqual((await anon().get(`/merchants/${m.id}/menu`)).body.products.map((x) => x.id), [m.p('上架品').id])
  assert.deepEqual((await m.api.get('/merchant/products')).body.map((x) => x.id).sort(), [m.p('上架品').id, down.id].sort())

  const stockM = await stockOf(m.api)
  const stockO = await stockOf(other.api)
  const ghost = { id: 999_999_999_999, name: '不存在', unitPrice: 10 }
  for (const [label, l] of [
    ['下架商品', line(down)],
    ['其他商家的商品', line(other.p('別家的'))],
    ['不存在的商品', line(ghost)],
  ]) {
    const res = await submit(stu, m.id, [l])
    expectError(res, 409, 'PRODUCT_UNAVAILABLE', label)
    assert.deepEqual(res.body.details, [{ productId: l.productId }], label)
  }
  assert.deepEqual(await stockOf(m.api), stockM)
  assert.deepEqual(await stockOf(other.api), stockO)
  assert.deepEqual(await merchantOrders(m.api), [])
})

test('訂單成立後下架商品：學生菜單移除、舊購物車送單被拒、已成立訂單不變且可照常接單到完成', ['TC-007-03', 'TC-010-01'], async () => {
  const m = await merchant({ products: [{ name: '限定便當', unitPrice: 85, available: 10 }] })
  const stu = await student()
  const p = m.p('限定便當')
  const o = await order(stu, m.id, [line(p, 2, '飯少')])
  assert.equal((await m.api.patch(`/merchant/products/${p.id}`, { listed: false })).status, 200)
  assert.ok(!(await anon().get(`/merchants/${m.id}/menu`)).body.products.some((x) => x.id === p.id))
  expectError(await submit(stu, m.id, [line(p, 1)]), 409, 'PRODUCT_UNAVAILABLE', '舊購物車')
  assert.equal((await stockOf(m.api))[p.id], 8)
  const now = await studentOrder(stu, o.id)
  assert.deepEqual({ items: now.items, total: now.total, merchantName: now.merchantName }, { items: o.items, total: o.total, merchantName: o.merchantName })
  await mustAct(m.api, o.id, 'accept', 'PENDING_ACCEPTANCE')
  await mustAct(m.api, o.id, 'ready', 'PREPARING')
  const done = await mustAct(m.api, o.id, 'complete', 'READY_FOR_PICKUP', { pickupCode: o.pickupCode })
  assert.equal(done.status, 'COMPLETED')
  assert.deepEqual(done.items, o.items)
})

test('編輯商品：只更新提供的欄位；沒有有效欄位或 listed 不是布林時回 400', ['TC-007-05'], async () => {
  const m = await merchant({ accepting: false, products: [{ name: '原名', unitPrice: 50, available: 5 }] })
  const p = m.p('原名')
  const path = `/merchant/products/${p.id}`
  assert.deepEqual((await m.api.patch(path, { unitPrice: 60 })).body, { ...p, unitPrice: 60 })
  assert.deepEqual((await m.api.patch(path, { name: '新名' })).body, { ...p, unitPrice: 60, name: '新名' })
  assert.deepEqual((await m.api.patch(path, { available: 7, listed: false })).body, { ...p, unitPrice: 60, name: '新名', available: 7, listed: false })
  for (const bad of [{}, { foo: 1 }, { listed: 'false' }, { listed: 1 }, { listed: null }]) {
    const r = await m.api.patch(path, bad)
    assert.equal(r.status, 400, `${JSON.stringify(bad)}：${r.text}`)
  }
  assert.deepEqual((await m.api.get('/merchant/products')).body, [{ ...p, unitPrice: 60, name: '新名', available: 7, listed: false }])
})

// ---------------- FR-009 可用量 ----------------

test('可用量輸入範圍：0 與 9999 可以，-1、10000、1.5、"5" 被拒；資料庫 CHECK 擋負數、允許 10000', ['TC-009-01'], async (t) => {
  const m = await merchant({ accepting: false, products: [{ name: '基準', unitPrice: 50, available: 5 }] })
  const cases = [
    [-1, false],
    [0, true],
    [9999, true],
    [10000, false],
    [1.5, false],
    ['5', false],
  ]
  for (const [available, ok] of cases) {
    const r = await m.api.post('/merchant/products', { name: `可用量 ${String(available)}`, unitPrice: 10, available })
    assert.equal(r.status, ok ? 201 : 400, `新增可用量 ${JSON.stringify(available)}：${r.text}`)
    if (ok) assert.equal(r.body.available, available)
  }
  const base = m.p('基準')
  for (const [available, ok] of cases) {
    const r = await m.api.patch(`/merchant/products/${base.id}`, { available })
    assert.equal(r.status, ok ? 200 : 400, `修改可用量 ${JSON.stringify(available)}：${r.text}`)
  }
  assert.equal((await stockOf(m.api))[base.id], 9999)

  // 直接寫入資料庫
  await assert.rejects(t.db.query('UPDATE products SET available = -1 WHERE id = $1', [base.id]), (e) => {
    assert.equal(e.code, '23514', `應是 CHECK 違規：${e.message}`)
    return true
  })
  assert.equal((await t.db.query('UPDATE products SET available = 10000 WHERE id = $1', [base.id])).rowCount, 1, '資料庫應允許 10000（加回可超過上限）')
  assert.equal((await stockOf(m.api))[base.id], 10000)
})

test('可用量 3、同一商品兩筆各 2 份：整單 INSUFFICIENT_STOCK（available 3）且不變；兩筆 2＋1 成立，只扣該商品', ['TC-009-02'], async () => {
  const m = await merchant({
    products: [
      { name: '炒飯', unitPrice: 70, available: 3 },
      { name: '湯', unitPrice: 20, available: 4 },
    ],
  })
  const other = await merchant({ products: [{ name: '別家', unitPrice: 30, available: 5 }] })
  const stu = await student()
  const p = m.p('炒飯')
  const r = await submit(stu, m.id, [line(p, 2, 'A'), line(p, 2, 'B')])
  expectError(r, 409, 'INSUFFICIENT_STOCK')
  assert.deepEqual(r.body.details, [{ productId: p.id, available: 3 }])
  assert.equal((await stockOf(m.api))[p.id], 3)

  const o = await order(stu, m.id, [line(p, 2, '少辣'), line(p, 1, '加蛋')])
  assert.deepEqual(o.items.map((i) => [i.productId, i.quantity, i.note]), [
    [p.id, 2, '少辣'],
    [p.id, 1, '加蛋'],
  ])
  assert.deepEqual(await stockOf(m.api), { [p.id]: 0, [m.p('湯').id]: 4 })
  assert.equal((await stockOf(other.api))[other.p('別家').id], 5)
})

test('可用量 1、10 位學生同時送單（全部在鎖前排隊後才放行）：恰好 1 筆成立，最後為 0', ['TC-009-03'], async (t) => {
  const m = await merchant({ products: [{ name: '最後一份', unitPrice: 100, available: 1 }] })
  const p = m.p('最後一份')
  const students = await Promise.all(Array.from({ length: 10 }, () => student('race')))
  const h = await t.db.begin()
  await h.exec('SELECT 1 FROM products WHERE id = $1 FOR UPDATE', [p.id])
  const pending = students.map((s) => started(() => submit(s, m.id, [line(p)])))
  await t.db.waitBlocked(h.pid, 10)
  await h.commit()
  const rs = await Promise.all(pending)
  const statuses = rs.map((r) => r.status)
  assert.equal(statuses.filter((s) => s === 201).length, 1, statuses.join(','))
  for (const r of rs.filter((x) => x.status !== 201)) {
    expectError(r, 409, 'INSUFFICIENT_STOCK')
    assert.deepEqual(r.body.details, [{ productId: p.id, available: 0 }])
  }
  assert.equal((await stockOf(m.api))[p.id], 0)
  assert.equal((await merchantOrders(m.api)).length, 1)
}, { serial: true })

// 系統的資料庫連線池最多 10 條（pg 預設），被擋住的請求各占一條，所以每輪只送 8 筆，共 5 輪
test('相反明細順序 (A,B) 與 (B,A) 各 20 筆（每輪 8 筆在鎖前排隊後放行，共 5 輪）不會死結，總量一致', ['TC-009-03'], async (t) => {
  const m = await merchant({
    products: [
      { name: 'A', unitPrice: 10, available: 100 },
      { name: 'B', unitPrice: 20, available: 100 },
    ],
  })
  const [a, b] = [m.p('A'), m.p('B')]
  const students = await Promise.all([0, 1, 2, 3].map(() => student('deadlock')))
  for (let round = 1; round <= 5; round++) {
    const h = await t.db.begin()
    await h.exec('SELECT 1 FROM products WHERE id = ANY($1::bigint[]) FOR UPDATE', [[a.id, b.id]])
    const pending = students.flatMap((s, i) => [0, 1].map((j) => started(() => submit(s, m.id, (i + j) % 2 === 0 ? [line(a), line(b)] : [line(b), line(a)]))))
    await t.db.waitBlocked(h.pid, 8)
    await h.commit()
    const rs = await Promise.all(pending)
    assert.deepEqual(rs.map((r) => r.status), Array(8).fill(201), `第 ${round} 輪：${rs.filter((r) => r.status !== 201).map((r) => r.text).join('\n')}`)
  }
  assert.deepEqual(await stockOf(m.api), { [a.id]: 60, [b.id]: 60 })
}, { serial: true })

test('可用量 0 的商品維持上架；送單扣到 0 之後仍上架且仍在學生菜單', ['TC-009-04'], async () => {
  const m = await merchant({
    products: [
      { name: '已售完', unitPrice: 60, available: 0 },
      { name: '剩一份', unitPrice: 60, available: 1 },
    ],
  })
  const stu = await student()
  assert.equal(m.p('已售完').listed, true)
  assert.equal(m.p('已售完').available, 0)
  await order(stu, m.id, [line(m.p('剩一份'))])
  includesEqual((await m.api.get('/merchant/products')).body, { ...m.p('剩一份'), available: 0, listed: true })
  const menu = (await anon().get(`/merchants/${m.id}/menu`)).body.products
  includesEqual(menu, { id: m.p('剩一份').id, name: '剩一份', unitPrice: 60, available: 0 })
  includesEqual(menu, { id: m.p('已售完').id, name: '已售完', unitPrice: 60, available: 0 })
  expectError(await submit(stu, m.id, [line(m.p('已售完'))]), 409, 'INSUFFICIENT_STOCK')
})

test('加回不受 9,999 上限限制；已下架的商品也加回', ['TC-009-05', 'TC-018-01'], async () => {
  const m = await merchant({
    products: [
      { name: '大量', unitPrice: 10, available: 9999 },
      { name: '將下架', unitPrice: 10, available: 5 },
    ],
  })
  const stu = await student()
  const big = m.p('大量')
  const down = m.p('將下架')
  const o1 = await order(stu, m.id, [line(big, 3)])
  assert.equal((await m.api.patch(`/merchant/products/${big.id}`, { available: 9999 })).status, 200)
  assert.equal((await studentCancel(stu, o1.id, 'PENDING_ACCEPTANCE')).status, 200)
  assert.equal((await stockOf(m.api))[big.id], 10002)

  const o2 = await order(stu, m.id, [line(down, 2)])
  assert.equal((await m.api.patch(`/merchant/products/${down.id}`, { listed: false })).status, 200)
  await mustAct(m.api, o2.id, 'reject', 'PENDING_ACCEPTANCE', { reason: '測試拒單' })
  assert.equal((await stockOf(m.api))[down.id], 5)
  assert.equal((await m.api.patch(`/merchant/products/${big.id}`, { available: 10002 })).status, 400, '商家輸入仍受 9,999 限制')
})
