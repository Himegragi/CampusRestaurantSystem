export const SESSION_COOKIE = 'sid'
export const SESSION_MAX_AGE_SECONDS = 86_400

// 只需要讀標頭，避免依賴 express 型別
export interface HttpRequestLike {
  headers: Record<string, string | string[] | undefined>
  actor?: unknown
  sessionId?: string
}

export function readCookie(req: HttpRequestLike, name: string): string | undefined {
  const header = req.headers.cookie
  const raw = Array.isArray(header) ? header.join('; ') : header
  if (!raw) return undefined
  for (const part of raw.split(';')) {
    const i = part.indexOf('=')
    if (i < 0) continue
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim()
  }
  return undefined
}

const ATTRIBUTES = 'HttpOnly; Secure; SameSite=Lax; Path=/'

export const sessionCookie = (sessionId: string): string =>
  `${SESSION_COOKIE}=${sessionId}; ${ATTRIBUTES}; Max-Age=${SESSION_MAX_AGE_SECONDS}`

export const clearedSessionCookie = (): string => `${SESSION_COOKIE}=; ${ATTRIBUTES}; Max-Age=0`
