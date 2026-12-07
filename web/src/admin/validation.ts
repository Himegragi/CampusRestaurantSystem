// 與後端相同的長度規則（以 code point 計）；後端仍是最終依據。
const length = (s: string): number => [...s].length

export function checkRequired(raw: string, label: string, max: number): string | null {
  const s = raw.trim()
  if (s === '') return `${label}不可空白`
  return length(s) > max ? `${label}不可超過 ${max} 字` : null
}

export function checkOptional(raw: string, label: string, max: number): string | null {
  return length(raw.trim()) > max ? `${label}不可超過 ${max} 字` : null
}
