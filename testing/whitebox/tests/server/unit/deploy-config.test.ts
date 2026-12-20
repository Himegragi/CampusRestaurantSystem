import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// U（設定檢查）：部署與前端設定檔。實際的 HTTPS 連線與排版由黑箱測試驗證（見 support/cases.ts）。

const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../../../../${p}`, import.meta.url)), 'utf8')

/** compose.yaml 的 services 區塊依縮排切成「服務名稱 → 內容」 */
function services(yaml: string): Record<string, string> {
  const lines = yaml.split(/\r?\n/)
  const start = lines.findIndex((l) => l === 'services:')
  const out: Record<string, string> = {}
  let current = ''
  for (const l of lines.slice(start + 1)) {
    if (/^\S/.test(l)) break
    const m = /^ {2}([\w-]+):\s*$/.exec(l)
    if (m) current = m[1]
    else if (current) out[current] = `${out[current] ?? ''}${l}\n`
  }
  return out
}

describe('TC-N01-04 透過 HTTPS 提供服務（設定）', () => {
  const svc = services(read('compose.yaml'))
  const caddy = read('deploy/Caddyfile')

  it('只有 proxy 對外開 80 與 443；app、db 不對外；Mailpit 只綁 127.0.0.1', () => {
    expect(Object.keys(svc).sort()).toEqual(['app', 'db', 'mailpit', 'proxy'])
    expect(svc.proxy).toMatch(/"80:80"/)
    expect(svc.proxy).toMatch(/"443:443"/)
    expect(svc.app).not.toMatch(/ports:/)
    expect(svc.db).not.toMatch(/ports:/)
    const mailPorts = [...svc.mailpit.matchAll(/- "([^"]+)"/g)].map((m) => m[1])
    expect(mailPorts.length).toBeGreaterThan(0)
    for (const p of mailPorts) expect(p.startsWith('127.0.0.1:')).toBe(true)
  })

  it('Caddy 站台不是 http:// 開頭、使用 tls internal、沒有關閉自動 HTTPS，所有請求轉給 app', () => {
    const site = caddy.split(/\r?\n/).find((l) => /^\S.*\{\s*$/.test(l)) ?? ''
    expect(site).not.toMatch(/^http:\/\//)
    expect(caddy).toMatch(/^\s*tls internal\s*$/m)
    expect(caddy).not.toMatch(/auto_https\s+off/)
    expect(caddy).toMatch(/reverse_proxy app:3000/)
  })
})

describe('TC-N04-01 手機 360 px 與桌面寬度（設定）', () => {
  it('index.html 設定 viewport 為裝置寬度', () => {
    expect(read('web/index.html')).toMatch(/<meta name="viewport" content="width=device-width, initial-scale=1"/)
  })

  // width / min-width 的固定像素值（@media 條件與 max-width 不算）
  const fixedWidths = (css: string) =>
    css
      .split(/\r?\n/)
      .filter((l) => !l.trim().startsWith('@media'))
      .flatMap((l) => [...l.matchAll(/(?<![-\w])(min-width|width)\s*:\s*(\d+)px/g)].map((m) => Number(m[2])))

  it('學生端與共用樣式表沒有超過 360 px 的固定寬度', () => {
    for (const f of ['web/src/styles.css', 'web/src/student/student.css']) {
      expect(fixedWidths(read(f)).filter((w) => w > 360), f).toEqual([])
    }
  })

  it('商家與管理端樣式表沒有超過 1024 px 的固定寬度', () => {
    for (const f of ['web/src/merchant/merchant.css', 'web/src/admin/admin.css']) {
      expect(fixedWidths(read(f)).filter((w) => w > 1024), f).toEqual([])
    }
  })
})
