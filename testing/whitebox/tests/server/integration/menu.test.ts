import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Harness } from '../../../support/server/harness'
import { account, available, insertMerchant, line, orderCount, stocks, submit, uid, world, type Who } from '../../../support/server/seed'

// I：商家資料、接單開關、商品（FR-004、FR-005、FR-007、FR-009）。驗證回應之外，也直接讀資料表確認寫入值。

let h: Harness
let admin: Who
beforeAll(async () => {
  h = await Harness.start()
  admin = await account(h, 'ADMIN')
})
afterAll(async () => {
  await h?.close()
})

const merchantRow = async (id: number) => (await h.sql('SELECT * FROM merchants WHERE id = $1', [id]))[0]
const productRow = async (id: number) => (await h.sql('SELECT * FROM products WHERE id = $1', [id]))[0]
const createMerchant = (body: unknown) => h.post('/admin/merchants', body, admin.cookie)

describe('TC-004-01 建立商家後資料正確，預設暫停接單', () => {
  it('讀回與輸入相同（前後空白去除）；接單開關為暫停；公開列表與菜單也一致', async () => {
    const name = `一餐${uid()}`.slice(0, 30)
    const r = await createMerchant({ name: `  ${name} `, location: ' 第一餐廳 1F ', pickupInstructions: '到櫃台報取餐碼' })
    expect(r.status).toBe(201)
    expect(Object.keys(r.body)).toEqual(['merchantId'])
    const id = r.body.merchantId
    expect(await merchantRow(id)).toMatchObject({ name, location: '第一餐廳 1F', pickup_instructions: '到櫃台報取餐碼', accepting: false })
    const list = await h.get('/merchants')
    expect(list.body.find((m: { id: number }) => m.id === id)).toEqual({ id, name, location: '第一餐廳 1F', accepting: false })
    const menu = await h.get(`/merchants/${id}/menu`)
    expect(menu.body).toEqual({ id, name, location: '第一餐廳 1F', pickupInstructions: '到櫃台報取餐碼', accepting: false, products: [] })
  })

  it.each([{}, { location: '', pickupInstructions: '   ' }, { location: null, pickupInstructions: null }])(
    '選填欄位 %j 存成 null',
    async (optional) => {
      const r = await createMerchant({ name: `店${uid()}`, ...optional })
      expect(r.status).toBe(201)
      expect(await merchantRow(r.body.merchantId)).toMatchObject({ location: null, pickup_instructions: null, accepting: false })
    },
  )

  it('請求本文帶 accepting: true 也一樣是暫停接單', async () => {
    const r = await createMerchant({ name: `店${uid()}`, accepting: true })
    expect((await merchantRow(r.body.merchantId)).accepting).toBe(false)
  })
})

describe('TC-004-02 商家名稱、位置、取餐說明的長度限制（以字元計）', () => {
  const emoji30 = '🍱'.repeat(30) // 30 個字元、60 個 UTF-16 單位

  it.each([
    [{ name: '' }, 400],
    [{ name: '   ' }, 400],
    [{ name: 123 }, 400],
    [{ name: emoji30 }, 201],
    [{ name: '名'.repeat(30) }, 201],
    [{ name: '名'.repeat(31) }, 400],
    [{ name: 'n', location: '位'.repeat(100) }, 201],
    [{ name: 'n', location: '位'.repeat(101) }, 400],
    [{ name: 'n', pickupInstructions: '說'.repeat(100) }, 201],
    [{ name: 'n', pickupInstructions: '說'.repeat(101) }, 400],
    [{ name: 'n', location: 5 }, 400],
  ])('%j → %i', async (body, status) => {
    const before = await h.sql('SELECT count(*)::int AS c FROM merchants')
    const r = await createMerchant(body)
    expect(r.status).toBe(status)
    if (status === 400) {
      expect(r.body.code).toBe('VALIDATION_ERROR')
      expect(await h.sql('SELECT count(*)::int AS c FROM merchants')).toEqual(before)
    }
  })

  it('資料庫 CHECK 與服務一致：直接寫入 31 字名稱、101 字位置都失敗', async () => {
    await expect(h.sql('INSERT INTO merchants (name) VALUES ($1)', ['名'.repeat(31)])).rejects.toMatchObject({ code: '23514' })
    await expect(h.sql("INSERT INTO merchants (name, location) VALUES ('n', $1)", ['位'.repeat(101)])).rejects.toMatchObject({ code: '23514' })
    await expect(h.sql("INSERT INTO merchants (name) VALUES ('')")).rejects.toMatchObject({ code: '23514' })
  })
})

describe('TC-004-03 編輯商家資料', () => {
  it('PATCH 只更新提供的欄位，回傳完整資料；位置給空字串存成 null', async () => {
    const m = await insertMerchant(h, { location: '舊位置', pickupInstructions: '舊說明', accepting: true })
    const r = await h.patch(`/admin/merchants/${m.id}`, { name: '新名稱' }, admin.cookie)
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ id: m.id, name: '新名稱', location: '舊位置', pickupInstructions: '舊說明', accepting: true })
    await h.patch(`/admin/merchants/${m.id}`, { location: '' }, admin.cookie)
    expect(await merchantRow(m.id)).toMatchObject({ name: '新名稱', location: null, pickup_instructions: '舊說明', accepting: true })
  })

  it.each([{}, { accepting: false }, { name: '' }, { name: '名'.repeat(31) }, { location: '位'.repeat(101) }, { pickupInstructions: 1 }])(
    '不合法的 PATCH %j：400，資料不變',
    async (body) => {
      const m = await insertMerchant(h, { location: '原位置' })
      const before = await merchantRow(m.id)
      const r = await h.patch(`/admin/merchants/${m.id}`, body, admin.cookie)
      expect(r.status).toBe(400)
      expect(await merchantRow(m.id)).toEqual(before)
    },
  )

  it.each(['987654321', '0', 'abc', '1.5', '-1'])('商家編號 %s：404', async (id) => {
    expect((await h.patch(`/admin/merchants/${id}`, { name: 'x' }, admin.cookie)).status).toBe(404)
  })
})

describe('TC-005-01 暫停接單時送單被拒', () => {
  it('切換接單開關：回應與公開列表都反映新設定；非布林值 400', async () => {
    const w = await world(h)
    const off = await h.patch('/merchant/accepting', { accepting: false }, w.merchant.cookie)
    expect(off.status).toBe(200)
    expect(off.body.accepting).toBe(false)
    const list = await h.get('/merchants')
    expect(list.body.find((m: { id: number }) => m.id === w.merchantId).accepting).toBe(false)
    for (const accepting of ['true', 1, null, undefined]) {
      expect((await h.patch('/merchant/accepting', { accepting }, w.merchant.cookie)).status).toBe(400)
    }
    expect((await merchantRow(w.merchantId)).accepting).toBe(false)
  })

  it('暫停時送單：409 MERCHANT_NOT_ACCEPTING（沒有 details），所有商品可用量與訂單數不變', async () => {
    const w = await world(h, { accepting: false })
    const before = await stocks(h, w.products)
    const r = await submit(h, w.student.cookie, w.merchantId, w.products.map((p) => line(p, 1)))
    expect(r.status).toBe(409)
    expect(r.body).toEqual({ code: 'MERCHANT_NOT_ACCEPTING', message: '商家目前不接單' })
    expect(await stocks(h, w.products)).toEqual(before)
    expect(await orderCount(h, { merchantId: w.merchantId })).toBe(0)
  })

  it('不存在的商家也回 MERCHANT_NOT_ACCEPTING', async () => {
    const w = await world(h)
    const r = await submit(h, w.student.cookie, 987654321, [line(w.products[0], 1)])
    expect(r.status).toBe(409)
    expect(r.body.code).toBe('MERCHANT_NOT_ACCEPTING')
  })

  it('同一商家：新建被拒 → 開啟成立 → 暫停被拒 → 重新開啟成立，每一步核對訂單數與可用量', async () => {
    const created = await createMerchant({ name: `流程${uid()}` })
    const id = created.body.merchantId
    const owner = await account(h, 'MERCHANT', id)
    const student = await account(h, 'STUDENT')
    const p = (await h.post('/merchant/products', { name: '便當', unitPrice: 70, available: 5 }, owner.cookie)).body
    const product = { id: p.id, name: p.name, unitPrice: p.unitPrice }
    const step = async (expected: number, orders: number, stock: number) => {
      const r = await submit(h, student.cookie, id, [line(product, 1)])
      expect(r.status).toBe(expected)
      expect(await orderCount(h, { merchantId: id })).toBe(orders)
      expect(await available(h, product.id)).toBe(stock)
    }
    await step(409, 0, 5)
    await h.patch('/merchant/accepting', { accepting: true }, owner.cookie)
    await step(201, 1, 4)
    await h.patch('/merchant/accepting', { accepting: false }, owner.cookie)
    await step(409, 1, 4)
    await h.patch('/merchant/accepting', { accepting: true }, owner.cookie)
    await step(201, 2, 3)
  })
})

describe('TC-007-01 商品單價邊界值', () => {
  it.each([
    [1, 201],
    [9999, 201],
    [0, 400],
    [-1, 400],
    [10000, 400],
    [1.5, 400],
    ['50', 400],
    [null, 400],
  ])('單價 %j → %i', async (unitPrice, status) => {
    const w = await world(h)
    const r = await h.post('/merchant/products', { name: `價${uid()}`, unitPrice, available: 1 }, w.merchant.cookie)
    expect(r.status).toBe(status)
    if (status === 201) expect((await productRow(r.body.id)).unit_price).toBe(unitPrice)
  })

  it('修改成 0、10000、1.5 也被拒，單價不變；資料庫 CHECK 擋 0 與 10000', async () => {
    const w = await world(h)
    const p = w.products[0]
    for (const unitPrice of [0, 10000, 1.5]) {
      expect((await h.patch(`/merchant/products/${p.id}`, { unitPrice }, w.merchant.cookie)).status).toBe(400)
    }
    expect((await productRow(p.id)).unit_price).toBe(p.unitPrice)
    for (const price of [0, 10000]) {
      await expect(h.sql('UPDATE products SET unit_price = $2 WHERE id = $1', [p.id, price])).rejects.toMatchObject({ code: '23514' })
    }
  })
})

describe('TC-007-02 商品名稱長度邊界值', () => {
  it.each([
    ['', 400],
    ['   ', 400],
    ['名'.repeat(50), 201],
    ['🍙'.repeat(50), 201],
    ['名'.repeat(51), 400],
  ])('名稱 %j → %i', async (name, status) => {
    const w = await world(h)
    const r = await h.post('/merchant/products', { name, unitPrice: 10, available: 1 }, w.merchant.cookie)
    expect(r.status).toBe(status)
    if (status === 201) expect((await productRow(r.body.id)).name).toBe(name)
  })
})

describe('TC-007-03 下架商品不在學生菜單，舊購物車送單被拒', () => {
  it('listed 預設 true；下架後不在公開菜單，但仍在商家自己的清單', async () => {
    const w = await world(h)
    const created = await h.post('/merchant/products', { name: '新品', unitPrice: 30, available: 3 }, w.merchant.cookie)
    expect(created.body.listed).toBe(true)
    await h.patch(`/merchant/products/${created.body.id}`, { listed: false }, w.merchant.cookie)
    const menu = await h.get(`/merchants/${w.merchantId}/menu`)
    expect(menu.body.products.map((p: { id: number }) => p.id)).not.toContain(created.body.id)
    expect(Object.keys(menu.body.products[0]).sort()).toEqual(['available', 'id', 'name', 'unitPrice'])
    const own = await h.get('/merchant/products', w.merchant.cookie)
    expect(own.body.find((p: { id: number }) => p.id === created.body.id)).toMatchObject({ listed: false, available: 3 })
  })

  it.each(['下架', '其他商家', '不存在'])('購物車含「%s」的商品：409 PRODUCT_UNAVAILABLE 只列該商品，所有可用量不變', async (kind) => {
    const w = await world(h)
    const other = await world(h)
    const [ok, target] = w.products
    let bad = line(target, 1)
    if (kind === '下架') await h.sql('UPDATE products SET listed = false WHERE id = $1', [target.id])
    if (kind === '其他商家') bad = line(other.products[0], 1)
    if (kind === '不存在') bad = { ...line(target, 1), productId: 987654321 }
    const before = [...(await stocks(h, w.products)), ...(await stocks(h, other.products))]
    const r = await submit(h, w.student.cookie, w.merchantId, [line(ok, 2), bad])
    expect(r.status).toBe(409)
    expect(r.body).toEqual({ code: 'PRODUCT_UNAVAILABLE', message: '商品已下架或不存在', details: [{ productId: bad.productId }] })
    expect([...(await stocks(h, w.products)), ...(await stocks(h, other.products))]).toEqual(before)
    expect(await orderCount(h, { studentId: w.student.accountId })).toBe(0)
  })
})

describe('TC-007-05 編輯商品', () => {
  it('只更新提供的欄位，回傳完整商品', async () => {
    const w = await world(h)
    const p = w.products[0]
    const r = await h.patch(`/merchant/products/${p.id}`, { name: '新名' }, w.merchant.cookie)
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ id: p.id, name: '新名', unitPrice: p.unitPrice, listed: true, available: 10 })
    await h.patch(`/merchant/products/${p.id}`, { available: 3, listed: false }, w.merchant.cookie)
    expect(await productRow(p.id)).toMatchObject({ name: '新名', unit_price: p.unitPrice, available: 3, listed: false })
  })

  it.each([{}, { foo: 1 }, { listed: 'false' }, { listed: 1 }, { name: '' }, { available: -1 }])('不合法 %j：400，商品不變', async (body) => {
    const w = await world(h)
    const p = w.products[0]
    const before = await productRow(p.id)
    expect((await h.patch(`/merchant/products/${p.id}`, body, w.merchant.cookie)).status).toBe(400)
    expect(await productRow(p.id)).toEqual(before)
  })
})

describe('TC-009-01 可用量輸入範圍 0～9,999', () => {
  it.each([
    [0, 201],
    [9999, 201],
    [-1, 400],
    [10000, 400],
    [1.5, 400],
    ['5', 400],
  ])('新增時可用量 %j → %i', async (avail, status) => {
    const w = await world(h)
    const r = await h.post('/merchant/products', { name: `量${uid()}`, unitPrice: 10, available: avail }, w.merchant.cookie)
    expect(r.status).toBe(status)
    if (status === 201) expect((await productRow(r.body.id)).available).toBe(avail)
  })

  it('修改成 10000 被拒；改成 9999 可以', async () => {
    const w = await world(h)
    const p = w.products[0]
    expect((await h.patch(`/merchant/products/${p.id}`, { available: 10000 }, w.merchant.cookie)).status).toBe(400)
    expect(await available(h, p.id)).toBe(10)
    expect((await h.patch(`/merchant/products/${p.id}`, { available: 9999 }, w.merchant.cookie)).status).toBe(200)
  })

  it('資料庫 CHECK：擋下負數（含扣到負數），但允許超過 9,999（加回時需要）', async () => {
    const w = await world(h)
    const p = w.products[0]
    await expect(h.sql('UPDATE products SET available = -1 WHERE id = $1', [p.id])).rejects.toMatchObject({ code: '23514' })
    await expect(h.sql('UPDATE products SET available = available - 11 WHERE id = $1', [p.id])).rejects.toMatchObject({ code: '23514' })
    await expect(
      h.sql("INSERT INTO products (merchant_id, name, unit_price, available) VALUES ($1, 'neg', 1, -5)", [w.merchantId]),
    ).rejects.toMatchObject({ code: '23514' })
    await h.sql('UPDATE products SET available = 10000 WHERE id = $1', [p.id])
    expect(await available(h, p.id)).toBe(10000)
  })
})

describe('TC-009-04 可用量 0 仍維持上架', () => {
  it('以可用量 0 建立：上架，且出現在學生菜單（available 0）', async () => {
    const w = await world(h)
    const r = await h.post('/merchant/products', { name: '售完品', unitPrice: 10, available: 0 }, w.merchant.cookie)
    expect(r.body).toMatchObject({ listed: true, available: 0 })
    const menu = await h.get(`/merchants/${w.merchantId}/menu`)
    expect(menu.body.products.find((p: { id: number }) => p.id === r.body.id)).toMatchObject({ available: 0 })
  })

  it('送單扣到 0 之後：商品仍為上架、仍在學生菜單與商家清單', async () => {
    const w = await world(h, { products: [{ name: '最後一份', unitPrice: 50, available: 1 }] })
    const p = w.products[0]
    expect((await submit(h, w.student.cookie, w.merchantId, [line(p, 1)])).status).toBe(201)
    expect(await productRow(p.id)).toMatchObject({ available: 0, listed: true })
    const menu = await h.get(`/merchants/${w.merchantId}/menu`)
    expect(menu.body.products).toEqual([{ id: p.id, name: p.name, unitPrice: 50, available: 0 }])
    const own = await h.get('/merchant/products', w.merchant.cookie)
    expect(own.body[0]).toMatchObject({ listed: true, available: 0 })
  })
})
