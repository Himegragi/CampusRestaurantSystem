import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { Test } from '@nestjs/testing'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { serveWeb } from '../src/main'

describe('前端靜態檔', () => {
  let app: NestExpressApplication
  let root: string

  beforeAll(async () => {
    root = mkdtempSync(path.join(tmpdir(), 'campus-web-'))
    mkdirSync(path.join(root, 'assets'))
    writeFileSync(path.join(root, 'index.html'), '<!doctype html><title>x</title>')
    writeFileSync(path.join(root, 'assets', 'app-abc123.js'), 'console.log(1)')
    const mod = await Test.createTestingModule({}).compile()
    app = mod.createNestApplication<NestExpressApplication>()
    expect(serveWeb(app, root)).toBe(true)
    await app.init()
  })
  afterAll(async () => {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  })

  it('/ 回 index.html 且 no-cache', async () => {
    const res = await request(app.getHttpServer()).get('/')
    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('no-cache')
  })

  it('assets 可長期快取', async () => {
    const res = await request(app.getHttpServer()).get('/assets/app-abc123.js')
    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toContain('immutable')
  })

  it('目錄不存在時略過', async () => {
    const mod = await Test.createTestingModule({}).compile()
    const bare = mod.createNestApplication<NestExpressApplication>()
    expect(serveWeb(bare, path.join(root, 'nope'))).toBe(false)
    await bare.close()
  })
})
