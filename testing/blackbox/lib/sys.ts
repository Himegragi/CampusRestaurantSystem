import { expect, request } from '@playwright/test'
import type { APIRequestContext, TestInfo } from '@playwright/test'
import { ADMIN_STATE, BASE_URL, newEmail, uniq } from './env'
import { Api, Session } from './http'
import type { Role } from './http'
import { mailCount, waitCode } from './mail'
import type { Product } from './model'

export interface ProductSpec {
  name: string
  unitPrice: number
  available: number
  listed?: boolean
}

export interface MerchantFx {
  id: number
  name: string
  email: string
  api: Session
  products: Product[]
  /** 依名稱找商品（名稱要唯一） */
  p: (name: string) => Product
}

export interface MerchantOptions {
  products?: ProductSpec[]
  accepting?: boolean
  name?: string
  location?: string
  pickupInstructions?: string
}

/** 從 Set-Cookie 取出 sid 的值 */
export function sidFrom(setCookie: string[]): string | null {
  for (const c of setCookie) {
    const m = /^sid=([^;]*)/.exec(c)
    if (m && m[1] !== '') return m[1]
  }
  return null
}

/**
 * 一個測試對系統的操作入口：建立連線、登入、準備商家與商品。
 * 測試結束時關閉這個測試開的所有連線。
 */
export class Sys {
  private contexts: APIRequestContext[] = []

  constructor(readonly info: TestInfo) {}

  /** 記下這次測試無法以黑箱驗證的條件（報告中該案例標為「部分條件未驗證」） */
  limit(tc: string, text: string): void {
    this.info.annotations.push({ type: 'blackbox-limit', description: `${tc} ${text}` })
  }

  /** 記下這次測試的觀察（例如量測值），報告中列在該案例的備註 */
  note(tc: string, text: string): void {
    this.info.annotations.push({ type: 'note', description: `${tc} ${text}` })
  }

  async anon(): Promise<Api> {
    const ctx = await request.newContext({ baseURL: BASE_URL, ignoreHTTPSErrors: true })
    this.contexts.push(ctx)
    return new Api(ctx)
  }

  /** 帶指定 cookie 的新連線（例如用登出前的舊 Session 編號） */
  async withSid(sid: string): Promise<Api> {
    const ctx = await request.newContext({
      baseURL: BASE_URL,
      ignoreHTTPSErrors: true,
      extraHTTPHeaders: { cookie: `sid=${sid}` },
    })
    this.contexts.push(ctx)
    return new Api(ctx)
  }

  private async toSession(ctx: APIRequestContext, sid: string): Promise<Session> {
    const me = await new Api(ctx).get('/auth/me')
    expect(me.status, `GET /auth/me：${me.text}`).toBe(200)
    const b = me.body as { accountId: number; email: string; role: Role; merchantId: number | null }
    return new Session(ctx, b.email, b.role, b.accountId, b.merchantId, sid)
  }

  /** 第一位管理員（globalSetup 已登入並保存 cookie） */
  async admin(): Promise<Session> {
    const ctx = await request.newContext({ baseURL: BASE_URL, ignoreHTTPSErrors: true, storageState: ADMIN_STATE })
    this.contexts.push(ctx)
    const state = await ctx.storageState()
    const sid = state.cookies.find((c) => c.name === 'sid')?.value ?? ''
    return this.toSession(ctx, sid)
  }

  /** 寄碼並從 Mailpit 取回驗證碼（要求 202） */
  async requestCode(api: Api, email: string): Promise<string> {
    const before = await mailCount(email)
    const r = await api.post('/auth/code', { email })
    expect(r.status, `POST /auth/code ${email}：${r.text}`).toBe(202)
    return waitCode(email, before)
  }

  /** 以驗證碼登入（真實流程：寄碼 → Mailpit 取碼 → 兌換） */
  async login(email: string): Promise<Session> {
    const api = await this.anon()
    const code = await this.requestCode(api, email)
    const r = await api.post('/auth/login', { email, code })
    expect(r.status, `POST /auth/login ${email}：${r.text}`).toBe(200)
    const sid = sidFrom(r.setCookie)
    expect(sid, '登入回應沒有 sid cookie').not.toBeNull()
    return this.toSession(api.ctx, sid as string)
  }

  async student(tag = 'stu'): Promise<Session> {
    return this.login(newEmail(tag))
  }

  /** 管理員建立商家與商家帳號；商家登入、新增商品，預設開啟接單 */
  async merchant(opts: MerchantOptions = {}): Promise<MerchantFx> {
    const admin = await this.admin()
    const name = (opts.name ?? `黑箱商家${uniq()}`).slice(0, 30)
    const body: Record<string, string> = { name }
    if (opts.location !== undefined) body.location = opts.location
    if (opts.pickupInstructions !== undefined) body.pickupInstructions = opts.pickupInstructions
    const m = await admin.post('/admin/merchants', body)
    expect(m.status, `POST /admin/merchants：${m.text}`).toBe(201)
    const id = (m.body as { merchantId: number }).merchantId
    const email = newEmail('m')
    const a = await admin.post('/admin/accounts', { email, role: 'MERCHANT', merchantId: id })
    expect(a.status, `POST /admin/accounts：${a.text}`).toBe(201)
    const api = await this.login(email)
    const products: Product[] = []
    for (const spec of opts.products ?? []) {
      const r = await api.post('/merchant/products', spec)
      expect(r.status, `POST /merchant/products：${r.text}`).toBe(201)
      products.push(r.body as Product)
    }
    if (opts.accepting ?? true) {
      const r = await api.patch('/merchant/accepting', { accepting: true })
      expect(r.status, `PATCH /merchant/accepting：${r.text}`).toBe(200)
    }
    const p = (n: string) => {
      const found = products.find((x) => x.name === n)
      if (!found) throw new Error(`沒有名為 ${n} 的商品`)
      return found
    }
    return { id, name, email, api, products, p }
  }

  async dispose(): Promise<void> {
    await Promise.all(this.contexts.map((c) => c.dispose()))
    this.contexts = []
  }
}
