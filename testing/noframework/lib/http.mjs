// 用 node:https 送 HTTP 請求。不用全域 fetch：fetch 不能只對本機自簽憑證放行，
// 而且前端模組的測試會把全域 fetch 換成模擬的瀏覽器（見 browser.mjs）。
import http from 'node:http'
import https from 'node:https'
import { BASE_URL } from './env.mjs'

// 本機 Caddy 以內建 CA 簽發憑證（tls internal）：只證明服務走 HTTPS，不驗證憑證（STS §4.3）
const tlsAgent = new https.Agent({ keepAlive: true, rejectUnauthorized: false, maxSockets: 64 })

/**
 * 送一個請求，回傳 { status, headers, text, tls }。
 * headers 的鍵都是小寫；set-cookie 是陣列。tls 是 TLS 版本（HTTP 時為 null）。
 */
export function request(url, { method = 'GET', headers = {}, body, timeoutMs = 30_000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const secure = u.protocol === 'https:'
    const h = { ...headers }
    if (body !== undefined) h['content-length'] = String(Buffer.byteLength(body))
    const req = (secure ? https : http).request(u, { method, headers: h, agent: secure ? tlsAgent : undefined }, (res) => {
      const chunks = []
      const tls = secure && typeof res.socket?.getProtocol === 'function' ? res.socket.getProtocol() : null
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8'), tls }))
      res.on('error', reject)
    })
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`${method} ${url} 超過 ${timeoutMs} ms 沒有回應`)))
    req.on('error', reject)
    req.end(body)
  })
}

/** 從 Set-Cookie 取出 sid 的值；沒有或是清除用的空值時回傳 null */
export function sidFrom(setCookie) {
  for (const c of setCookie) {
    const m = /^sid=([^;]*)/.exec(c)
    if (m && m[1] !== '') return m[1]
  }
  return null
}

const lowerKeys = (o) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k.toLowerCase(), v]))

/**
 * 對系統的一條連線。像瀏覽器一樣保存 sid cookie：登入後自動帶上，登出時清除。
 * 回應：{ status, headers, setCookie, text, body }；body 是解析後的 JSON（不是 JSON 時為 undefined）。
 */
export class Api {
  constructor(sid = null) {
    /** 目前保存的 Session 編號 */
    this.cookie = sid
  }

  async call(method, path, { data, headers, rawBody } = {}) {
    const h = { accept: 'application/json', ...lowerKeys(headers) }
    // API 只接受 application/json（SDS 3.1.5）：POST、PATCH 沒有主體時也送 {}
    const body = rawBody !== undefined ? rawBody : method === 'GET' ? undefined : JSON.stringify(data ?? {})
    if (body !== undefined && !h['content-type']) h['content-type'] = 'application/json'
    if (this.cookie) h.cookie = `sid=${this.cookie}`
    const r = await request(BASE_URL + path, { method, headers: h, body })
    const raw = r.headers['set-cookie']
    const setCookie = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw]
    for (const c of setCookie) {
      const m = /^sid=([^;]*)/.exec(c)
      if (m) this.cookie = m[1] === '' ? null : m[1]
    }
    let json
    try {
      json = r.text === '' ? undefined : JSON.parse(r.text)
    } catch {
      json = undefined
    }
    return { status: r.status, headers: r.headers, setCookie, text: r.text, body: json }
  }

  get(path, headers) {
    return this.call('GET', path, { headers })
  }
  post(path, data, headers) {
    return this.call('POST', path, { data, headers })
  }
  patch(path, data, headers) {
    return this.call('PATCH', path, { data, headers })
  }
}

/** 已登入的連線；sid 是登入時拿到的 Session 編號（登出後 cookie 會清掉，sid 仍保留以便測試舊 cookie） */
export class Session extends Api {
  constructor(sid, me) {
    super(sid)
    this.sid = sid
    this.email = me.email
    this.role = me.role
    this.accountId = me.accountId
    this.merchantId = me.merchantId
  }
}
