// 信箱正規化：去除前後空白並轉小寫（SDS 3.1.2）
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase()
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/

// 輸入須已正規化；只做簡單格式檢查，長度上限 254
export function isValidEmail(normalized: string): boolean {
  return normalized.length <= 254 && EMAIL_PATTERN.test(normalized)
}
