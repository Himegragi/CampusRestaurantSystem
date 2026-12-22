import { expect, tc, test } from '../../lib/fixtures'
import type { Res } from '../../lib/http'
import { line, merchantOrders, mustAct, order, stockOf, studentCancel, studentOrder, submit } from '../../lib/orders'
import type { Product } from '../../lib/model'

function expectRejected(r: Res, code: string, label = ''): void {
  expect(r.status, `${label} ${r.text}`).toBe(409)
  expect(r.body?.code, label).toBe(code)
}

// ---------------- FR-005 接單開關 ----------------

test('同一商家：新商家送單被拒 → 開啟 → 成立 → 暫停 → 被拒 → 重新開啟 → 成立，每一步核對訂單數與可用量', tc('TC-005-01', 'TC-004-01'), async ({ sys }) => {
  const m = await sys.merchant({ accepting: false, products: [{ name: '雞腿飯', unitPrice: 95, available: 10 }] })
  const stu = await sys.student()
  const anon = await sys.anon()
  const p = m.p('雞腿飯')
  const check = async (step: string, orders: number, stock: number, accepting: boolean) => {
    expect((await merchantOrders(m.api)).length, `${step}：訂單數`).toBe(orders)
    expect((await stockOf(m.api))[p.id], `${step}：可用量`).toBe(stock)
    expect((await m.api.get('/merchant/me')).body.accepting, `${step}：GET /merchant/me`).toBe(accepting)
    const listed = ((await anon.get('/merchants')).body as Array<{ id: number; accepting: boolean }>).find((x) => x.id === m.id)
    expect(listed?.accepting, `${step}：GET /merchants`).toBe(accepting)
  }
  const setAccepting = async (accepting: boolean) => {
    const r = await m.api.patch('/merchant/accepting', { accepting })
    expect(r.status, r.text).toBe(200)
    expect(r.body.accepting).toBe(accepting)
  }

  const r1 = await submit(stu, m.id, [line(p)])
  expectRejected(r1, 'MERCHANT_NOT_ACCEPTING', '新商家')
  expect(r1.body.message).toBe('商家目前不接單')
  await check('1 新商家', 0, 10, false)

  await setAccepting(true)
  expect((await submit(stu, m.id, [line(p)])).status).toBe(201)
  await check('2 開啟後送單', 1, 9, true)

  await setAccepting(false)
  const r3 = await submit(stu, m.id, [line(p)])
  expectRejected(r3, 'MERCHANT_NOT_ACCEPTING', '暫停後')
  expect(r3.body.message).toBe('商家目前不接單')
  await check('3 暫停後送單', 1, 9, false)

  await setAccepting(true)
  expect((await submit(stu, m.id, [line(p)])).status).toBe(201)
  await check('4 重新開啟後送單', 2, 8, true)

  for (const bad of [{}, { accepting: 'true' }, { accepting: 1 }]) {
    expect((await m.api.patch('/merchant/accepting', bad)).status, JSON.stringify(bad)).toBe(400)
  }
})

test('送單與暫停同時送出：暫停回應之後的送單全部被拒，成立的訂單數等於 201 數與扣減量', tc('TC-005-02'), async ({ sys }) => {
  const m = await sys.merchant({ products: [{ name: '排骨飯', unitPrice: 90, available: 100 }] })
  const p = m.p('排骨飯')
  const students = await Promise.all([0, 1, 2, 3].map(() => sys.student('pause')))
  const submits = students.flatMap((s) => [0, 1, 2].map(() => submit(s, m.id, [line(p)])))
  const [pause, ...results] = await Promise.all([m.api.patch('/merchant/accepting', { accepting: false }), ...submits])
  expect(pause.status).toBe(200)
  for (const r of results) {
    expect([201, 409], r.text).toContain(r.status)
    if (r.status === 409) expect(r.body.code).toBe('MERCHANT_NOT_ACCEPTING')
  }
  const created = results.filter((r) => r.status === 201).length
  sys.note('TC-005-02', `同時送出的 12 筆中成立 ${created} 筆`)
  // 暫停已經回應：之後的送單一律被拒
  const after = await Promise.all(students.map((s) => submit(s, m.id, [line(p)])))
  for (const r of after) expectRejected(r, 'MERCHANT_NOT_ACCEPTING', '暫停之後')
  expect((await merchantOrders(m.api)).length).toBe(created)
  expect((await stockOf(m.api))[p.id]).toBe(100 - created)
})

// ---------------- FR-007 商品 ----------------

test('商品單價邊界值：1 與 9999 可以，0、-1、10000、1.5、"50" 被拒（新增與修改）', tc('TC-007-01'), async ({ sys }) => {
  const m = await sys.merchant({ accepting: false, products: [{ name: '基準商品', unitPrice: 50, available: 1 }] })
  const cases: Array<[unknown, boolean]> = [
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
    expect(r.status, `新增單價 ${JSON.stringify(price)}：${r.text}`).toBe(ok ? 201 : 400)
    if (ok) expect(r.body.unitPrice).toBe(price)
  }
  const base = m.p('基準商品')
  for (const [price, ok] of cases) {
    const r = await m.api.patch(`/merchant/products/${base.id}`, { unitPrice: price })
    expect(r.status, `修改單價 ${JSON.stringify(price)}：${r.text}`).toBe(ok ? 200 : 400)
  }
  const names = ((await m.api.get('/merchant/products')).body as Product[]).map((x) => x.name).sort()
  expect(names).toEqual(['單價 1', '單價 9999', '基準商品'].sort())
})

test('商品名稱長度邊界值：空白與 51 字被拒，50 字可以（以字元計）', tc('TC-007-02'), async ({ sys }) => {
  const m = await sys.merchant({ accepting: false, products: [{ name: '基準', unitPrice: 50, available: 1 }] })
  const cases: Array<[string, unknown, boolean]> = [
    ['空字串', '', false],
    ['只有空白', '   ', false],
    ['50 字', '名'.repeat(50), true],
    ['50 個 emoji', '🍜'.repeat(50), true],
    ['51 字', '名'.repeat(51), false],
    ['不是文字', 123, false],
  ]
  for (const [label, name, ok] of cases) {
    const r = await m.api.post('/merchant/products', { name, unitPrice: 10, available: 1 })
    expect(r.status, `新增 ${label}：${r.text}`).toBe(ok ? 201 : 400)
  }
  const base = m.p('基準')
  expect((await m.api.patch(`/merchant/products/${base.id}`, { name: '名'.repeat(51) })).status).toBe(400)
  expect((await m.api.patch(`/merchant/products/${base.id}`, { name: '' })).status).toBe(400)
  expect((await m.api.patch(`/merchant/products/${base.id}`, { name: '改'.repeat(50) })).status).toBe(200)
})

test('下架商品不在學生菜單但在商家列表；listed 預設為上架；下架、其他商家、不存在的商品送單回 PRODUCT_UNAVAILABLE', tc('TC-007-03', 'TC-014-01'), async ({ sys }) => {
  const m = await sys.merchant({ products: [{ name: '上架品', unitPrice: 40, available: 5 }, { name: '將下架', unitPrice: 45, available: 5 }] })
  const other = await sys.merchant({ products: [{ name: '別家的', unitPrice: 30, available: 5 }] })
  const anon = await sys.anon()
  const stu = await sys.student()
  expect(m.p('上架品').listed, '新增商品預設上架').toBe(true)
  const down = m.p('將下架')
  const r = await m.api.patch(`/merchant/products/${down.id}`, { listed: false })
  expect(r.body).toEqual({ ...down, listed: false })
  const menuIds = ((await anon.get(`/merchants/${m.id}/menu`)).body.products as Product[]).map((x) => x.id)
  expect(menuIds).toEqual([m.p('上架品').id])
  expect(((await m.api.get('/merchant/products')).body as Product[]).map((x) => x.id).sort()).toEqual([m.p('上架品').id, down.id].sort())

  const stockM = await stockOf(m.api)
  const stockO = await stockOf(other.api)
  const ghost = { id: 999_999_999_999, name: '不存在', unitPrice: 10 }
  for (const [label, l] of [
    ['下架商品', line(down)],
    ['其他商家的商品', line(other.p('別家的'))],
    ['不存在的商品', line(ghost)],
  ] as const) {
    const res = await submit(stu, m.id, [l])
    expectRejected(res, 'PRODUCT_UNAVAILABLE', label)
    expect(res.body.details, label).toEqual([{ productId: l.productId }])
  }
  expect(await stockOf(m.api)).toEqual(stockM)
  expect(await stockOf(other.api)).toEqual(stockO)
  expect(await merchantOrders(m.api)).toEqual([])
})

test('訂單成立後下架商品：學生菜單移除、舊購物車送單被拒、已成立訂單不變，且可照常接單到完成', tc('TC-007-03', 'TC-010-01'), async ({ sys }) => {
  const m = await sys.merchant({ products: [{ name: '限定便當', unitPrice: 85, available: 10 }] })
  const stu = await sys.student()
  const anon = await sys.anon()
  const p = m.p('限定便當')
  const o = await order(stu, m.id, [line(p, 2, '飯少')])
  expect((await m.api.patch(`/merchant/products/${p.id}`, { listed: false })).status).toBe(200)
  expect(((await anon.get(`/merchants/${m.id}/menu`)).body.products as Product[]).map((x) => x.id)).not.toContain(p.id)
  expectRejected(await submit(stu, m.id, [line(p, 1)]), 'PRODUCT_UNAVAILABLE', '舊購物車')
  expect((await stockOf(m.api))[p.id]).toBe(8)
  const now = await studentOrder(stu, o.id)
  expect({ items: now.items, total: now.total, merchantName: now.merchantName }).toEqual({ items: o.items, total: o.total, merchantName: o.merchantName })
  await mustAct(m.api, o.id, 'accept', 'PENDING_ACCEPTANCE')
  await mustAct(m.api, o.id, 'ready', 'PREPARING')
  const done = await mustAct(m.api, o.id, 'complete', 'READY_FOR_PICKUP', { pickupCode: o.pickupCode })
  expect(done.status).toBe('COMPLETED')
  expect(done.items).toEqual(o.items)
})

test('編輯商品：只更新提供的欄位；沒有有效欄位或 listed 不是布林時回 400', tc('TC-007-05'), async ({ sys }) => {
  const m = await sys.merchant({ accepting: false, products: [{ name: '原名', unitPrice: 50, available: 5 }] })
  const p = m.p('原名')
  const path = `/merchant/products/${p.id}`
  expect((await m.api.patch(path, { unitPrice: 60 })).body).toEqual({ ...p, unitPrice: 60 })
  expect((await m.api.patch(path, { name: '新名' })).body).toEqual({ ...p, unitPrice: 60, name: '新名' })
  expect((await m.api.patch(path, { available: 7, listed: false })).body).toEqual({ ...p, unitPrice: 60, name: '新名', available: 7, listed: false })
  for (const bad of [{}, { foo: 1 }, { listed: 'false' }, { listed: 1 }, { listed: null }]) {
    const r = await m.api.patch(path, bad)
    expect(r.status, `${JSON.stringify(bad)}：${r.text}`).toBe(400)
  }
  expect((await m.api.get('/merchant/products')).body).toEqual([{ ...p, unitPrice: 60, name: '新名', available: 7, listed: false }])
})

// ---------------- FR-009 可用量 ----------------

test('可用量輸入範圍：0 與 9999 可以，-1、10000、1.5、"5" 被拒（新增與修改）', tc('TC-009-01'), async ({ sys }) => {
  const m = await sys.merchant({ accepting: false, products: [{ name: '基準', unitPrice: 50, available: 5 }] })
  const cases: Array<[unknown, boolean]> = [
    [-1, false],
    [0, true],
    [9999, true],
    [10000, false],
    [1.5, false],
    ['5', false],
  ]
  for (const [available, ok] of cases) {
    const r = await m.api.post('/merchant/products', { name: `可用量 ${String(available)}`, unitPrice: 10, available })
    expect(r.status, `新增可用量 ${JSON.stringify(available)}：${r.text}`).toBe(ok ? 201 : 400)
    if (ok) expect(r.body.available).toBe(available)
  }
  const base = m.p('基準')
  for (const [available, ok] of cases) {
    const r = await m.api.patch(`/merchant/products/${base.id}`, { available })
    expect(r.status, `修改可用量 ${JSON.stringify(available)}：${r.text}`).toBe(ok ? 200 : 400)
  }
  expect((await stockOf(m.api))[base.id]).toBe(9999)
})

test('可用量 3、同一商品兩筆各 2 份：整單 INSUFFICIENT_STOCK（available 3）且不變；兩筆 2＋1 成立，只扣該商品', tc('TC-009-02'), async ({ sys }) => {
  const m = await sys.merchant({
    products: [
      { name: '炒飯', unitPrice: 70, available: 3 },
      { name: '湯', unitPrice: 20, available: 4 },
    ],
  })
  const other = await sys.merchant({ products: [{ name: '別家', unitPrice: 30, available: 5 }] })
  const stu = await sys.student()
  const p = m.p('炒飯')
  const r = await submit(stu, m.id, [line(p, 2, 'A'), line(p, 2, 'B')])
  expectRejected(r, 'INSUFFICIENT_STOCK')
  expect(r.body.details).toEqual([{ productId: p.id, available: 3 }])
  expect((await stockOf(m.api))[p.id]).toBe(3)

  const o = await order(stu, m.id, [line(p, 2, '少辣'), line(p, 1, '加蛋')])
  expect(o.items.map((i) => [i.productId, i.quantity, i.note])).toEqual([
    [p.id, 2, '少辣'],
    [p.id, 1, '加蛋'],
  ])
  expect(await stockOf(m.api)).toEqual({ [p.id]: 0, [m.p('湯').id]: 4 })
  expect((await stockOf(other.api))[other.p('別家').id]).toBe(5)
})

test('可用量 1、10 位學生同時送單：恰好 1 筆成立，最後為 0', tc('TC-009-03'), async ({ sys }) => {
  const m = await sys.merchant({ products: [{ name: '最後一份', unitPrice: 100, available: 1 }] })
  const p = m.p('最後一份')
  const students = await Promise.all(Array.from({ length: 10 }, () => sys.student('race')))
  const rs = await Promise.all(students.map((s) => submit(s, m.id, [line(p)])))
  const statuses = rs.map((r) => r.status)
  expect(statuses.filter((s) => s === 201), statuses.join(',')).toHaveLength(1)
  for (const r of rs.filter((x) => x.status !== 201)) {
    expectRejected(r, 'INSUFFICIENT_STOCK')
    expect(r.body.details).toEqual([{ productId: p.id, available: 0 }])
  }
  expect((await stockOf(m.api))[p.id]).toBe(0)
  expect(await merchantOrders(m.api)).toHaveLength(1)
})

test('相反明細順序 (A,B) 與 (B,A) 同時送單不會死結，總量一致', tc('TC-009-03'), async ({ sys }) => {
  const m = await sys.merchant({
    products: [
      { name: 'A', unitPrice: 10, available: 100 },
      { name: 'B', unitPrice: 20, available: 100 },
    ],
  })
  const [a, b] = [m.p('A'), m.p('B')]
  const students = await Promise.all([0, 1, 2, 3].map(() => sys.student('deadlock')))
  const rs = await Promise.all(
    students.flatMap((s, i) => Array.from({ length: 10 }, (_, j) => submit(s, m.id, (i + j) % 2 === 0 ? [line(a), line(b)] : [line(b), line(a)]))),
  )
  // (A,B) 與 (B,A) 各 20 筆，全部成立
  expect(rs.map((r) => r.status)).toEqual(Array(40).fill(201))
  expect(await stockOf(m.api)).toEqual({ [a.id]: 60, [b.id]: 60 })
})

test('可用量 0 的商品維持上架；送單扣到 0 之後仍上架且仍在學生菜單', tc('TC-009-04'), async ({ sys }) => {
  const m = await sys.merchant({
    products: [
      { name: '已售完', unitPrice: 60, available: 0 },
      { name: '剩一份', unitPrice: 60, available: 1 },
    ],
  })
  const stu = await sys.student()
  const anon = await sys.anon()
  expect(m.p('已售完')).toMatchObject({ listed: true, available: 0 })
  await order(stu, m.id, [line(m.p('剩一份'))])
  const products = (await m.api.get('/merchant/products')).body as Product[]
  expect(products).toContainEqual({ ...m.p('剩一份'), available: 0, listed: true })
  const menu = (await anon.get(`/merchants/${m.id}/menu`)).body.products as Array<{ id: number; available: number }>
  expect(menu).toContainEqual({ id: m.p('剩一份').id, name: '剩一份', unitPrice: 60, available: 0 })
  expect(menu).toContainEqual({ id: m.p('已售完').id, name: '已售完', unitPrice: 60, available: 0 })
  const r = await submit(stu, m.id, [line(m.p('已售完'))])
  expectRejected(r, 'INSUFFICIENT_STOCK')
})

test('加回不受 9,999 上限限制；已下架的商品也加回', tc('TC-009-05', 'TC-018-01'), async ({ sys }) => {
  const m = await sys.merchant({
    products: [
      { name: '大量', unitPrice: 10, available: 9999 },
      { name: '將下架', unitPrice: 10, available: 5 },
    ],
  })
  const stu = await sys.student()
  const big = m.p('大量')
  const down = m.p('將下架')
  const o1 = await order(stu, m.id, [line(big, 3)])
  expect((await m.api.patch(`/merchant/products/${big.id}`, { available: 9999 })).status).toBe(200)
  expect((await studentCancel(stu, o1.id, 'PENDING_ACCEPTANCE')).status).toBe(200)
  expect((await stockOf(m.api))[big.id]).toBe(10002)

  const o2 = await order(stu, m.id, [line(down, 2)])
  expect((await m.api.patch(`/merchant/products/${down.id}`, { listed: false })).status).toBe(200)
  await mustAct(m.api, o2.id, 'reject', 'PENDING_ACCEPTANCE', { reason: '測試拒單' })
  expect((await stockOf(m.api))[down.id]).toBe(5)
  // 商家輸入仍受 9,999 限制
  expect((await m.api.patch(`/merchant/products/${big.id}`, { available: 10002 })).status).toBe(400)
})
