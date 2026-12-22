// FR-016 狀態轉換、FR-017 取消、FR-018 加回、FR-019 取餐碼、FR-020 未取、FR-021 查詢、FR-023 同步
import { assert, expectError, expectStateChanged, started } from '../lib/check.mjs'
import { ITEM_KEYS, MERCHANT_ACTIONS, MERCHANT_VIEW_KEYS, STATUSES, TIME_FIELDS, TIME_OF, TRANSITIONS } from '../lib/model.mjs'
import { test } from '../lib/runner.mjs'
import {
  act,
  admin,
  driveTo,
  line,
  merchant,
  merchantOrders,
  mustAct,
  order,
  otherCode,
  stockOf,
  student,
  studentCancel,
  studentOrder,
} from '../lib/sys.mjs'

async function setup(available = 100) {
  const m = await merchant({ products: [{ name: '便當', unitPrice: 90, available }] })
  const stu = await student()
  return { m, stu, p: m.p('便當') }
}

const extraFor = (action, o) =>
  action === 'reject' || action === 'cancel' ? { reason: '測試原因' } : action === 'complete' ? { pickupCode: o.pickupCode } : {}

function call(role, action, o, expected, stu, m) {
  return role === 'STUDENT' ? studentCancel(stu, o.id, expected) : act(m, o.id, action, expected, extraFor(action, o))
}

/**
 * 讓兩個操作依指定的先後順序搶同一張訂單：先鎖住訂單列，送出 first、等它排隊，
 * 再送出 second、等它排隊，然後放行。PostgreSQL 的鎖依排隊順序給出，所以 first 一定先拿到。
 */
async function inOrder(t, orderId, first, second) {
  const h = await t.db.begin()
  await h.exec('SELECT 1 FROM orders WHERE id = $1 FOR UPDATE', [orderId])
  const p1 = started(first)
  await t.db.waitBlocked(h.pid, 1)
  const p2 = started(second)
  await t.db.waitBlocked(h.pid, 2)
  await h.commit()
  return [await p1, await p2]
}

test('待商家確認 → 製作中 → 可取餐 → 已完成：每一步都成功，各轉換時間只寫一次，其他為 null', ['TC-016-01'], async (t) => {
  const { m, stu, p } = await setup()
  const o = await order(stu, m.id, [line(p)])
  const steps = [
    ['accept', 'PENDING_ACCEPTANCE', {}],
    ['ready', 'PREPARING', {}],
    ['complete', 'READY_FOR_PICKUP', { pickupCode: o.pickupCode }],
  ]
  const expectTimes = (x, reached, prev) => {
    for (const f of TIME_FIELDS) {
      if (reached.some((s) => TIME_OF[s] === f)) {
        assert.notEqual(x[f], null, f)
        if (prev[f]) assert.equal(x[f], prev[f], `${f} 不應被覆寫`)
      } else assert.equal(x[f], null, f)
    }
  }
  assert.equal(o.status, 'PENDING_ACCEPTANCE')
  expectTimes(o, ['PENDING_ACCEPTANCE'], {})
  const reached = ['PENDING_ACCEPTANCE']
  let prev = o
  for (const [action, from, extra] of steps) {
    const next = await mustAct(m.api, o.id, action, from, extra)
    reached.push(next.status)
    expectTimes(next, reached, prev)
    assert.ok(Date.parse(next[TIME_OF[next.status]]) >= Date.parse(prev[TIME_OF[prev.status]]), '轉換時間應不早於上一步')
    prev = next
  }
  assert.equal(prev.status, 'COMPLETED')
  const view = await studentOrder(stu, o.id)
  for (const f of TIME_FIELDS) assert.equal(view[f], prev[f], f)
  const row = await t.db.one('SELECT status, created_at, accepted_at, ready_at, completed_at, cancelled_at, uncollected_at FROM orders WHERE id = $1', [o.id])
  assert.equal(row.status, 'COMPLETED')
  for (const [col, f] of [
    ['created_at', 'createdAt'],
    ['accepted_at', 'acceptedAt'],
    ['ready_at', 'readyAt'],
    ['completed_at', 'completedAt'],
  ]) assert.equal(Date.parse(row[col]), Date.parse(prev[f]), `資料庫 ${col}`)
  assert.equal(row.cancelled_at, null)
  assert.equal(row.uncollected_at, null)
})

test('學生取消、拒單、商家取消寫入取消時間，標記未取寫入未取時間；其他時間欄位不變，回應與資料庫相同', ['TC-016-01'], async (t) => {
  const { m, stu, p } = await setup()
  const cases = [
    ['STUDENT', 'cancel', 'PENDING_ACCEPTANCE', 'cancelledAt', 'cancelled_at'],
    ['MERCHANT', 'reject', 'PENDING_ACCEPTANCE', 'cancelledAt', 'cancelled_at'],
    ['MERCHANT', 'cancel', 'PREPARING', 'cancelledAt', 'cancelled_at'],
    ['MERCHANT', 'cancel', 'READY_FOR_PICKUP', 'cancelledAt', 'cancelled_at'],
    ['MERCHANT', 'uncollected', 'READY_FOR_PICKUP', 'uncollectedAt', 'uncollected_at'],
  ]
  for (const [role, action, from, field, column] of cases) {
    const label = `${role} 在 ${from} 做 ${action}`
    const o = await order(stu, m.id, [line(p)])
    await driveTo(from, o, stu, m.api)
    const before = await studentOrder(stu, o.id)
    assert.equal(before[field], null, label)
    const r = await call(role, action, o, from, stu, m.api)
    assert.equal(r.status, 200, `${label}：${r.text}`)
    const after = await studentOrder(stu, o.id)
    assert.notEqual(after[field], null, `${label}：${field}`)
    assert.equal(r.body[field], after[field], label)
    const at = Date.parse(after[field])
    assert.ok(at >= Date.parse(before[TIME_OF[from]]), `${label}：不應早於上一次轉換`)
    assert.ok(Math.abs(at - Date.now()) < 60_000, `${label}：應是伺服器現在的時間`)
    assert.equal(Date.parse(await t.db.value(`SELECT ${column} FROM orders WHERE id = $1`, [o.id])), at, `${label}：資料庫 ${column}`)
    for (const f of TIME_FIELDS.filter((x) => x !== field)) assert.equal(after[f], before[f], `${label}：${f} 不變`)
  }
})

test('列舉「狀態 × 動作 × 角色」：狀態表以外的組合全部 409 且狀態不變；表上的轉換都成功；管理員一律 403', ['TC-016-02', 'TC-017-01', 'TC-020-01'], async () => {
  const { m, stu, p } = await setup()
  const adm = await admin()
  const combos = [{ role: 'STUDENT', action: 'cancel' }, ...MERCHANT_ACTIONS.map((action) => ({ role: 'MERCHANT', action }))]
  const wrong = []
  for (const s of STATUSES) {
    const o = await order(stu, m.id, [line(p)])
    await driveTo(s, o, stu, m.api)
    for (const { role, action } of combos) {
      if (TRANSITIONS.some((x) => x.role === role && x.action === action && x.from === s)) continue
      const r = await call(role, action, o, s, stu, m.api)
      if (r.status !== 409 || r.body?.code !== 'ORDER_STATE_CHANGED' || r.body?.details?.status !== s) {
        wrong.push(`${s} 上 ${role} ${action} 應 409，得到 ${r.status} ${r.text}`)
      }
    }
    for (const action of MERCHANT_ACTIONS) {
      const r = await act(adm, o.id, action, s, extraFor(action, o))
      if (r.status !== 403) wrong.push(`${s} 上 ADMIN ${action} 應 403，得到 ${r.status}`)
    }
    if ((await studentCancel(adm, o.id, s)).status !== 403) wrong.push(`${s} 上 ADMIN 取消應 403`)
    const after = await studentOrder(stu, o.id)
    if (after.status !== s) wrong.push(`${s} 經過被拒的操作後變成 ${after.status}`)
  }
  for (const x of TRANSITIONS) {
    const o = await order(stu, m.id, [line(p)])
    await driveTo(x.from, o, stu, m.api)
    const r = await call(x.role, x.action, o, x.from, stu, m.api)
    if (r.status !== 200 || r.body?.status !== x.to) wrong.push(`${x.from} 上 ${x.role} ${x.action} 應 200 → ${x.to}，得到 ${r.status} ${r.text}`)
  }
  assert.deepEqual(wrong, [])
})

test('商家接單與學生取消同時送出，兩種先後順序各一次：先到的成功，另一方 409 附目前狀態，可用量與成功的一方一致', ['TC-016-03', 'TC-018-02'], async (t) => {
  const { m, stu, p } = await setup()
  const accept = (o) => () => act(m.api, o.id, 'accept', 'PENDING_ACCEPTANCE')
  const cancel = (o) => () => studentCancel(stu, o.id, 'PENDING_ACCEPTANCE')

  // 接單先到
  const o1 = await order(stu, m.id, [line(p, 2)])
  const before1 = (await stockOf(m.api))[p.id]
  const [ra, rc] = await inOrder(t, o1.id, accept(o1), cancel(o1))
  assert.equal(ra.status, 200, ra.text)
  assert.equal(ra.body.status, 'PREPARING')
  expectStateChanged(rc, 'PREPARING', '後到的學生取消')
  assert.equal((await studentOrder(stu, o1.id)).status, 'PREPARING')
  assert.equal((await stockOf(m.api))[p.id], before1, '接單成功不加回')

  // 取消先到
  const o2 = await order(stu, m.id, [line(p, 2)])
  const before2 = (await stockOf(m.api))[p.id]
  const [rc2, ra2] = await inOrder(t, o2.id, cancel(o2), accept(o2))
  assert.equal(rc2.status, 200, rc2.text)
  assert.equal(rc2.body.status, 'CANCELLED')
  expectStateChanged(ra2, 'CANCELLED', '後到的接單')
  assert.equal((await studentOrder(stu, o2.id)).status, 'CANCELLED')
  assert.equal((await stockOf(m.api))[p.id], before2 + 2, '取消成功只加回一次')
}, { serial: true })

test('同一商家兩個分頁對製作中訂單同時備妥與取消，兩種先後順序各一次：只有一方成功，結果一致且不加回', ['TC-016-03'], async (t) => {
  const { m, stu, p } = await setup()
  const ready = (o) => () => act(m.api, o.id, 'ready', 'PREPARING')
  const cancel = (o) => () => act(m.api, o.id, 'cancel', 'PREPARING', { reason: '同時取消' })

  const o1 = await order(stu, m.id, [line(p)])
  await driveTo('PREPARING', o1, stu, m.api)
  const s1 = (await stockOf(m.api))[p.id]
  const [rr, rc] = await inOrder(t, o1.id, ready(o1), cancel(o1))
  assert.equal(rr.status, 200, rr.text)
  expectStateChanged(rc, 'READY_FOR_PICKUP', '後到的取消')
  assert.equal((await studentOrder(stu, o1.id)).status, 'READY_FOR_PICKUP')
  assert.equal((await stockOf(m.api))[p.id], s1)

  const o2 = await order(stu, m.id, [line(p)])
  await driveTo('PREPARING', o2, stu, m.api)
  const s2 = (await stockOf(m.api))[p.id]
  const [rc2, rr2] = await inOrder(t, o2.id, cancel(o2), ready(o2))
  assert.equal(rc2.status, 200, rc2.text)
  expectStateChanged(rr2, 'CANCELLED', '後到的備妥')
  assert.equal((await studentOrder(stu, o2.id)).status, 'CANCELLED')
  assert.equal((await stockOf(m.api))[p.id], s2, '接單後的取消不加回')
}, { serial: true })

test('expectedStatus 與目前狀態不符時回 409 ORDER_STATE_CHANGED 並附目前狀態（即使轉換本身合法）', ['TC-016-03'], async () => {
  const { m, stu, p } = await setup()
  const o = await order(stu, m.id, [line(p)])
  await mustAct(m.api, o.id, 'accept', 'PENDING_ACCEPTANCE')
  expectStateChanged(await studentCancel(stu, o.id, 'PENDING_ACCEPTANCE'), 'PREPARING', '學生用舊畫面取消')
  expectStateChanged(await act(m.api, o.id, 'accept', 'PENDING_ACCEPTANCE'), 'PREPARING', '重送接單')
  expectStateChanged(await act(m.api, o.id, 'ready', 'READY_FOR_PICKUP'), 'PREPARING', '合法轉換但預期狀態錯')
  for (const bad of [{}, { expectedStatus: 'BOGUS' }]) {
    assert.equal((await m.api.post(`/merchant/orders/${o.id}/ready`, bad)).status, 400, JSON.stringify(bad))
  }
  assert.equal((await studentOrder(stu, o.id)).status, 'PREPARING')
})

test('學生取消製作中或可取餐的訂單回 409，訂單與可用量不變', ['TC-017-01'], async () => {
  const { m, stu, p } = await setup()
  for (const s of ['PREPARING', 'READY_FOR_PICKUP']) {
    const o = await order(stu, m.id, [line(p)])
    await driveTo(s, o, stu, m.api)
    const before = await stockOf(m.api)
    expectStateChanged(await studentCancel(stu, o.id, s), s, `學生取消 ${s}`)
    assert.equal((await studentOrder(stu, o.id)).status, s)
    assert.deepEqual(await stockOf(m.api), before)
  }
})

test('拒單與商家取消：原因缺少、空白、101 字回 400；100 字（含全形）可以；資料庫記下取消者與原因', ['TC-017-02'], async (t) => {
  const { m, stu, p } = await setup()
  const badReasons = [
    ['缺少原因', {}],
    ['空字串', { reason: '' }],
    ['只有空白', { reason: '   ' }],
    ['101 字', { reason: '因'.repeat(101) }],
    ['不是文字', { reason: 123 }],
  ]
  const cases = [
    ['reject', 'PENDING_ACCEPTANCE', '退'.repeat(100)],
    ['cancel', 'PREPARING', '食材用完，抱歉！'.repeat(12).slice(0, 100)],
    ['cancel', 'READY_FOR_PICKUP', '店內設備故障'],
  ]
  for (const [action, s, reason] of cases) {
    const o = await order(stu, m.id, [line(p)])
    await driveTo(s, o, stu, m.api)
    for (const [label, body] of badReasons) {
      const r = await act(m.api, o.id, action, s, body)
      assert.equal(r.status, 400, `${action} ${label}：${r.text}`)
    }
    assert.equal((await studentOrder(stu, o.id)).status, s, '400 之後狀態不變')
    assert.ok([...reason].length <= 100)
    const ok = await mustAct(m.api, o.id, action, s, { reason })
    assert.equal(ok.status, 'CANCELLED')
    assert.equal(ok.cancelReason, reason)
    assert.equal((await studentOrder(stu, o.id)).cancelReason, reason)
    assert.deepEqual(await t.db.one('SELECT cancelled_by, cancel_reason FROM orders WHERE id = $1', [o.id]), { cancelled_by: 'MERCHANT', cancel_reason: reason }, `${action}（${s}）`)
  }
  const o = await order(stu, m.id, [line(p)])
  assert.equal((await studentCancel(stu, o.id, 'PENDING_ACCEPTANCE')).status, 200)
  assert.equal(await t.db.value('SELECT cancelled_by FROM orders WHERE id = $1', [o.id]), 'STUDENT', '學生取消')
})

test('學生取消與商家拒單一張含兩種商品（雞腿飯 2＋3、紅茶 1）的訂單：兩種商品都正確扣減與加回，其他商品不變', ['TC-018-01'], async () => {
  const m = await merchant({
    products: [
      { name: '雞腿飯', unitPrice: 95, available: 20 },
      { name: '紅茶', unitPrice: 20, available: 20 },
      { name: '沒點的', unitPrice: 50, available: 7 },
    ],
  })
  const other = await merchant({ products: [{ name: '別家', unitPrice: 50, available: 9 }] })
  const stu = await student()
  const [chicken, tea, untouched] = [m.p('雞腿飯'), m.p('紅茶'), m.p('沒點的')]
  const initial = { [chicken.id]: 20, [tea.id]: 20, [untouched.id]: 7 }
  const lines = [line(chicken, 2, '不要辣'), line(chicken, 3), line(tea, 1, '微糖')]
  for (const how of ['學生取消', '商家拒單']) {
    const o = await order(stu, m.id, lines)
    assert.deepEqual(await stockOf(m.api), { ...initial, [chicken.id]: 15, [tea.id]: 19 }, `${how}：送單後`)
    if (how === '學生取消') assert.equal((await studentCancel(stu, o.id, 'PENDING_ACCEPTANCE')).status, 200)
    else await mustAct(m.api, o.id, 'reject', 'PENDING_ACCEPTANCE', { reason: '今天不做' })
    assert.deepEqual(await stockOf(m.api), initial, `${how}：加回後`)
    assert.equal((await stockOf(other.api))[other.p('別家').id], 9)
  }
})

test('重複取消第二次 409；兩個取消同時送出、學生取消與商家拒單同時送出（依序排隊）：一個 200、一個 409，只加回一次', ['TC-018-02'], async (t) => {
  const { m, stu, p } = await setup(50)
  const o1 = await order(stu, m.id, [line(p, 2)])
  assert.equal((await studentCancel(stu, o1.id, 'PENDING_ACCEPTANCE')).status, 200)
  expectStateChanged(await studentCancel(stu, o1.id, 'PENDING_ACCEPTANCE'), 'CANCELLED', '第二次取消')
  assert.equal((await stockOf(m.api))[p.id], 50)

  const o2 = await order(stu, m.id, [line(p, 2)])
  const [a, b] = await inOrder(
    t,
    o2.id,
    () => studentCancel(stu, o2.id, 'PENDING_ACCEPTANCE'),
    () => studentCancel(stu, o2.id, 'PENDING_ACCEPTANCE'),
  )
  assert.equal(a.status, 200, a.text)
  expectStateChanged(b, 'CANCELLED', '同時的第二個取消')
  assert.equal((await stockOf(m.api))[p.id], 50)

  const o3 = await order(stu, m.id, [line(p, 2)])
  const [c, d] = await inOrder(
    t,
    o3.id,
    () => studentCancel(stu, o3.id, 'PENDING_ACCEPTANCE'),
    () => act(m.api, o3.id, 'reject', 'PENDING_ACCEPTANCE', { reason: '同時拒單' }),
  )
  assert.equal(c.status, 200, c.text)
  expectStateChanged(d, 'CANCELLED', '後到的拒單')
  assert.equal(await t.db.value('SELECT cancelled_by FROM orders WHERE id = $1', [o3.id]), 'STUDENT')
  assert.equal((await stockOf(m.api))[p.id], 50)
}, { serial: true })

test('從製作中、可取餐取消，以及完成、未取，可用量都不加回', ['TC-018-03'], async () => {
  const { m, stu, p } = await setup(50)
  const run = async (label, finish) => {
    const o = await order(stu, m.id, [line(p, 2)])
    const before = (await stockOf(m.api))[p.id]
    await finish(o)
    assert.equal((await stockOf(m.api))[p.id], before, label)
  }
  await run('製作中取消', async (o) => {
    await driveTo('PREPARING', o, stu, m.api)
    await mustAct(m.api, o.id, 'cancel', 'PREPARING', { reason: '缺料' })
  })
  await run('可取餐取消', async (o) => {
    await driveTo('READY_FOR_PICKUP', o, stu, m.api)
    await mustAct(m.api, o.id, 'cancel', 'READY_FOR_PICKUP', { reason: '打烊' })
  })
  await run('完成', (o) => driveTo('COMPLETED', o, stu, m.api))
  await run('未取', (o) => driveTo('UNCOLLECTED', o, stu, m.api))
})

test('錯誤取餐碼回 422，狀態不變，回應不含任何取餐碼；正確取餐碼變成已完成', ['TC-019-01', 'TC-N01-02'], async () => {
  const { m, stu, p } = await setup()
  const o = await order(stu, m.id, [line(p)])
  await driveTo('READY_FOR_PICKUP', o, stu, m.api)
  const wrong = otherCode(o.pickupCode)
  const r = await act(m.api, o.id, 'complete', 'READY_FOR_PICKUP', { pickupCode: wrong })
  expectError(r, 422, 'PICKUP_CODE_MISMATCH')
  assert.equal(r.body.message, '取餐碼不正確')
  assert.ok(!r.text.includes(o.pickupCode), '回應含正確取餐碼')
  assert.ok(!r.text.includes(wrong), '回應回顯輸入的取餐碼')
  assert.equal((await studentOrder(stu, o.id)).status, 'READY_FOR_PICKUP')
  assert.equal((await act(m.api, o.id, 'complete', 'READY_FOR_PICKUP', {})).status, 400, '缺少取餐碼')
  const done = await mustAct(m.api, o.id, 'complete', 'READY_FOR_PICKUP', { pickupCode: o.pickupCode })
  assert.equal(done.status, 'COMPLETED')
})

test('商家清單與每個操作的回應只有白名單欄位，沒有取餐碼與學生資料；學生的取餐碼是 4 位數字字串且與資料庫相同', ['TC-019-02'], async (t) => {
  const { m, stu, p } = await setup()
  const views = []
  const mk = () => order(stu, m.id, [line(p, 1, '備註')])
  const a = await mk()
  views.push(['accept', await mustAct(m.api, a.id, 'accept', 'PENDING_ACCEPTANCE')])
  views.push(['ready', await mustAct(m.api, a.id, 'ready', 'PREPARING')])
  views.push(['complete', await mustAct(m.api, a.id, 'complete', 'READY_FOR_PICKUP', { pickupCode: a.pickupCode })])
  const b = await mk()
  views.push(['reject', await mustAct(m.api, b.id, 'reject', 'PENDING_ACCEPTANCE', { reason: '拒單' })])
  const c = await mk()
  await driveTo('READY_FOR_PICKUP', c, stu, m.api)
  views.push(['uncollected', await mustAct(m.api, c.id, 'uncollected', 'READY_FOR_PICKUP')])
  const d = await mk()
  await driveTo('PREPARING', d, stu, m.api)
  views.push(['製作中取消', await mustAct(m.api, d.id, 'cancel', 'PREPARING', { reason: '取消' })])
  for (const o of await merchantOrders(m.api)) views.push([`清單 #${o.id}`, o])
  for (const [label, view] of views) {
    assert.deepEqual(Object.keys(view).sort(), MERCHANT_VIEW_KEYS, label)
    for (const it of view.items) assert.deepEqual(Object.keys(it).sort(), ITEM_KEYS, label)
    assert.ok(!JSON.stringify(view).includes(stu.email), `${label} 含學生信箱`)
  }
  for (const o of [a, b, c, d]) {
    const mine = await studentOrder(stu, o.id)
    assert.equal(typeof mine.pickupCode, 'string')
    assert.match(mine.pickupCode, /^\d{4}$/)
    assert.equal(mine.pickupCode, await t.db.value('SELECT pickup_code FROM orders WHERE id = $1', [o.id]))
  }
})

test('取餐碼一律是 4 位數字字串（40 張訂單抽查前導 0）', ['TC-019-02'], async (t) => {
  const { m, stu, p } = await setup(100)
  const codes = []
  for (let i = 0; i < 40; i++) codes.push((await order(stu, m.id, [line(p)])).pickupCode)
  for (const c of codes) {
    assert.equal(typeof c, 'string')
    assert.match(c, /^\d{4}$/)
  }
  const leading = codes.filter((c) => c.startsWith('0'))
  if (leading.length === 0) t.limit('TC-019-02', '這次 40 張訂單都沒有以 0 開頭的取餐碼，沒有觀察到前導 0 的格式')
  else t.note('TC-019-02', `40 張訂單中有 ${leading.length} 個以 0 開頭的取餐碼，都保留 4 位`)
})

test('只有可取餐的訂單可以標記未取，備妥時間與未取時間都保留', ['TC-020-01'], async () => {
  const { m, stu, p } = await setup()
  for (const s of ['PENDING_ACCEPTANCE', 'PREPARING']) {
    const o = await order(stu, m.id, [line(p)])
    await driveTo(s, o, stu, m.api)
    expectStateChanged(await act(m.api, o.id, 'uncollected', s), s, `${s} 標記未取`)
  }
  const o = await order(stu, m.id, [line(p)])
  await driveTo('READY_FOR_PICKUP', o, stu, m.api)
  const readyAt = (await studentOrder(stu, o.id)).readyAt
  const r = await mustAct(m.api, o.id, 'uncollected', 'READY_FOR_PICKUP')
  assert.equal(r.status, 'UNCOLLECTED')
  assert.equal(r.readyAt, readyAt)
  assert.notEqual(r.uncollectedAt, null)
  assert.ok(Date.parse(r.uncollectedAt) >= Date.parse(readyAt))
  expectStateChanged(await act(m.api, o.id, 'uncollected', 'UNCOLLECTED'), 'UNCOLLECTED', '未取後再標記')
  const view = await studentOrder(stu, o.id)
  assert.deepEqual([view.readyAt, view.uncollectedAt], [r.readyAt, r.uncollectedAt])
})

test('學生只列自己的訂單，新到舊，每頁 20 筆；別人的、不存在的、格式錯誤的編號回 404', ['TC-021-01'], async () => {
  const m = await merchant({ products: [{ name: '便當', unitPrice: 90, available: 100 }] })
  const s1 = await student('list1')
  const s2 = await student('list2')
  const p = m.p('便當')
  const mine = []
  for (let i = 0; i < 21; i++) mine.push((await order(s1, m.id, [line(p)])).id)
  const theirs = await order(s2, m.id, [line(p)])

  assert.deepEqual((await s1.get('/orders')).body.map((o) => o.id), [...mine].reverse().slice(0, 20))
  assert.deepEqual((await s1.get('/orders?page=2')).body.map((o) => o.id), [mine[0]])
  assert.deepEqual((await s1.get('/orders?page=3')).body, [])
  assert.deepEqual((await s2.get('/orders')).body.map((o) => o.id), [theirs.id])
  for (const bad of ['0', 'abc', '-1']) assert.equal((await s1.get(`/orders?page=${bad}`)).status, 400, `page=${bad}`)
  for (const id of [String(theirs.id), '999999999999', 'abc', '0', '-1', '1.5']) {
    assert.equal((await s1.get(`/orders/${id}`)).status, 404, `GET /orders/${id}`)
  }
  assert.equal((await studentCancel(s1, theirs.id, 'PENDING_ACCEPTANCE')).status, 404)
  assert.equal((await studentOrder(s2, theirs.id)).status, 'PENDING_ACCEPTANCE')
})

test('商家清單只含所屬訂單、新到舊、預設三個進行中狀態、可多選篩選、不認得的狀態 400；跨商家操作 404 且訂單不變', ['TC-021-02'], async () => {
  const A = await merchant({ products: [{ name: 'A 便當', unitPrice: 90, available: 100 }] })
  const B = await merchant({ products: [{ name: 'B 便當', unitPrice: 90, available: 100 }] })
  const stu = await student()
  const ids = {}
  for (const s of STATUSES) {
    const o = await order(stu, A.id, [line(A.p('A 便當'))])
    await driveTo(s, o, stu, A.api)
    ids[s] = o.id
  }
  const ob = await order(stu, B.id, [line(B.p('B 便當'))])
  const list = async (q) => {
    const r = await A.api.get(`/merchant/orders${q}`)
    assert.equal(r.status, 200, `${q}：${r.text}`)
    return r.body.map((o) => o.id)
  }
  assert.deepEqual(await list(''), [ids.READY_FOR_PICKUP, ids.PREPARING, ids.PENDING_ACCEPTANCE].sort((x, y) => y - x))
  assert.deepEqual((await list('?status=COMPLETED&status=CANCELLED')).sort(), [ids.COMPLETED, ids.CANCELLED].sort())
  assert.deepEqual((await list('?status=COMPLETED,UNCOLLECTED')).sort(), [ids.COMPLETED, ids.UNCOLLECTED].sort())
  const everything = await list(`?${STATUSES.map((s) => `status=${s}`).join('&')}`)
  assert.equal(everything.length, 6)
  assert.ok(!everything.includes(ob.id))
  assert.deepEqual([...everything].sort((x, y) => y - x), everything, '新到舊')
  assert.equal((await A.api.get('/merchant/orders?status=BOGUS')).status, 400)
  for (const action of MERCHANT_ACTIONS) {
    assert.equal((await act(A.api, ob.id, action, 'PENDING_ACCEPTANCE', extraFor(action, ob))).status, 404, `A 對 B 的訂單 ${action}`)
  }
  assert.equal((await studentOrder(stu, ob.id)).status, 'PENDING_ACCEPTANCE')
  assert.deepEqual((await merchantOrders(B.api)).map((o) => o.id), [ob.id])
})

test('學生送單後商家第一次查詢就看到新訂單；商家接單後學生第一次查詢就看到製作中（量測伺服器端的延遲）', ['TC-023-02'], async (t) => {
  const { m, stu, p } = await setup()
  const o = await order(stu, m.id, [line(p)])
  const t0 = Date.now()
  const seen = await merchantOrders(m.api, ['PENDING_ACCEPTANCE'])
  const toMerchant = Date.now() - t0
  assert.ok(seen.some((x) => x.id === o.id), '送單回應後，商家查詢應立即看到')
  await mustAct(m.api, o.id, 'accept', 'PENDING_ACCEPTANCE')
  const t1 = Date.now()
  const mine = await studentOrder(stu, o.id)
  const toStudent = Date.now() - t1
  assert.equal(mine.status, 'PREPARING', '接單回應後，學生查詢應立即看到製作中')
  assert.ok(toMerchant < 10_000 && toStudent < 10_000)
  t.note('TC-023-02', `送單回應後商家一次查詢 ${toMerchant} ms；接單回應後學生一次查詢 ${toStudent} ms（不含頁面每 5 秒的輪詢間隔）`)
})
