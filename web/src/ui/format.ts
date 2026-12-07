import type { OrderStatus, Role } from '../api/types'

export const orderStatusLabel: Record<OrderStatus, string> = {
  PENDING_ACCEPTANCE: '待商家確認',
  PREPARING: '製作中',
  READY_FOR_PICKUP: '可取餐',
  COMPLETED: '已完成',
  CANCELLED: '已取消',
  UNCOLLECTED: '未取',
}

export const roleLabel: Record<Role, string> = {
  STUDENT: '學生',
  MERCHANT: '商家',
  ADMIN: '管理員',
}

/** 新台幣整數金額，例如 `NT$ 95` */
export function formatMoney(amount: number): string {
  return `NT$ ${Math.round(amount).toLocaleString('en-US')}`
}

const parts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

// 以 formatToParts 自行組字串，不受各瀏覽器分隔符號（空白種類）差異影響
function taipei(d: Date): Record<string, string> {
  const out: Record<string, string> = {}
  for (const p of parts.formatToParts(d)) out[p.type] = p.value
  return out
}

const toDate = (v: string | Date | null | undefined): Date | null => {
  if (v === null || v === undefined) return null
  const d = typeof v === 'string' ? new Date(v) : v
  return Number.isNaN(d.getTime()) ? null : d
}

/** 台北時間的日期與時間，例如 `2026/12/07 14:05`；沒有值時回傳 `—` */
export function formatTime(v: string | Date | null | undefined): string {
  const d = toDate(v)
  if (!d) return '—'
  const p = taipei(d)
  return `${p.year}/${p.month}/${p.day} ${p.hour}:${p.minute}`
}

/** 台北時間的時分，例如 `14:05` */
export function formatClock(v: string | Date | null | undefined): string {
  const d = toDate(v)
  if (!d) return '—'
  const p = taipei(d)
  return `${p.hour}:${p.minute}`
}
