import { Injectable } from '@nestjs/common'
import { notFound, validationError } from '../shared/errors'
import { MerchantRepository } from './merchant.repository'
import type {
  MenuView,
  MerchantInput,
  MerchantPatch,
  MerchantSummary,
  MerchantView,
  ProductInput,
  ProductPatch,
  ProductView,
} from './menu.types'
import { ProductRepository } from './product.repository'

const MAX_STOCK_INPUT = 9999

// 字數以 Unicode 字元計，與 PostgreSQL char_length 一致
const length = (s: string) => [...s].length

function asRecord(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw validationError('請求內容不正確')
  }
  return body as Record<string, unknown>
}

// 只做 trim，不處理 HTML（NFR-001）
function requiredText(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string') throw validationError(`${label}必須是文字`)
  const s = value.trim()
  if (s === '') throw validationError(`${label}不可空白`)
  if (length(s) > max) throw validationError(`${label}不可超過 ${max} 字`)
  return s
}

// 選填文字：空字串與 null 都存成 null
function optionalText(value: unknown, label: string, max: number): string | null {
  if (value === null) return null
  if (typeof value !== 'string') throw validationError(`${label}必須是文字`)
  const s = value.trim()
  if (s === '') return null
  if (length(s) > max) throw validationError(`${label}不可超過 ${max} 字`)
  return s
}

function intInRange(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw validationError(`${label}必須是 ${min}～${max} 的整數`)
  }
  return value
}

function bool(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw validationError(`${label}必須是布林值`)
  return value
}

@Injectable()
export class MenuService {
  constructor(
    private readonly merchants: MerchantRepository,
    private readonly products: ProductRepository,
  ) {}

  async createMerchant(body: unknown): Promise<number> {
    const b = asRecord(body)
    const input: MerchantInput = {
      name: requiredText(b.name, '商家名稱', 30),
      location: b.location === undefined ? null : optionalText(b.location, '位置', 100),
      pickupInstructions:
        b.pickupInstructions === undefined ? null : optionalText(b.pickupInstructions, '取餐說明', 100),
    }
    return this.merchants.insert(input)
  }

  async updateMerchant(id: number, body: unknown): Promise<MerchantView> {
    const b = asRecord(body)
    const patch: MerchantPatch = {}
    if (b.name !== undefined) patch.name = requiredText(b.name, '商家名稱', 30)
    if (b.location !== undefined) patch.location = optionalText(b.location, '位置', 100)
    if (b.pickupInstructions !== undefined) {
      patch.pickupInstructions = optionalText(b.pickupInstructions, '取餐說明', 100)
    }
    if (Object.keys(patch).length === 0) throw validationError('沒有可更新的欄位')
    const merchant = await this.merchants.update(id, patch)
    if (!merchant) throw notFound('找不到商家')
    return merchant
  }

  async setAccepting(merchantId: number, accepting: unknown): Promise<MerchantView> {
    const value = bool(accepting, '接單狀態')
    const merchant = await this.merchants.setAccepting(merchantId, value)
    if (!merchant) throw notFound('找不到商家')
    return merchant
  }

  async createProduct(merchantId: number, body: unknown): Promise<ProductView> {
    const b = asRecord(body)
    const input: ProductInput = {
      name: requiredText(b.name, '商品名稱', 50),
      unitPrice: intInRange(b.unitPrice, '單價', 1, 9999),
      available: intInRange(b.available, '可用量', 0, MAX_STOCK_INPUT),
      listed: b.listed === undefined ? true : bool(b.listed, '上架狀態'),
    }
    return toProductView(await this.products.insert(merchantId, input))
  }

  async updateProduct(merchantId: number, productId: number, body: unknown): Promise<ProductView> {
    const b = asRecord(body)
    const patch: ProductPatch = {}
    if (b.name !== undefined) patch.name = requiredText(b.name, '商品名稱', 50)
    if (b.unitPrice !== undefined) patch.unitPrice = intInRange(b.unitPrice, '單價', 1, 9999)
    if (b.available !== undefined) patch.available = intInRange(b.available, '可用量', 0, MAX_STOCK_INPUT)
    if (b.listed !== undefined) patch.listed = bool(b.listed, '上架狀態')
    if (Object.keys(patch).length === 0) throw validationError('沒有可更新的欄位')
    const product = await this.products.update(merchantId, productId, patch)
    if (!product) throw notFound('找不到商品')
    return toProductView(product)
  }

  async listMerchants(): Promise<MerchantSummary[]> {
    const all = await this.merchants.listAll()
    return all.map((m) => ({ id: m.id, name: m.name, location: m.location, accepting: m.accepting }))
  }

  async getMenu(merchantId: number): Promise<MenuView> {
    const m = await this.merchants.findById(merchantId)
    if (!m) throw notFound('找不到商家')
    const products = await this.products.listByMerchant(merchantId, true)
    return {
      id: m.id,
      name: m.name,
      location: m.location,
      pickupInstructions: m.pickupInstructions,
      accepting: m.accepting,
      products: products.map((p) => ({ id: p.id, name: p.name, unitPrice: p.unitPrice, available: p.available })),
    }
  }

  async getMerchant(merchantId: number): Promise<MerchantView> {
    const m = await this.merchants.findById(merchantId)
    if (!m) throw notFound('找不到商家')
    return m
  }

  async listProducts(merchantId: number): Promise<ProductView[]> {
    return (await this.products.listByMerchant(merchantId, false)).map(toProductView)
  }
}

function toProductView(p: { id: number; name: string; unitPrice: number; listed: boolean; available: number }): ProductView {
  return { id: p.id, name: p.name, unitPrice: p.unitPrice, listed: p.listed, available: p.available }
}
