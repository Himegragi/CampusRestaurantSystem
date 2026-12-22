// 讀 Mailpit 收到的驗證碼信（開發環境的信都寄到 Mailpit，不會真的寄出）
import { MAILPIT_URL, sleep } from './env.mjs'
import { request } from './http.mjs'

async function getJson(path) {
  const r = await request(MAILPIT_URL + path, { timeoutMs: 10_000 })
  if (r.status !== 200) throw new Error(`Mailpit ${path}：HTTP ${r.status}`)
  return JSON.parse(r.text)
}

/** 寄給 email 的全部信件，新到舊 */
async function list(email) {
  const body = await getJson(`/api/v1/search?query=${encodeURIComponent(`to:${email}`)}&limit=50`)
  return (body.messages ?? [])
    .filter((m) => (m.To ?? []).some((t) => t.Address.toLowerCase() === email.toLowerCase()))
    .sort((a, b) => b.Created.localeCompare(a.Created))
}

async function read(id) {
  const m = await getJson(`/api/v1/message/${id}`)
  const code = /\b(\d{6})\b/.exec(m.Text)
  return { id: m.ID, created: m.Created, text: m.Text, code: code ? code[1] : null }
}

export async function mailpitReady() {
  await getJson('/api/v1/info')
}

export async function mailCount(email) {
  return (await list(email)).length
}

/** 等到寄給 email 的信件數超過 before，回傳最新一封 */
export async function waitMail(email, before = 0, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const msgs = await list(email)
    if (msgs.length > before) return read(msgs[0].ID)
    await sleep(200)
  }
  throw new Error(`Mailpit 在 ${timeoutMs} ms 內沒有收到寄給 ${email} 的第 ${before + 1} 封信`)
}

export async function waitCode(email, before = 0) {
  const m = await waitMail(email, before)
  if (!m.code) throw new Error(`寄給 ${email} 的信沒有 6 位數驗證碼：${m.text}`)
  return m.code
}
