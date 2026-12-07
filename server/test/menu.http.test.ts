import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { SessionStore } from '../src/identity/session.store'
import { Db } from '../src/shared/db'
import { createSessionCookie, insertMerchant, resetIdentityTables } from './helpers'

describe('Menu HTTP（商家、商品、公開菜單）', () => {
  let app: INestApplication
  let server: ReturnType<INestApplication['getHttpServer']>
  let db: Db
  let sessions: SessionStore
  let admin: string
  let student: string
  let idA: number
  let idB: number
  let a: string
  let b: string

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile()
    app = mod.createNestApplication()
    await app.init()
    server = app.getHttpServer()
    db = app.get(Db)
    sessions = app.get(SessionStore)
  })
  afterAll(async () => {
    await app.close()
  })
  beforeEach(async () => {
    await resetIdentityTables(db)
    idA = await insertMerchant(db, '商家A')
    idB = await insertMerchant(db, '商家B')
    admin = await createSessionCookie(db, sessions, { email: 'admin@example.com', role: 'ADMIN' })
    student = await createSessionCookie(db, sessions, { email: 's@example.com', role: 'STUDENT' })
    a = await createSessionCookie(db, sessions, { email: 'a@example.com', role: 'MERCHANT', merchantId: idA })
    b = await createSessionCookie(db, sessions, { email: 'b@example.com', role: 'MERCHANT', merchantId: idB })
  })

  const send = (method: 'post' | 'patch', url: string, cookie?: string, body: unknown = {}) => {
    const r = request(server)[method](url).set('Content-Type', 'application/json')
    if (cookie) r.set('Cookie', cookie)
    return r.send(JSON.stringify(body))
  }
  const get = (url: string, cookie?: string) => {
    const r = request(server).get(url)
    if (cookie) r.set('Cookie', cookie)
    return r
  }
  const product = (over: Record<string, unknown> = {}) => ({ name: '雞腿飯', unitPrice: 80, available: 10, ...over })
  const addProduct = (cookie: string, over: Record<string, unknown> = {}) =>
    send('post', '/merchant/products', cookie, product(over))

  describe('FR-002 歸屬', () => {
    it('A 讀自身資料、切換接單、列商品，B 不受影響', async () => {
      expect((await get('/merchant/me', a)).body).toMatchObject({ id: idA, name: '商家A', accepting: false })
      expect((await send('patch', '/merchant/accepting', a, { accepting: true })).body.accepting).toBe(true)
      await addProduct(a)
      expect((await get('/merchant/me', b)).body).toMatchObject({ id: idB, accepting: false })
      expect((await get('/merchant/products', a)).body).toHaveLength(1)
      expect((await get('/merchant/products', b)).body).toHaveLength(0)
    })

    it('A 新增的商品歸 A，夾帶 B 的 merchantId 無效', async () => {
      const res = await addProduct(a, { merchantId: idB })
      expect(res.status).toBe(201)
      const { rows } = await db.query('SELECT merchant_id FROM products WHERE id = $1', [res.body.id])
      expect(Number(rows[0].merchant_id)).toBe(idA)
      expect((await get('/merchant/products', b)).body).toHaveLength(0)
    })

    it('更新 A 的商品不影響 A 的其他商品；A 改 B 的商品得 404', async () => {
      const p1 = (await addProduct(a, { name: '甲' })).body
      const p2 = (await addProduct(a, { name: '乙' })).body
      const pb = (await addProduct(b, { name: '丙' })).body
      const upd = await send('patch', `/merchant/products/${p1.id}`, a, { unitPrice: 90 })
      expect(upd.status).toBe(200)
      expect(upd.body.unitPrice).toBe(90)
      expect((await get('/merchant/products', a)).body.find((p: any) => p.id === p2.id)).toMatchObject({
        name: '乙',
        unitPrice: 80,
      })
      expect((await send('patch', `/merchant/products/${pb.id}`, a, { unitPrice: 1 })).status).toBe(404)
      expect((await get('/merchant/products', b)).body[0].unitPrice).toBe(80)
    })

    it('角色與登入檢查', async () => {
      expect((await send('post', '/admin/merchants', student, { name: 'x' })).status).toBe(403)
      expect((await send('post', '/admin/merchants', a, { name: 'x' })).status).toBe(403)
      expect((await send('patch', `/admin/merchants/${idA}`, b, { name: 'x' })).status).toBe(403)
      expect((await send('post', '/admin/merchants', undefined, { name: 'x' })).status).toBe(401)
      expect((await get('/merchant/me')).status).toBe(401)
      expect((await get('/merchant/me', student)).status).toBe(403)
      expect((await get('/merchant/products', admin)).status).toBe(403)
    })
  })

  describe('FR-004 商家資料', () => {
    const create = (body: unknown) => send('post', '/admin/merchants', admin, body)

    it('建立後讀回完整資料，新商家不接單', async () => {
      const res = await create({ name: '  新商家 ', location: '一樓', pickupInstructions: '到櫃台' })
      expect(res.status).toBe(201)
      const menu = await get(`/merchants/${res.body.merchantId}/menu`)
      expect(menu.body).toEqual({
        id: res.body.merchantId,
        name: '新商家',
        location: '一樓',
        pickupInstructions: '到櫃台',
        accepting: false,
        products: [],
      })
    })

    it('選填欄位可省略或空白，存成 null', async () => {
      const res = await create({ name: 'X', location: '  ', pickupInstructions: '' })
      const menu = await get(`/merchants/${res.body.merchantId}/menu`)
      expect(menu.body).toMatchObject({ location: null, pickupInstructions: null })
    })

    it('名稱與長度限制（以字元計）', async () => {
      expect((await create({ name: '' })).status).toBe(400)
      expect((await create({ name: '   ' })).status).toBe(400)
      expect((await create({})).status).toBe(400)
      expect((await create({ name: 123 })).status).toBe(400)
      expect((await create({ name: '店'.repeat(30) })).status).toBe(201)
      expect((await create({ name: '店'.repeat(31) })).status).toBe(400)
      expect((await create({ name: '😀'.repeat(30) })).status).toBe(201)
      expect((await create({ name: 'x', location: '位'.repeat(100) })).status).toBe(201)
      expect((await create({ name: 'x', location: '位'.repeat(101) })).status).toBe(400)
      expect((await create({ name: 'x', pickupInstructions: '說'.repeat(101) })).status).toBe(400)
    })

    it('PATCH 只更新提供的欄位', async () => {
      const id = (await create({ name: '原名', location: '原位置', pickupInstructions: '原說明' })).body.merchantId
      const res = await send('patch', `/admin/merchants/${id}`, admin, { name: '新名', foo: 1 })
      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({ id, name: '新名', location: '原位置', pickupInstructions: '原說明' })
      const cleared = await send('patch', `/admin/merchants/${id}`, admin, { location: null })
      expect(cleared.body.location).toBeNull()
      expect(cleared.body.name).toBe('新名')
    })

    it('PATCH 失敗情形', async () => {
      expect((await send('patch', '/admin/merchants/99999', admin, { name: 'x' })).status).toBe(404)
      expect((await send('patch', '/admin/merchants/abc', admin, { name: 'x' })).status).toBe(404)
      expect((await send('patch', `/admin/merchants/${idA}`, admin, {})).status).toBe(400)
      expect((await send('patch', `/admin/merchants/${idA}`, admin, { unknown: 1 })).status).toBe(400)
      expect((await send('patch', `/admin/merchants/${idA}`, admin, { name: '' })).status).toBe(400)
    })
  })

  describe('FR-005 接單開關', () => {
    it('切換後 GET /merchants 反映', async () => {
      await send('patch', '/merchant/accepting', a, { accepting: true })
      const list = (await get('/merchants')).body
      expect(list).toEqual([
        { id: idA, name: '商家A', location: null, accepting: true },
        { id: idB, name: '商家B', location: null, accepting: false },
      ])
      await send('patch', '/merchant/accepting', a, { accepting: false })
      expect((await get('/merchants')).body[0].accepting).toBe(false)
    })

    it('非布林值回 400', async () => {
      for (const v of ['true', 1, null, undefined]) {
        expect((await send('patch', '/merchant/accepting', a, { accepting: v })).status).toBe(400)
      }
    })
  })

  describe('FR-007 商品', () => {
    it('單價範圍與型別', async () => {
      for (const unitPrice of [0, -1, 10000, 1.5, '50', null]) {
        expect((await addProduct(a, { unitPrice })).status, String(unitPrice)).toBe(400)
      }
      expect((await addProduct(a, { unitPrice: 1 })).status).toBe(201)
      expect((await addProduct(a, { unitPrice: 9999 })).status).toBe(201)
    })

    it('名稱長度', async () => {
      expect((await addProduct(a, { name: '' })).status).toBe(400)
      expect((await addProduct(a, { name: '  ' })).status).toBe(400)
      expect((await addProduct(a, { name: '菜'.repeat(51) })).status).toBe(400)
      expect((await addProduct(a, { name: '菜'.repeat(50) })).status).toBe(201)
    })

    it('下架商品不在公開菜單，但在商家列表；listed 預設為 true', async () => {
      const shown = (await addProduct(a, { name: '上架' })).body
      const hidden = (await addProduct(a, { name: '下架', listed: false })).body
      expect(shown.listed).toBe(true)
      expect(hidden.listed).toBe(false)
      const menu = (await get(`/merchants/${idA}/menu`)).body
      expect(menu.products).toEqual([{ id: shown.id, name: '上架', unitPrice: 80, available: 10 }])
      expect((await get('/merchant/products', a)).body).toHaveLength(2)
      await send('patch', `/merchant/products/${hidden.id}`, a, { listed: true })
      expect((await get(`/merchants/${idA}/menu`)).body.products).toHaveLength(2)
    })

    it('PATCH 無有效欄位回 400，非布林 listed 回 400', async () => {
      const p = (await addProduct(a)).body
      expect((await send('patch', `/merchant/products/${p.id}`, a, {})).status).toBe(400)
      expect((await send('patch', `/merchant/products/${p.id}`, a, { merchantId: idB })).status).toBe(400)
      expect((await send('patch', `/merchant/products/${p.id}`, a, { listed: 'no' })).status).toBe(400)
      expect((await send('patch', '/merchant/products/abc', a, { listed: false })).status).toBe(404)
    })
  })

  describe('FR-009 可用量輸入', () => {
    it('範圍 0～9999 的整數', async () => {
      expect((await addProduct(a, { available: 10000 })).status).toBe(400)
      expect((await addProduct(a, { available: -1 })).status).toBe(400)
      expect((await addProduct(a, { available: 1.5 })).status).toBe(400)
      expect((await addProduct(a, { available: '5' })).status).toBe(400)
      expect((await addProduct(a, { available: 9999 })).status).toBe(201)
      const zero = await addProduct(a, { available: 0 })
      expect(zero.status).toBe(201)
      expect(zero.body.listed).toBe(true)
      const p = await send('patch', `/merchant/products/${zero.body.id}`, a, { available: 10000 })
      expect(p.status).toBe(400)
    })
  })

  describe('資料庫 CHECK', () => {
    it('直接寫入違規值會失敗', async () => {
      const ins = (price: number, avail: number) =>
        db.query('INSERT INTO products (merchant_id, name, unit_price, available) VALUES ($1, $2, $3, $4)', [
          idA,
          'x',
          price,
          avail,
        ])
      await expect(ins(0, 1)).rejects.toThrow()
      await expect(ins(1, -1)).rejects.toThrow()
      await expect(ins(10000, 1)).rejects.toThrow()
      await expect(ins(1, 10000)).resolves.toBeDefined() // 只限制商家輸入
      await expect(db.query("INSERT INTO merchants (name) VALUES ('')")).rejects.toThrow()
    })
  })

  describe('公開菜單', () => {
    it('不存在或格式不對的 id 回 404', async () => {
      expect((await get('/merchants/99999/menu')).status).toBe(404)
      expect((await get('/merchants/abc/menu')).status).toBe(404)
      expect((await get('/merchants/0/menu')).status).toBe(404)
      expect((await get('/merchants/-1/menu')).status).toBe(404)
      expect((await get('/merchants/1.5/menu')).status).toBe(404)
    })
  })
})
