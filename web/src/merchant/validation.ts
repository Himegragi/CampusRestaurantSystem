// 與後端 menu.service.ts 相同的規則；後端仍是最終依據（它的 400 訊息也會顯示）。

/** 以 Unicode code point 計算長度（與後端一致） */
export function length(s: string): number {
  return [...s].length
}

/** 必填文字：trim 後 1～max 字。回傳錯誤訊息或 null */
export function checkText(raw: string, label: string, max: number): string | null {
  const s = raw.trim()
  if (s === '') return `${label}不可空白`
  if (length(s) > max) return `${label}不可超過 ${max} 字`
  return null
}

export type IntResult = { ok: true; value: number } | { ok: false; message: string }

/** 整數欄位：只接受十進位整數字串且在範圍內 */
export function parseIntIn(raw: string, label: string, min: number, max: number): IntResult {
  const s = raw.trim()
  const n = Number(s)
  if (!/^-?\d+$/.test(s) || !Number.isInteger(n) || n < min || n > max) {
    return { ok: false, message: `${label}必須是 ${min}～${max} 的整數` }
  }
  return { ok: true, value: n }
}

export const REASON_MESSAGE = '原因必填，長度 1～100 字'

/** 取消／拒單原因：trim 後 1～100 字 */
export function checkReason(raw: string): string | null {
  const s = raw.trim()
  return s === '' || length(s) > 100 ? REASON_MESSAGE : null
}

export const PICKUP_CODE_MESSAGE = '取餐碼必須是 4 位數字'

export function checkPickupCode(raw: string): string | null {
  return /^\d{4}$/.test(raw.trim()) ? null : PICKUP_CODE_MESSAGE
}
