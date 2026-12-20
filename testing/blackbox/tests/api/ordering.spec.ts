import { randomUUID } from 'node:crypto'
import { uniq } from '../../lib/env'
import { expect, tc, test } from '../../lib/fixtures'
import type { Res } from '../../lib/http'
import { line, merchantOrders, order, stockOf, studentOrder, submit } from '../../lib/orders'
import type { StudentOrder } from '../../lib/model'

function expectRejected(r: Res, code: string, label = ''): void {
  expect(r.status, `${label} ${r.text}`).toBe(409)
  expect(r.body?.code, label).toBe(code)
}

test('訂單成立後修改商品名稱、單價與商家名稱，學生與商家看到的訂單都不變', tc('TC-010-01'), async ({ sys }) => {
  const m = await sys.merchant({ products: [{ name: '原名便當', unitPrice: 80, available: 10 }] })
  const stu = await sys.student()
  const admin = await sys.admin()
  const p = m.p('原名便當')
  const o = await order(stu, m.id, [line(p, 2, '不要香菜')])
  expect(o.items).toEqual([{ productId: p.id, name: '原名便當', unitPrice: 80, quantity: 2, subtotal: 160, note: '不要香菜' }])
  expect(o.total).toBe(160)
  expect(o.merchantName).toBe(m.name)

  expect((await m.api.patch(`/merchant/products/${p.id}`, { name: '改名便當', unitPrice: 120 })).status).toBe(200)
  expect((await admin.patch(`/admin/merchants/${m.id}`, { name: `改名商家${uniq()}` })).status).toBe(200)

  const snapshot = (x: { items: unknown; total: number; merchantName: string }) => ({ items: x.items, total: x.total, merchantName: x.merchantName })
  expect(snapshot(await studentOrder(stu, o.id))).toEqual(snapshot(o))
  const mo = (await merchantOrders(m.api)).find((x) => x.id === o.id)
  expect(mo && snapshot(mo)).toEqual(snapshot(o))
})

test('伺服器：數量 0、21、1.5 與備註 101 字回 400 且不成立；數量 20、備註 100 字（含代理對）、20 筆明細可以成立', tc('TC-011-02'), async ({ sys }) => {
  const m = await sys.merchant({ products: [{ name: '水餃', unitPrice: 5, available: 1000 }] })
  const stu = await sys.student()
  const p = m.p('水餃')
  const bad: Array<[string, unknown]> = [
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
    expect(r.status, `${label}：${r.text}`).toBe(400)
    expect(r.body.code).toBe('VALIDATION_ERROR')
  }
  expect((await stockOf(m.api))[p.id]).toBe(1000)
  expect(await merchantOrders(m.api)).toEqual([])

  const q20 = await order(stu, m.id, [line(p, 20)])
  expect(q20.items[0].quantity).toBe(20)
  const note = '🍱'.repeat(50) + '好'.repeat(50)
  const n100 = await order(stu, m.id, [line(p, 1, note)])
  expect(n100.items[0].note).toBe(note)
  const twenty = await order(stu, m.id, Array.from({ length: 20 }, (_, i) => line(p, 1, `第${i + 1}筆`)))
  expect(twenty.items).toHaveLength(20)
  expect((await stockOf(m.api))[p.id]).toBe(1000 - 20 - 1 - 20)
})

test('小計與合計由伺服器計算，前端夾帶的金額無效；金額都是整數', tc('TC-012-01', 'TC-DR-01'), async ({ sys }) => {
  const m = await sys.merchant({
    products: [
      { name: '雞腿飯', unitPrice: 95, available: 10 },
      { name: '紅茶', unitPrice: 20, available: 10 },
    ],
  })
  const stu = await sys.student()
  const forged = [
    { ...line(m.p('雞腿飯'), 2), unitPrice: 1, subtotal: 1 },
    { ...line(m.p('紅茶'), 3), unitPrice: 1, subtotal: 1 },
  ]
  const r = await stu.post('/orders', { merchantId: m.id, lines: forged, total: 1 }, { 'Idempotency-Key': randomUUID() })
  expect(r.status, r.text).toBe(201)
  const o = r.body as StudentOrder
  expect(o.items.map((i) => [i.unitPrice, i.quantity, i.subtotal])).toEqual([
    [95, 2, 190],
    [20, 3, 60],
  ])
  expect(o.total).toBe(250)
  expect(o.total).toBe(o.items.reduce((s, i) => s + i.subtotal, 0))
  for (const v of [o.total, ...o.items.flatMap((i) => [i.unitPrice, i.subtotal])]) expect(Number.isInteger(v)).toBe(true)
})

test('改價與改名後用舊資料送單回 PRICE_CHANGED（附新名稱與單價）且可用量不變；以新價格與新識別重送成立，只扣一次', tc('TC-013-01'), async ({ sys }) => {
  const m = await sys.merchant({
    products: [
      { name: '牛肉麵', unitPrice: 120, available: 10 },
      { name: '滷蛋', unitPrice: 15, available: 10 },
    ],
  })
  const stu = await sys.student()
  const [noodle, egg] = [m.p('牛肉麵'), m.p('滷蛋')]
  const cart = [line(noodle, 1), line(egg, 2)]
  await m.api.patch(`/merchant/products/${noodle.id}`, { unitPrice: 130 })
  await m.api.patch(`/merchant/products/${egg.id}`, { name: '溏心蛋' })
  const r = await submit(stu, m.id, cart)
  expectRejected(r, 'PRICE_CHANGED')
  const details = r.body.details as Array<{ productId: number; name: string; unitPrice: number }>
  expect(details).toEqual(
    expect.arrayContaining([
      { productId: noodle.id, name: '牛肉麵', unitPrice: 130 },
      { productId: egg.id, name: '溏心蛋', unitPrice: 15 },
    ]),
  )
  expect(await stockOf(m.api)).toEqual({ [noodle.id]: 10, [egg.id]: 10 })
  expect(await merchantOrders(m.api)).toEqual([])

  // 學生確認新價格：以最新的名稱、單價與新的送單識別重送
  const fresh = cart.map((l) => {
    const d = details.find((x) => x.productId === l.productId)
    return d ? { ...l, expectedName: d.name, expectedUnitPrice: d.unitPrice } : l
  })
  const key = randomUUID()
  const ok = await submit(stu, m.id, fresh, key)
  expect(ok.status, ok.text).toBe(201)
  expect(ok.body.items.map((i: { name: string; unitPrice: number }) => [i.name, i.unitPrice])).toEqual([
    ['牛肉麵', 130],
    ['溏心蛋', 15],
  ])
  expect((await submit(stu, m.id, fresh, key)).status).toBe(200)
  expect(await stockOf(m.api)).toEqual({ [noodle.id]: 9, [egg.id]: 8 })
  expect(await merchantOrders(m.api)).toHaveLength(1)
})

test('每一種不符都讓整單失敗，所有相關商品的可用量與訂單數不變', tc('TC-014-01'), async ({ sys }) => {
  const m = await sys.merchant({
    products: [
      { name: '正常', unitPrice: 50, available: 10 },
      { name: '下架', unitPrice: 50, available: 10 },
      { name: '改價', unitPrice: 50, available: 10 },
      { name: '少量', unitPrice: 50, available: 2 },
    ],
  })
  const paused = await sys.merchant({ accepting: false, products: [{ name: '暫停店', unitPrice: 50, available: 10 }] })
  const other = await sys.merchant({ products: [{ name: '別家', unitPrice: 50, available: 10 }] })
  const stu = await sys.student()
  await m.api.patch(`/merchant/products/${m.p('下架').id}`, { listed: false })
  await m.api.patch(`/merchant/products/${m.p('改價').id}`, { unitPrice: 55 })
  const ok = line(m.p('正常'))
  const ghost = line({ id: 999_999_999_999, name: '不存在', unitPrice: 50 })
  const cases: Array<{ label: string; merchantId: number; lines: ReturnType<typeof line>[]; code: string; details?: unknown }> = [
    { label: '商家暫停接單', merchantId: paused.id, lines: [line(paused.p('暫停店'))], code: 'MERCHANT_NOT_ACCEPTING' },
    { label: '只有其他商家的商品不符', merchantId: m.id, lines: [ok, line(other.p('別家'))], code: 'PRODUCT_UNAVAILABLE', details: [{ productId: other.p('別家').id }] },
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
    expectRejected(r, c.code, c.label)
    expect(typeof r.body.message, c.label).toBe('string')
    if (c.details === undefined) expect(r.body.details, c.label).toBeUndefined()
    else expect(r.body.details, c.label).toEqual(c.details)
    expect(await snap(), `${c.label}：可用量與訂單數應不變`).toEqual(before)
  }
  expect((await submit(stu, paused.id, [line(paused.p('暫停店'))])).body.message).toBe('商家目前不接單')
})

test('同一送單識別送兩次：201 後 200，主體相同，可用量只扣一次；不同學生用相同識別各自成立', tc('TC-015-01'), async ({ sys }) => {
  const m = await sys.merchant({ products: [{ name: '咖哩飯', unitPrice: 85, available: 10 }] })
  const s1 = await sys.student('dup1')
  const s2 = await sys.student('dup2')
  const p = m.p('咖哩飯')
  const key = randomUUID()
  const r1 = await submit(s1, m.id, [line(p)], key)
  expect(r1.status, r1.text).toBe(201)
  const r2 = await submit(s1, m.id, [line(p)], key)
  expect(r2.status, r2.text).toBe(200)
  expect(r2.body).toEqual(r1.body)
  // 同一識別換了內容：仍回原訂單，不另外成立
  const r3 = await submit(s1, m.id, [line(p, 3)], key)
  expect(r3.status).toBe(200)
  expect(r3.body).toEqual(r1.body)
  expect((await stockOf(m.api))[p.id]).toBe(9)

  const other = await submit(s2, m.id, [line(p)], key)
  expect(other.status).toBe(201)
  expect(other.body.id).not.toBe(r1.body.id)
  expect((await stockOf(m.api))[p.id]).toBe(8)
  expect(await merchantOrders(m.api)).toHaveLength(2)

  for (const [label, headers] of [
    ['識別不是 UUID', { 'Idempotency-Key': 'not-a-uuid' }],
    ['沒有識別', undefined],
  ] as const) {
    const r = await s1.post('/orders', { merchantId: m.id, lines: [line(p)] }, headers)
    expect(r.status, `${label}：${r.text}`).toBe(400)
  }
  expect((await stockOf(m.api))[p.id]).toBe(8)
})

for (const available of [1, 2]) {
  test(`同一送單識別同時送出 5 次（可用量剩 ${available} 份）：只成立一張訂單，主體相同，只扣一次`, tc('TC-015-02'), async ({ sys }) => {
    const m = await sys.merchant({ products: [{ name: '限量', unitPrice: 60, available }] })
    const stu = await sys.student()
    const p = m.p('限量')
    const key = randomUUID()
    const rs = await Promise.all(Array.from({ length: 5 }, () => submit(stu, m.id, [line(p)], key)))
    const statuses = rs.map((r) => r.status).sort()
    expect(statuses, rs.map((r) => r.text).join('\n')).toEqual([200, 200, 200, 200, 201])
    for (const r of rs) expect(r.body).toEqual(rs[0].body)
    expect((await stockOf(m.api))[p.id]).toBe(available - 1)
    expect(await merchantOrders(m.api)).toHaveLength(1)
  })
}

test('結果查證：送單前 404、送單後 200 且是同一張；別的學生查不到；回應一律 Cache-Control: no-store', tc('TC-015-03'), async ({ sys }) => {
  const m = await sys.merchant({ products: [{ name: '飯糰', unitPrice: 35, available: 10 }] })
  const s1 = await sys.student('verify')
  const s2 = await sys.student('other')
  const anon = await sys.anon()
  const key = randomUUID()
  const path = `/orders/by-submission/${key}`
  const noStore = (r: Res, label: string) => expect(r.headers['cache-control'], label).toBe('no-store')

  const before = await s1.get(path)
  expect(before.status).toBe(404)
  noStore(before, '送單前 404')
  const created = await submit(s1, m.id, [line(m.p('飯糰'))], key)
  expect(created.status).toBe(201)
  const after = await s1.get(path)
  expect(after.status).toBe(200)
  expect(after.body).toEqual(created.body)
  noStore(after, '送單後 200')
  const stranger = await s2.get(path)
  expect(stranger.status).toBe(404)
  noStore(stranger, '別的學生')
  const bad = await s1.get('/orders/by-submission/abc')
  expect(bad.status).toBe(400)
  noStore(bad, '格式錯誤')
  const unauth = await anon.get(path)
  expect(unauth.status).toBe(401)
  noStore(unauth, '未登入')
  const forbidden = await m.api.get(path)
  expect(forbidden.status).toBe(403)
  noStore(forbidden, '商家')
})
