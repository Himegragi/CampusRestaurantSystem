// FR-010 訂單快照、FR-011 數量與備註、FR-012 金額、FR-013 價格變動、FR-014 整單檢查、FR-015 送單識別
import { randomUUID } from 'node:crypto'
import { assert, expectError, started } from '../lib/check.mjs'
import { uniq } from '../lib/env.mjs'
import { test } from '../lib/runner.mjs'
import { admin, anon, line, merchant, merchantOrders, order, stockOf, student, studentOrder, submit } from '../lib/sys.mjs'

test('訂單成立後修改商品名稱、單價與商家名稱，學生、商家與資料庫中的訂單都不變', ['TC-010-01'], async (t) => {
  const m = await merchant({ products: [{ name: '原名便當', unitPrice: 80, available: 10 }] })
  const stu = await student()
  const adm = await admin()
  const p = m.p('原名便當')
  const o = await order(stu, m.id, [line(p, 2, '不要香菜')])
  assert.deepEqual(o.items, [{ productId: p.id, name: '原名便當', unitPrice: 80, quantity: 2, subtotal: 160, note: '不要香菜' }])
  assert.equal(o.total, 160)
  assert.equal(o.merchantName, m.name)

  assert.equal((await m.api.patch(`/merchant/products/${p.id}`, { name: '改名便當', unitPrice: 120 })).status, 200)
  assert.equal((await adm.patch(`/admin/merchants/${m.id}`, { name: `改名商家${uniq()}` })).status, 200)

  const snap = (x) => ({ items: x.items, total: x.total, merchantName: x.merchantName })
  assert.deepEqual(snap(await studentOrder(stu, o.id)), snap(o))
  assert.deepEqual(snap((await merchantOrders(m.api)).find((x) => x.id === o.id)), snap(o))
  assert.deepEqual(await t.db.one('SELECT o.merchant_name, i.product_name, i.unit_price FROM orders o JOIN order_items i ON i.order_id = o.id WHERE o.id = $1', [o.id]), {
    merchant_name: m.name,
    product_name: '原名便當',
    unit_price: 80,
  })
})

test('伺服器：數量 0、21、1.5 與備註 101 字回 400 且不成立；數量 20、備註 100 字（含代理對）、20 筆明細可以成立', ['TC-011-02'], async () => {
  const m = await merchant({ products: [{ name: '水餃', unitPrice: 5, available: 1000 }] })
  const stu = await student()
  const p = m.p('水餃')
  const bad = [
    ['數量 0', [line(p, 0)]],
    ['數量 21', [line(p, 21)]],
    ['數量 1.5', [line(p, 1.5)]],
    ['數量 -1', [line(p, -1)]],
    ['數量為文字', [{ ...line(p), quantity: '2' }]],
    ['備註 101 字', [line(p, 1, '備'.repeat(101))]],
    ['沒有明細', []],
    ['21 筆明細', Array.from({ length: 21 }, () => line(p))],
  ]
  for (const [label, lines] of bad) {
    const r = await stu.post('/orders', { merchantId: m.id, lines }, { 'Idempotency-Key': randomUUID() })
    expectError(r, 400, 'VALIDATION_ERROR', label)
  }
  assert.equal((await stockOf(m.api))[p.id], 1000)
  assert.deepEqual(await merchantOrders(m.api), [])

  assert.equal((await order(stu, m.id, [line(p, 20)])).items[0].quantity, 20)
  const note = '🍱'.repeat(50) + '好'.repeat(50)
  assert.equal((await order(stu, m.id, [line(p, 1, note)])).items[0].note, note)
  assert.equal((await order(stu, m.id, Array.from({ length: 20 }, (_, i) => line(p, 1, `第${i + 1}筆`)))).items.length, 20)
  assert.equal((await stockOf(m.api))[p.id], 1000 - 20 - 1 - 20)
})

test('小計與合計由伺服器計算，前端夾帶的金額無效；金額都是整數', ['TC-012-01', 'TC-DR-01'], async () => {
  const m = await merchant({
    products: [
      { name: '雞腿飯', unitPrice: 95, available: 10 },
      { name: '紅茶', unitPrice: 20, available: 10 },
    ],
  })
  const stu = await student()
  const forged = [
    { ...line(m.p('雞腿飯'), 2), unitPrice: 1, subtotal: 1 },
    { ...line(m.p('紅茶'), 3), unitPrice: 1, subtotal: 1 },
  ]
  const r = await stu.post('/orders', { merchantId: m.id, lines: forged, total: 1 }, { 'Idempotency-Key': randomUUID() })
  assert.equal(r.status, 201, r.text)
  const o = r.body
  assert.deepEqual(o.items.map((i) => [i.unitPrice, i.quantity, i.subtotal]), [
    [95, 2, 190],
    [20, 3, 60],
  ])
  assert.equal(o.total, 250)
  assert.equal(o.total, o.items.reduce((s, i) => s + i.subtotal, 0))
  for (const v of [o.total, ...o.items.flatMap((i) => [i.unitPrice, i.subtotal])]) assert.ok(Number.isInteger(v), String(v))
})

test('改價與改名後用舊資料送單回 PRICE_CHANGED（附新名稱與單價）且可用量不變；以新價格與新識別重送成立，只扣一次', ['TC-013-01'], async () => {
  const m = await merchant({
    products: [
      { name: '牛肉麵', unitPrice: 120, available: 10 },
      { name: '滷蛋', unitPrice: 15, available: 10 },
    ],
  })
  const stu = await student()
  const [noodle, egg] = [m.p('牛肉麵'), m.p('滷蛋')]
  const cart = [line(noodle, 1), line(egg, 2)]
  await m.api.patch(`/merchant/products/${noodle.id}`, { unitPrice: 130 })
  await m.api.patch(`/merchant/products/${egg.id}`, { name: '溏心蛋' })
  const r = await submit(stu, m.id, cart)
  expectError(r, 409, 'PRICE_CHANGED')
  const details = r.body.details
  assert.deepEqual([...details].sort((a, b) => a.productId - b.productId), [
    { productId: noodle.id, name: '牛肉麵', unitPrice: 130 },
    { productId: egg.id, name: '溏心蛋', unitPrice: 15 },
  ].sort((a, b) => a.productId - b.productId))
  assert.deepEqual(await stockOf(m.api), { [noodle.id]: 10, [egg.id]: 10 })
  assert.deepEqual(await merchantOrders(m.api), [])

  const fresh = cart.map((l) => {
    const d = details.find((x) => x.productId === l.productId)
    return d ? { ...l, expectedName: d.name, expectedUnitPrice: d.unitPrice } : l
  })
  const key = randomUUID()
  const ok = await submit(stu, m.id, fresh, key)
  assert.equal(ok.status, 201, ok.text)
  assert.deepEqual(ok.body.items.map((i) => [i.name, i.unitPrice]), [
    ['牛肉麵', 130],
    ['溏心蛋', 15],
  ])
  assert.equal((await submit(stu, m.id, fresh, key)).status, 200)
  assert.deepEqual(await stockOf(m.api), { [noodle.id]: 9, [egg.id]: 8 })
  assert.equal((await merchantOrders(m.api)).length, 1)
})

test('每一種不符都讓整單失敗，所有相關商品的可用量與訂單數不變', ['TC-014-01'], async () => {
  const m = await merchant({
    products: [
      { name: '正常', unitPrice: 50, available: 10 },
      { name: '下架', unitPrice: 50, available: 10 },
      { name: '改價', unitPrice: 50, available: 10 },
      { name: '少量', unitPrice: 50, available: 2 },
    ],
  })
  const paused = await merchant({ accepting: false, products: [{ name: '暫停店', unitPrice: 50, available: 10 }] })
  const other = await merchant({ products: [{ name: '別家', unitPrice: 50, available: 10 }] })
  const stu = await student()
  await m.api.patch(`/merchant/products/${m.p('下架').id}`, { listed: false })
  await m.api.patch(`/merchant/products/${m.p('改價').id}`, { unitPrice: 55 })
  const ok = line(m.p('正常'))
  const ghost = line({ id: 999_999_999_999, name: '不存在', unitPrice: 50 })
  const cases = [
    { label: '商家暫停接單', merchantId: paused.id, lines: [line(paused.p('暫停店'))], code: 'MERCHANT_NOT_ACCEPTING' },
    { label: '其他商家的商品', merchantId: m.id, lines: [ok, line(other.p('別家'))], code: 'PRODUCT_UNAVAILABLE', details: [{ productId: other.p('別家').id }] },
    { label: '下架商品', merchantId: m.id, lines: [ok, line(m.p('下架'))], code: 'PRODUCT_UNAVAILABLE', details: [{ productId: m.p('下架').id }] },
    { label: '不存在的商品', merchantId: m.id, lines: [ok, ghost], code: 'PRODUCT_UNAVAILABLE', details: [{ productId: ghost.productId }] },
    { label: '價格變動', merchantId: m.id, lines: [ok, line(m.p('改價'))], code: 'PRICE_CHANGED', details: [{ productId: m.p('改價').id, name: '改價', unitPrice: 55 }] },
    { label: '可用量不足', merchantId: m.id, lines: [ok, line(m.p('少量'), 3)], code: 'INSUFFICIENT_STOCK', details: [{ productId: m.p('少量').id, available: 2 }] },
    { label: '不可用與價格變動並存', merchantId: m.id, lines: [line(m.p('改價')), line(m.p('下架'))], code: 'PRODUCT_UNAVAILABLE', details: [{ productId: m.p('下架').id }] },
  ]
  const snap = async () => ({
    m: await stockOf(m.api),
    paused: await stockOf(paused.api),
    other: await stockOf(other.api),
    orders: (await merchantOrders(m.api)).length + (await merchantOrders(paused.api)).length + (await merchantOrders(other.api)).length,
  })
  const before = await snap()
  for (const c of cases) {
    const r = await submit(stu, c.merchantId, c.lines)
    expectError(r, 409, c.code, c.label)
    assert.equal(typeof r.body.message, 'string', c.label)
    assert.deepEqual(r.body.details, c.details, c.label)
    assert.deepEqual(await snap(), before, `${c.label}：可用量與訂單數應不變`)
  }
})

test('同一送單識別送兩次：201 後 200，主體相同，可用量只扣一次；不同學生用相同識別各自成立', ['TC-015-01'], async () => {
  const m = await merchant({ products: [{ name: '咖哩飯', unitPrice: 85, available: 10 }] })
  const s1 = await student('dup1')
  const s2 = await student('dup2')
  const p = m.p('咖哩飯')
  const key = randomUUID()
  const r1 = await submit(s1, m.id, [line(p)], key)
  assert.equal(r1.status, 201, r1.text)
  const r2 = await submit(s1, m.id, [line(p)], key)
  assert.equal(r2.status, 200, r2.text)
  assert.deepEqual(r2.body, r1.body)
  const r3 = await submit(s1, m.id, [line(p, 3)], key)
  assert.equal(r3.status, 200, '同一識別換了內容：仍回原訂單')
  assert.deepEqual(r3.body, r1.body)
  assert.equal((await stockOf(m.api))[p.id], 9)

  const other = await submit(s2, m.id, [line(p)], key)
  assert.equal(other.status, 201)
  assert.notEqual(other.body.id, r1.body.id)
  assert.equal((await stockOf(m.api))[p.id], 8)
  assert.equal((await merchantOrders(m.api)).length, 2)
  for (const [label, headers] of [
    ['識別不是 UUID', { 'Idempotency-Key': 'not-a-uuid' }],
    ['沒有識別', undefined],
  ]) {
    const r = await s1.post('/orders', { merchantId: m.id, lines: [line(p)] }, headers)
    assert.equal(r.status, 400, `${label}：${r.text}`)
  }
  assert.equal((await stockOf(m.api))[p.id], 8)
})

for (const [available, path] of [
  [1, '第二個請求可用量檢查失敗，再查到原單'],
  [2, '第二個請求違反唯一限制，再查到原單'],
]) {
  test(`同一送單識別同時送出兩次，可用量剩 ${available} 份（兩個請求都查無原單後才放行）：一個 201、一個 200，主體相同，只扣一次`, ['TC-015-02'], async (t) => {
    const m = await merchant({ products: [{ name: '限量', unitPrice: 60, available }] })
    const stu = await student()
    const p = m.p('限量')
    const key = randomUUID()
    // 兩個請求都已查過「這個識別還沒有訂單」、進入交易，停在鎖商品這一步
    const h = await t.db.begin()
    await h.exec('SELECT 1 FROM products WHERE id = $1 FOR UPDATE', [p.id])
    const first = started(() => submit(stu, m.id, [line(p)], key))
    await t.db.waitBlocked(h.pid, 1)
    const second = started(() => submit(stu, m.id, [line(p)], key))
    await t.db.waitBlocked(h.pid, 2)
    await h.commit()
    const [r1, r2] = await Promise.all([first, second])
    assert.equal(r1.status, 201, `先排隊的請求：${r1.text}`)
    assert.equal(r2.status, 200, `後排隊的請求（${path}）：${r2.text}`)
    assert.deepEqual(r2.body, r1.body)
    assert.equal((await stockOf(m.api))[p.id], available - 1)
    assert.equal((await merchantOrders(m.api)).length, 1)
    assert.equal(await t.db.value('SELECT count(*)::int FROM orders WHERE submission_key = $1', [key]), 1)
    t.note('TC-015-02', `剩 ${available} 份：${path}`)
  }, { serial: true })
}

test('結果查證：送單前 404、送單後 200 且是同一張；別的學生查不到；回應一律 Cache-Control: no-store', ['TC-015-03'], async () => {
  const m = await merchant({ products: [{ name: '飯糰', unitPrice: 35, available: 10 }] })
  const s1 = await student('verify')
  const s2 = await student('other')
  const key = randomUUID()
  const path = `/orders/by-submission/${key}`
  const noStore = (r, label) => assert.equal(r.headers['cache-control'], 'no-store', label)

  const before = await s1.get(path)
  assert.equal(before.status, 404)
  noStore(before, '送單前 404')
  const created = await submit(s1, m.id, [line(m.p('飯糰'))], key)
  assert.equal(created.status, 201)
  const after = await s1.get(path)
  assert.equal(after.status, 200)
  assert.deepEqual(after.body, created.body)
  noStore(after, '送單後 200')
  const stranger = await s2.get(path)
  assert.equal(stranger.status, 404)
  noStore(stranger, '別的學生')
  const bad = await s1.get('/orders/by-submission/abc')
  assert.equal(bad.status, 400)
  noStore(bad, '格式錯誤')
  const unauth = await anon().get(path)
  assert.equal(unauth.status, 401)
  noStore(unauth, '未登入')
  const forbidden = await m.api.get(path)
  assert.equal(forbidden.status, 403)
  noStore(forbidden, '商家')
})
