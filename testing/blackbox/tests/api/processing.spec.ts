import { expect, tc, test } from '../../lib/fixtures'
import type { Api, Res } from '../../lib/http'
import {
  act,
  driveTo,
  line,
  merchantOrders,
  mustAct,
  order,
  otherCode,
  stockOf,
  studentCancel,
  studentOrder,
} from '../../lib/orders'
import { ITEM_KEYS, MERCHANT_ACTIONS, MERCHANT_VIEW_KEYS, STATUSES, TERMINAL, TIME_FIELDS, TIME_OF, TRANSITIONS } from '../../lib/model'
import type { MerchantOrder, Status, StudentOrder, TimeField } from '../../lib/model'
import type { MerchantFx, Sys } from '../../lib/sys'

function expectStateChanged(r: Res, current: Status, label = ''): void {
  expect(r.status, `${label} ${r.text}`).toBe(409)
  expect(r.body?.code, label).toBe('ORDER_STATE_CHANGED')
  expect(r.body?.message, label).toBe('訂單狀態已改變')
  expect(r.body?.details, label).toEqual({ status: current })
}

async function setup(sys: Sys, available = 100): Promise<{ m: MerchantFx; stu: Awaited<ReturnType<Sys['student']>> }> {
  const m = await sys.merchant({ products: [{ name: '便當', unitPrice: 90, available }] })
  const stu = await sys.student()
  return { m, stu }
}

const extraFor = (action: string, o: StudentOrder) =>
  action === 'reject' || action === 'cancel' ? { reason: '測試原因' } : action === 'complete' ? { pickupCode: o.pickupCode } : {}

function call(role: 'STUDENT' | 'MERCHANT', action: string, o: StudentOrder, expected: Status, stu: Api, m: Api): Promise<Res> {
  return role === 'STUDENT' ? studentCancel(stu, o.id, expected) : act(m, o.id, action, expected, extraFor(action, o))
}

test('待商家確認 → 製作中 → 可取餐 → 已完成：每一步都成功，各轉換時間只寫一次，其他為 null', tc('TC-016-01'), async ({ sys }) => {
  const { m, stu } = await setup(sys)
  const o = await order(stu, m.id, [line(m.p('便當'))])
  const steps: Array<[string, Status, Record<string, unknown>]> = [
    ['accept', 'PENDING_ACCEPTANCE', {}],
    ['ready', 'PREPARING', {}],
    ['complete', 'READY_FOR_PICKUP', { pickupCode: o.pickupCode }],
  ]
  const expectTimes = (x: MerchantOrder, set: Status[], prev: Partial<MerchantOrder>) => {
    for (const f of TIME_FIELDS) {
      const should = set.some((s) => TIME_OF[s] === f)
      if (should) {
        expect(x[f], f).not.toBeNull()
        if (prev[f]) expect(x[f], `${f} 不應被覆寫`).toBe(prev[f])
      } else expect(x[f], f).toBeNull()
    }
  }
  expect(o.status).toBe('PENDING_ACCEPTANCE')
  expectTimes(o, ['PENDING_ACCEPTANCE'], {})
  const reached: Status[] = ['PENDING_ACCEPTANCE']
  let prev: MerchantOrder = o
  for (const [action, from, extra] of steps) {
    const next = await mustAct(m.api, o.id, action, from, extra)
    reached.push(next.status)
    expectTimes(next, reached, prev)
    expect(Date.parse(next[TIME_OF[next.status]] as string)).toBeGreaterThanOrEqual(Date.parse(prev[TIME_OF[prev.status]] as string))
    prev = next
  }
  expect(prev.status).toBe('COMPLETED')
  const view = await studentOrder(stu, o.id)
  for (const f of TIME_FIELDS) expect(view[f], f).toBe(prev[f])
})

test('學生取消、拒單、商家取消寫入取消時間，標記未取寫入未取時間；其他時間欄位不變', tc('TC-016-01'), async ({ sys }) => {
  const { m, stu } = await setup(sys)
  const cases: Array<['STUDENT' | 'MERCHANT', string, Status, TimeField]> = [
    ['STUDENT', 'cancel', 'PENDING_ACCEPTANCE', 'cancelledAt'],
    ['MERCHANT', 'reject', 'PENDING_ACCEPTANCE', 'cancelledAt'],
    ['MERCHANT', 'cancel', 'PREPARING', 'cancelledAt'],
    ['MERCHANT', 'cancel', 'READY_FOR_PICKUP', 'cancelledAt'],
    ['MERCHANT', 'uncollected', 'READY_FOR_PICKUP', 'uncollectedAt'],
  ]
  for (const [role, action, from, field] of cases) {
    const label = `${role} 在 ${from} 做 ${action}`
    const o = await order(stu, m.id, [line(m.p('便當'))])
    await driveTo(from, o, stu, m.api)
    const before = await studentOrder(stu, o.id)
    expect(before[field], label).toBeNull()
    const r = await call(role, action, o, from, stu, m.api)
    expect(r.status, `${label}：${r.text}`).toBe(200)
    const after = await studentOrder(stu, o.id)
    expect(after[field], `${label}：${field}`).not.toBeNull()
    expect(r.body[field], label).toBe(after[field])
    // 不早於上一次轉換，且是伺服器現在的時間（同一台機器上的容器，留 1 分鐘誤差）
    const at = Date.parse(after[field] as string)
    expect(at, label).toBeGreaterThanOrEqual(Date.parse(before[TIME_OF[from]] as string))
    expect(Math.abs(at - Date.now()), label).toBeLessThan(60_000)
    for (const f of TIME_FIELDS.filter((x) => x !== field)) expect(after[f], `${label}：${f} 不變`).toBe(before[f])
  }
})

test('列舉「狀態 × 動作 × 角色」：狀態表以外的組合全部 409 且狀態不變；表上的轉換都成功；管理員一律 403', tc('TC-016-02', 'TC-017-01', 'TC-020-01'), async ({ sys }) => {
  const { m, stu } = await setup(sys)
  const admin = await sys.admin()
  const p = m.p('便當')
  const combos: Array<{ role: 'STUDENT' | 'MERCHANT'; action: string }> = [
    { role: 'STUDENT', action: 'cancel' },
    ...MERCHANT_ACTIONS.map((action) => ({ role: 'MERCHANT' as const, action })),
  ]
  const wrong: string[] = []
  for (const s of STATUSES) {
    const o = await order(stu, m.id, [line(p)])
    await driveTo(s, o, stu, m.api)
    for (const { role, action } of combos) {
      if (TRANSITIONS.some((t) => t.role === role && t.action === action && t.from === s)) continue
      const r = await call(role, action, o, s, stu, m.api)
      if (r.status !== 409 || r.body?.code !== 'ORDER_STATE_CHANGED' || r.body?.details?.status !== s) {
        wrong.push(`${s} 上 ${role} ${action} 應 409，得到 ${r.status} ${r.text}`)
      }
    }
    // 管理員不能做任何轉換
    for (const action of MERCHANT_ACTIONS) {
      const r = await act(admin, o.id, action, s, extraFor(action, o))
      if (r.status !== 403) wrong.push(`${s} 上 ADMIN ${action} 應 403，得到 ${r.status}`)
    }
    if ((await studentCancel(admin, o.id, s)).status !== 403) wrong.push(`${s} 上 ADMIN 取消應 403`)
    const after = await studentOrder(stu, o.id)
    if (after.status !== s) wrong.push(`${s} 經過被拒的操作後變成 ${after.status}`)
  }
  for (const t of TRANSITIONS) {
    const o = await order(stu, m.id, [line(p)])
    await driveTo(t.from, o, stu, m.api)
    const r = await call(t.role, t.action, o, t.from, stu, m.api)
    if (r.status !== 200 || r.body?.status !== t.to) wrong.push(`${t.from} 上 ${t.role} ${t.action} 應 200 → ${t.to}，得到 ${r.status} ${r.text}`)
  }
  expect(wrong).toEqual([])
  // 終止狀態不再改變：上面已逐一確認，這裡再列出覆蓋到的終止狀態
  expect(TERMINAL.every((s) => STATUSES.includes(s))).toBe(true)
})

/** 同時送出兩個請求；flip 為 true 時先送第二個（每回合輪流，讓雙方都有機會先到） */
async function race(a: () => Promise<Res>, b: () => Promise<Res>, flip: boolean): Promise<[Res, Res]> {
  if (flip) {
    const pb = b()
    const pa = a()
    return [await pa, await pb]
  }
  const pa = a()
  const pb = b()
  return [await pa, await pb]
}

test('商家接單與學生取消同時送出（8 回合，輪流先送）：只有一方成功，最終狀態、409 附的狀態與可用量都和成功的一方一致', tc('TC-016-03', 'TC-018-02'), async ({ sys }) => {
  const { m, stu } = await setup(sys)
  const p = m.p('便當')
  const wins = { accept: 0, cancel: 0 }
  for (let round = 1; round <= 8; round++) {
    const o = await order(stu, m.id, [line(p, 2)])
    const before = (await stockOf(m.api))[p.id]
    const [ra, rc] = await race(
      () => act(m.api, o.id, 'accept', 'PENDING_ACCEPTANCE'),
      () => studentCancel(stu, o.id, 'PENDING_ACCEPTANCE'),
      round % 2 === 0,
    )
    expect([ra.status, rc.status].sort(), `第 ${round} 回合：${ra.text} / ${rc.text}`).toEqual([200, 409])
    const final = (await studentOrder(stu, o.id)).status
    const stock = (await stockOf(m.api))[p.id]
    if (ra.status === 200) {
      wins.accept++
      expect(final, `第 ${round} 回合接單成功`).toBe('PREPARING')
      expect(ra.body.status).toBe('PREPARING')
      expectStateChanged(rc, 'PREPARING', `第 ${round} 回合取消方`)
      expect(stock, '接單成功不加回').toBe(before)
    } else {
      wins.cancel++
      expect(final, `第 ${round} 回合取消成功`).toBe('CANCELLED')
      expect(rc.body.status).toBe('CANCELLED')
      expectStateChanged(ra, 'CANCELLED', `第 ${round} 回合接單方`)
      expect(stock, '取消成功只加回一次').toBe(before + 2)
    }
  }
  sys.note('TC-016-03', `接單與學生取消 8 回合：接單成功 ${wins.accept} 次、取消成功 ${wins.cancel} 次`)
  if (wins.accept === 0) sys.limit('TC-016-03', '接單與學生取消同時送出時，這次 8 回合都沒有出現「接單成功」的結果')
  if (wins.cancel === 0) sys.limit('TC-016-03', '接單與學生取消同時送出時，這次 8 回合都沒有出現「取消成功」的結果，沒有驗證到取消方勝出時的狀態與加回')
})

test('同一商家兩個分頁對製作中訂單同時備妥與取消（6 回合，輪流先送）：只有一方成功，結果一致且不加回', tc('TC-016-03'), async ({ sys }) => {
  const { m, stu } = await setup(sys)
  const p = m.p('便當')
  const wins = { ready: 0, cancel: 0 }
  for (let round = 1; round <= 6; round++) {
    const o = await order(stu, m.id, [line(p)])
    await driveTo('PREPARING', o, stu, m.api)
    const before = (await stockOf(m.api))[p.id]
    const [rr, rc] = await race(
      () => act(m.api, o.id, 'ready', 'PREPARING'),
      () => act(m.api, o.id, 'cancel', 'PREPARING', { reason: '同時取消' }),
      round % 2 === 0,
    )
    expect([rr.status, rc.status].sort(), `第 ${round} 回合`).toEqual([200, 409])
    const final = (await studentOrder(stu, o.id)).status
    if (rr.status === 200) {
      wins.ready++
      expect(final).toBe('READY_FOR_PICKUP')
      expectStateChanged(rc, 'READY_FOR_PICKUP')
    } else {
      wins.cancel++
      expect(final).toBe('CANCELLED')
      expectStateChanged(rr, 'CANCELLED')
    }
    expect((await stockOf(m.api))[p.id], '接單後的取消不加回').toBe(before)
  }
  sys.note('TC-016-03', `兩個分頁備妥與取消 6 回合：備妥成功 ${wins.ready} 次、取消成功 ${wins.cancel} 次`)
  if (wins.ready === 0 || wins.cancel === 0) {
    sys.limit('TC-016-03', `兩個分頁同時備妥與取消時，這次 6 回合都是同一方成功（備妥 ${wins.ready}、取消 ${wins.cancel}），沒有觀察到另一方勝出`)
  }
})

test('expectedStatus 與目前狀態不符時回 409 ORDER_STATE_CHANGED 並附目前狀態（即使轉換本身合法）', tc('TC-016-03'), async ({ sys }) => {
  const { m, stu } = await setup(sys)
  const o = await order(stu, m.id, [line(m.p('便當'))])
  await mustAct(m.api, o.id, 'accept', 'PENDING_ACCEPTANCE')
  expectStateChanged(await studentCancel(stu, o.id, 'PENDING_ACCEPTANCE'), 'PREPARING', '學生用舊畫面取消')
  expectStateChanged(await act(m.api, o.id, 'accept', 'PENDING_ACCEPTANCE'), 'PREPARING', '重送接單')
  expectStateChanged(await act(m.api, o.id, 'ready', 'READY_FOR_PICKUP'), 'PREPARING', '合法轉換但預期狀態錯')
  for (const bad of [{}, { expectedStatus: 'BOGUS' }]) {
    expect((await m.api.post(`/merchant/orders/${o.id}/ready`, bad)).status, JSON.stringify(bad)).toBe(400)
  }
  expect((await studentOrder(stu, o.id)).status).toBe('PREPARING')
})

test('學生取消製作中或可取餐的訂單回 409，訂單與可用量不變', tc('TC-017-01'), async ({ sys }) => {
  const { m, stu } = await setup(sys)
  const p = m.p('便當')
  for (const s of ['PREPARING', 'READY_FOR_PICKUP'] as Status[]) {
    const o = await order(stu, m.id, [line(p)])
    await driveTo(s, o, stu, m.api)
    const before = await stockOf(m.api)
    expectStateChanged(await studentCancel(stu, o.id, s), s, `學生取消${s}`)
    expect((await studentOrder(stu, o.id)).status).toBe(s)
    expect(await stockOf(m.api)).toEqual(before)
  }
})

test('拒單與商家取消：原因缺少、空白、101 字回 400；100 字（含全形）可以，讀回完整原因', tc('TC-017-02'), async ({ sys }) => {
  const { m, stu } = await setup(sys)
  const p = m.p('便當')
  const badReasons: Array<[string, Record<string, unknown>]> = [
    ['缺少原因', {}],
    ['空字串', { reason: '' }],
    ['只有空白', { reason: '   ' }],
    ['101 字', { reason: '因'.repeat(101) }],
    ['不是文字', { reason: 123 }],
  ]
  const cases: Array<[string, Status, string]> = [
    ['reject', 'PENDING_ACCEPTANCE', '退'.repeat(100)],
    ['cancel', 'PREPARING', '食材用完，抱歉！'.repeat(12).slice(0, 100)],
    ['cancel', 'READY_FOR_PICKUP', '店內設備故障'],
  ]
  for (const [action, s, reason] of cases) {
    const o = await order(stu, m.id, [line(p)])
    await driveTo(s, o, stu, m.api)
    for (const [label, body] of badReasons) {
      const r = await act(m.api, o.id, action, s, body)
      expect(r.status, `${action} ${label}：${r.text}`).toBe(400)
    }
    expect((await studentOrder(stu, o.id)).status, '400 之後狀態不變').toBe(s)
    expect([...reason].length).toBeLessThanOrEqual(100)
    const ok = await mustAct(m.api, o.id, action, s, { reason })
    expect(ok.status).toBe('CANCELLED')
    expect(ok.cancelReason).toBe(reason)
    expect((await studentOrder(stu, o.id)).cancelReason).toBe(reason)
    expect((await merchantOrders(m.api, ['CANCELLED'])).find((x) => x.id === o.id)?.cancelReason).toBe(reason)
  }
})

test('學生取消與商家拒單一張含兩種商品（雞腿飯 2＋3、紅茶 1）的訂單：兩種商品都正確扣減與加回，其他商品不變', tc('TC-018-01'), async ({ sys }) => {
  const m = await sys.merchant({
    products: [
      { name: '雞腿飯', unitPrice: 95, available: 20 },
      { name: '紅茶', unitPrice: 20, available: 20 },
      { name: '沒點的', unitPrice: 50, available: 7 },
    ],
  })
  const other = await sys.merchant({ products: [{ name: '別家', unitPrice: 50, available: 9 }] })
  const stu = await sys.student()
  const [chicken, tea, untouched] = [m.p('雞腿飯'), m.p('紅茶'), m.p('沒點的')]
  const initial = { [chicken.id]: 20, [tea.id]: 20, [untouched.id]: 7 }
  const lines = [line(chicken, 2, '不要辣'), line(chicken, 3), line(tea, 1, '微糖')]
  for (const how of ['student-cancel', 'merchant-reject'] as const) {
    const o = await order(stu, m.id, lines)
    expect(await stockOf(m.api), `${how}：送單後`).toEqual({ ...initial, [chicken.id]: 15, [tea.id]: 19 })
    if (how === 'student-cancel') expect((await studentCancel(stu, o.id, 'PENDING_ACCEPTANCE')).status).toBe(200)
    else await mustAct(m.api, o.id, 'reject', 'PENDING_ACCEPTANCE', { reason: '今天不做' })
    expect(await stockOf(m.api), `${how}：加回後`).toEqual(initial)
    expect((await stockOf(other.api))[other.p('別家').id]).toBe(9)
  }
})

test('重複取消：第二次 409，只加回一次；兩個取消同時送出、學生取消與商家拒單同時送出：一個 200、一個 409，只加回一次', tc('TC-018-02'), async ({ sys }) => {
  const { m, stu } = await setup(sys, 50)
  const p = m.p('便當')
  const o1 = await order(stu, m.id, [line(p, 2)])
  expect((await studentCancel(stu, o1.id, 'PENDING_ACCEPTANCE')).status).toBe(200)
  expectStateChanged(await studentCancel(stu, o1.id, 'PENDING_ACCEPTANCE'), 'CANCELLED', '第二次取消')
  expect((await stockOf(m.api))[p.id]).toBe(50)

  const o2 = await order(stu, m.id, [line(p, 2)])
  const both = await Promise.all([studentCancel(stu, o2.id, 'PENDING_ACCEPTANCE'), studentCancel(stu, o2.id, 'PENDING_ACCEPTANCE')])
  expect(both.map((r) => r.status).sort()).toEqual([200, 409])
  expect((await stockOf(m.api))[p.id]).toBe(50)

  const o3 = await order(stu, m.id, [line(p, 2)])
  const mixed = await Promise.all([
    studentCancel(stu, o3.id, 'PENDING_ACCEPTANCE'),
    act(m.api, o3.id, 'reject', 'PENDING_ACCEPTANCE', { reason: '同時拒單' }),
  ])
  expect(mixed.map((r) => r.status).sort()).toEqual([200, 409])
  expect((await studentOrder(stu, o3.id)).status).toBe('CANCELLED')
  expect((await stockOf(m.api))[p.id]).toBe(50)
})

test('從製作中、可取餐取消，以及完成、未取，可用量都不加回', tc('TC-018-03'), async ({ sys }) => {
  const { m, stu } = await setup(sys, 50)
  const p = m.p('便當')
  const run = async (label: string, finish: (o: StudentOrder) => Promise<void>) => {
    const o = await order(stu, m.id, [line(p, 2)])
    const before = (await stockOf(m.api))[p.id]
    await finish(o)
    expect((await stockOf(m.api))[p.id], label).toBe(before)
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

test('錯誤取餐碼回 422，狀態不變，回應不含任何取餐碼；正確取餐碼變成已完成', tc('TC-019-01', 'TC-N01-02'), async ({ sys }) => {
  const { m, stu } = await setup(sys)
  const o = await order(stu, m.id, [line(m.p('便當'))])
  await driveTo('READY_FOR_PICKUP', o, stu, m.api)
  const wrong = otherCode(o.pickupCode)
  const r = await act(m.api, o.id, 'complete', 'READY_FOR_PICKUP', { pickupCode: wrong })
  expect(r.status, r.text).toBe(422)
  expect(r.body.code).toBe('PICKUP_CODE_MISMATCH')
  expect(r.text).not.toContain(o.pickupCode)
  expect(r.text).not.toContain(wrong)
  expect((await studentOrder(stu, o.id)).status).toBe('READY_FOR_PICKUP')
  expect((await act(m.api, o.id, 'complete', 'READY_FOR_PICKUP', {})).status, '缺少取餐碼').toBe(400)
  const done = await mustAct(m.api, o.id, 'complete', 'READY_FOR_PICKUP', { pickupCode: o.pickupCode })
  expect(done.status).toBe('COMPLETED')
})

test('商家清單與每個操作的回應（含從製作中、可取餐取消）只有白名單欄位，沒有取餐碼與學生資料；學生的取餐碼是 4 位數字字串', tc('TC-019-02'), async ({ sys }) => {
  const { m, stu } = await setup(sys)
  const p = m.p('便當')
  const views: Array<[string, unknown]> = []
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
  const e = await mk()
  await driveTo('READY_FOR_PICKUP', e, stu, m.api)
  views.push(['可取餐取消', await mustAct(m.api, e.id, 'cancel', 'READY_FOR_PICKUP', { reason: '取消' })])
  for (const o of await merchantOrders(m.api)) views.push([`清單 #${o.id}`, o])
  for (const [label, v] of views) {
    const view = v as MerchantOrder
    expect(Object.keys(view).sort(), label).toEqual(MERCHANT_VIEW_KEYS)
    for (const it of view.items) expect(Object.keys(it).sort(), label).toEqual(ITEM_KEYS)
    // 欄位白名單已排除 pickupCode、studentId；再確認沒有任何值帶出學生的電子郵件
    expect(JSON.stringify(view), label).not.toContain(stu.email)
  }
  for (const o of [a, b, c, d, e]) {
    const mine = await studentOrder(stu, o.id)
    expect(typeof mine.pickupCode).toBe('string')
    expect(mine.pickupCode).toMatch(/^\d{4}$/)
    expect(mine.pickupCode).toBe(o.pickupCode)
  }
  const list = (await stu.get('/orders')).body as StudentOrder[]
  for (const o of list) expect(o.pickupCode).toMatch(/^\d{4}$/)
})

test('取餐碼一律是 4 位數字字串（40 張訂單抽查前導 0）', tc('TC-019-02'), async ({ sys }) => {
  const { m, stu } = await setup(sys, 100)
  const p = m.p('便當')
  const codes: string[] = []
  for (let i = 0; i < 40; i++) codes.push((await order(stu, m.id, [line(p)])).pickupCode)
  for (const c of codes) {
    expect(typeof c).toBe('string')
    expect(c).toMatch(/^\d{4}$/)
  }
  const leading = codes.filter((c) => c.startsWith('0'))
  if (leading.length === 0) sys.limit('TC-019-02', '這次 40 張訂單都沒有以 0 開頭的取餐碼，沒有觀察到前導 0 的格式')
  else sys.note('TC-019-02', `觀察到以 0 開頭的取餐碼：${leading.length} 個`)
})

test('只有可取餐的訂單可以標記未取，備妥時間與未取時間都保留', tc('TC-020-01'), async ({ sys }) => {
  const { m, stu } = await setup(sys)
  const p = m.p('便當')
  for (const s of ['PENDING_ACCEPTANCE', 'PREPARING'] as Status[]) {
    const o = await order(stu, m.id, [line(p)])
    await driveTo(s, o, stu, m.api)
    expectStateChanged(await act(m.api, o.id, 'uncollected', s), s, `${s} 標記未取`)
  }
  const o = await order(stu, m.id, [line(p)])
  await driveTo('READY_FOR_PICKUP', o, stu, m.api)
  const readyAt = (await studentOrder(stu, o.id)).readyAt
  const r = await mustAct(m.api, o.id, 'uncollected', 'READY_FOR_PICKUP')
  expect(r.status).toBe('UNCOLLECTED')
  expect(r.readyAt).toBe(readyAt)
  expect(r.uncollectedAt).not.toBeNull()
  expect(Date.parse(r.uncollectedAt as string)).toBeGreaterThanOrEqual(Date.parse(readyAt as string))
  expectStateChanged(await act(m.api, o.id, 'uncollected', 'UNCOLLECTED'), 'UNCOLLECTED', '未取後再標記')
  const view = await studentOrder(stu, o.id)
  expect([view.readyAt, view.uncollectedAt]).toEqual([r.readyAt, r.uncollectedAt])
})

test('學生只列自己的訂單，新到舊，每頁 20 筆；別人的、不存在的、格式錯誤的編號回 404', tc('TC-021-01'), async ({ sys }) => {
  const m = await sys.merchant({ products: [{ name: '便當', unitPrice: 90, available: 100 }] })
  const s1 = await sys.student('list1')
  const s2 = await sys.student('list2')
  const p = m.p('便當')
  const mine: number[] = []
  for (let i = 0; i < 21; i++) mine.push((await order(s1, m.id, [line(p)])).id)
  const theirs = await order(s2, m.id, [line(p)])

  const page1 = (await s1.get('/orders')).body as StudentOrder[]
  const page2 = (await s1.get('/orders?page=2')).body as StudentOrder[]
  const page3 = (await s1.get('/orders?page=3')).body as StudentOrder[]
  expect(page1.map((o) => o.id)).toEqual([...mine].reverse().slice(0, 20))
  expect(page2.map((o) => o.id)).toEqual([mine[0]])
  expect(page3).toEqual([])
  expect(((await s2.get('/orders')).body as StudentOrder[]).map((o) => o.id)).toEqual([theirs.id])
  for (const bad of ['0', 'abc', '-1']) expect((await s1.get(`/orders?page=${bad}`)).status, `page=${bad}`).toBe(400)

  for (const id of [String(theirs.id), '999999999999', 'abc', '0', '-1', '1.5']) {
    expect((await s1.get(`/orders/${id}`)).status, `GET /orders/${id}`).toBe(404)
  }
  expect((await studentCancel(s1, theirs.id, 'PENDING_ACCEPTANCE')).status).toBe(404)
  expect((await studentOrder(s2, theirs.id)).status).toBe('PENDING_ACCEPTANCE')
})

test('商家清單只含所屬訂單、新到舊、預設三個進行中狀態、可多選篩選、不認得的狀態 400；跨商家操作 404 且訂單不變', tc('TC-021-02'), async ({ sys }) => {
  const A = await sys.merchant({ products: [{ name: 'A 便當', unitPrice: 90, available: 100 }] })
  const B = await sys.merchant({ products: [{ name: 'B 便當', unitPrice: 90, available: 100 }] })
  const stu = await sys.student()
  const pa = A.p('A 便當')
  const ids: Partial<Record<Status, number>> = {}
  for (const s of STATUSES) {
    const o = await order(stu, A.id, [line(pa)])
    await driveTo(s, o, stu, A.api)
    ids[s] = o.id
  }
  const ob = await order(stu, B.id, [line(B.p('B 便當'))])
  const list = async (q: string) => {
    const r = await A.api.get(`/merchant/orders${q}`)
    expect(r.status, `${q}：${r.text}`).toBe(200)
    return (r.body as MerchantOrder[]).map((o) => o.id)
  }
  const def = await list('')
  expect(def).toEqual([ids.READY_FOR_PICKUP, ids.PREPARING, ids.PENDING_ACCEPTANCE].sort((x, y) => (y as number) - (x as number)))
  expect((await list('?status=COMPLETED&status=CANCELLED')).sort()).toEqual([ids.COMPLETED, ids.CANCELLED].sort())
  expect((await list('?status=COMPLETED,UNCOLLECTED')).sort()).toEqual([ids.COMPLETED, ids.UNCOLLECTED].sort())
  const everything = await list(`?${STATUSES.map((s) => `status=${s}`).join('&')}`)
  expect(everything).toHaveLength(6)
  expect(everything).not.toContain(ob.id)
  expect([...everything].sort((x, y) => y - x), '新到舊').toEqual(everything)
  expect((await A.api.get('/merchant/orders?status=BOGUS')).status).toBe(400)

  for (const action of MERCHANT_ACTIONS) {
    const r = await act(A.api, ob.id, action, 'PENDING_ACCEPTANCE', extraFor(action, ob))
    expect(r.status, `A 對 B 的訂單 ${action}`).toBe(404)
  }
  expect((await studentOrder(stu, ob.id)).status).toBe('PENDING_ACCEPTANCE')
  expect((await merchantOrders(B.api)).map((o) => o.id)).toEqual([ob.id])
})
