export type Role = 'STUDENT' | 'MERCHANT' | 'ADMIN'

// id 在資料庫是 bigint，pg 以字串回傳；這裡轉成 number。
// MVP 單一校園、資料量遠小於 2^53，轉換不會失去精度。
export interface StudentActor {
  accountId: number
  role: 'STUDENT'
}
export interface MerchantActor {
  accountId: number
  role: 'MERCHANT'
  merchantId: number
}
export interface AdminActor {
  accountId: number
  role: 'ADMIN'
}
export type Actor = StudentActor | MerchantActor | AdminActor
