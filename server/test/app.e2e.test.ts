import { Controller, Get, HttpException, INestApplication, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AppModule } from '../src/app.module'
import { Db } from '../src/shared/db'
import { AppError } from '../src/shared/errors'

@Controller('boom')
class BoomController {
  @Get('app')
  app(): never {
    throw new AppError(409, 'CONFLICT_TEST', '衝突', { id: 1 })
  }
  @Get('app-nodetails')
  appNoDetails(): never {
    throw new AppError(403, 'FORBIDDEN', '禁止')
  }
  @Get('http')
  http(): never {
    throw new HttpException('x', 418)
  }
  @Get('plain')
  plain(): never {
    throw new Error('secret db password')
  }
}

@Module({ imports: [AppModule], controllers: [BoomController] })
class TestModule {}

describe('app e2e', () => {
  let app: INestApplication

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [TestModule] }).compile()
    app = mod.createNestApplication()
    await app.init()
  })
  afterAll(async () => {
    await app.close()
  })

  it('GET /health 回 200 { status: "ok", db: "ok" }', async () => {
    const res = await request(app.getHttpServer()).get('/health')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ status: 'ok', db: 'ok' })
  })

  it('AppError 帶 details', async () => {
    const res = await request(app.getHttpServer()).get('/boom/app')
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ code: 'CONFLICT_TEST', message: '衝突', details: { id: 1 } })
  })

  it('AppError 無 details 時省略該欄位', async () => {
    const res = await request(app.getHttpServer()).get('/boom/app-nodetails')
    expect(res.status).toBe(403)
    expect(res.body).toEqual({ code: 'FORBIDDEN', message: '禁止' })
  })

  it('不存在的路由回 404 NOT_FOUND', async () => {
    const res = await request(app.getHttpServer()).get('/nope')
    expect(res.status).toBe(404)
    expect(res.body).toEqual({ code: 'NOT_FOUND', message: '找不到資源' })
  })

  it('其他 HttpException 對應 HTTP_<status>', async () => {
    const res = await request(app.getHttpServer()).get('/boom/http')
    expect(res.status).toBe(418)
    expect(res.body.code).toBe('HTTP_418')
  })

  it('未知例外回 500 且不洩漏訊息', async () => {
    const res = await request(app.getHttpServer()).get('/boom/plain')
    expect(res.status).toBe(500)
    expect(res.body).toEqual({ code: 'INTERNAL_ERROR', message: '系統發生錯誤，請稍後再試' })
    expect(JSON.stringify(res.body)).not.toContain('secret')
  })

  it('資料庫無法連線時 GET /health 回 503 DB_UNAVAILABLE', async () => {
    const mod = await Test.createTestingModule({ imports: [TestModule] })
      .overrideProvider(Db)
      .useValue({ query: () => Promise.reject(new Error('down')), onModuleDestroy: () => undefined })
      .compile()
    const failing = mod.createNestApplication()
    await failing.init()
    try {
      const res = await request(failing.getHttpServer()).get('/health')
      expect(res.status).toBe(503)
      expect(res.body).toEqual({ code: 'DB_UNAVAILABLE', message: '資料庫無法連線' })
    } finally {
      await failing.close()
    }
  })
})
