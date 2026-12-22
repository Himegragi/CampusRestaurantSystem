export interface Merchant {
  id: number
  name: string
  location: string | null
  pickupInstructions: string | null
  accepting: boolean
}

export interface Product {
  id: number
  merchantId: number
  name: string
  unitPrice: number
  listed: boolean
  available: number
}

export interface MerchantInput {
  name: string
  location: string | null
  pickupInstructions: string | null
}
export type MerchantPatch = Partial<MerchantInput>

export interface ProductInput {
  name: string
  unitPrice: number
  available: number
  listed: boolean
}
export type ProductPatch = Partial<ProductInput>

export type MerchantView = Merchant

export interface MerchantSummary {
  id: number
  name: string
  location: string | null
  accepting: boolean
}

export interface ProductView {
  id: number
  name: string
  unitPrice: number
  listed: boolean
  available: number
}

export interface MenuView {
  id: number
  name: string
  location: string | null
  pickupInstructions: string | null
  accepting: boolean
  products: Array<{ id: number; name: string; unitPrice: number; available: number }>
}
