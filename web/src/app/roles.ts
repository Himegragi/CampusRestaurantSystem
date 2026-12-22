import type { Role } from '../api/types'

export type Area = 'student' | 'merchant' | 'admin'

export const roleArea: Record<Role, Area> = {
  STUDENT: 'student',
  MERCHANT: 'merchant',
  ADMIN: 'admin',
}

/** 角色登入後的首頁 */
export const homeFor = (role: Role): string => `/${roleArea[role]}`

/** 路徑屬於哪個區域；`/login` 與未知路徑回傳 null */
export function areaOf(path: string): Area | null {
  const first = path.split('/').filter(Boolean)[0]
  return first === 'student' || first === 'merchant' || first === 'admin' ? first : null
}
