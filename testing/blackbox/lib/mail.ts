import { MAILPIT_URL, sleep } from './env'

interface Summary {
  ID: string
  Created: string
  Snippet: string
  To: Array<{ Address: string }>
}

export interface Mail {
  id: string
  created: string
  text: string
  /** 信件中的 6 位數驗證碼；沒有時為 null */
  code: string | null
}

/** 寄給 email 的全部信件，新到舊 */
async function list(email: string): Promise<Summary[]> {
  const res = await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}&limit=50`)
  if (!res.ok) throw new Error(`Mailpit 搜尋失敗：HTTP ${res.status}`)
  const body = (await res.json()) as { messages?: Summary[] }
  return (body.messages ?? [])
    .filter((m) => m.To.some((t) => t.Address.toLowerCase() === email.toLowerCase()))
    .sort((a, b) => b.Created.localeCompare(a.Created))
}

async function read(id: string): Promise<Mail> {
  const res = await fetch(`${MAILPIT_URL}/api/v1/message/${id}`)
  if (!res.ok) throw new Error(`Mailpit 讀信失敗：HTTP ${res.status}`)
  const m = (await res.json()) as { ID: string; Created: string; Text: string }
  const code = /\b(\d{6})\b/.exec(m.Text)
  return { id: m.ID, created: m.Created, text: m.Text, code: code ? code[1] : null }
}

export async function mailCount(email: string): Promise<number> {
  return (await list(email)).length
}

/**
 * 等到寄給 email 的信件數超過 before，回傳最新一封。
 * before 預設 0：只要有信就回傳最新一封。
 */
export async function waitMail(email: string, before = 0, timeoutMs = 15_000): Promise<Mail> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const msgs = await list(email)
    if (msgs.length > before) return read(msgs[0].ID)
    await sleep(250)
  }
  throw new Error(`Mailpit 在 ${timeoutMs} ms 內沒有收到寄給 ${email} 的第 ${before + 1} 封信`)
}

export async function waitCode(email: string, before = 0): Promise<string> {
  const m = await waitMail(email, before)
  if (!m.code) throw new Error(`寄給 ${email} 的信沒有 6 位數驗證碼：${m.text}`)
  return m.code
}
