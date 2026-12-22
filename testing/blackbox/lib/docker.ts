import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { ROOT } from './env'

// 黑箱測試只用 docker compose 做兩件事：讀 app 的系統運作日誌（系統的輸出），
// 以及執行部署步驟 seed-admin（FR-002「第一位管理員在部署時建立」）。不連資料庫。

function dockerEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  // docker 不在 PATH 時，補上 Docker Desktop 的常見位置
  const extra = [process.env.BLACKBOX_DOCKER_BIN, 'D:\\Docker\\DockerDesktop\\resources\\bin', 'C:\\Program Files\\Docker\\Docker\\resources\\bin']
    .filter((p): p is string => !!p && existsSync(p))
  if (extra.length > 0) {
    const key = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
    env[key] = `${extra.join(process.platform === 'win32' ? ';' : ':')}${process.platform === 'win32' ? ';' : ':'}${env[key] ?? ''}`
  }
  return env
}

function compose(args: string[]): string {
  try {
    return execFileSync('docker', ['compose', ...args], {
      cwd: ROOT,
      env: dockerEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
  } catch (e) {
    const err = e as { stderr?: string; message: string }
    throw new Error(`docker compose ${args.join(' ')} 失敗：${err.stderr || err.message}`)
  }
}

/** app 服務從 since 之後的系統運作日誌（stdout 與 stderr） */
export function appLogsSince(since: Date): string {
  // 留 2 秒誤差，避免容器時鐘與本機時鐘的些微差距漏掉開頭幾行
  const from = new Date(since.getTime() - 2000).toISOString()
  return compose(['logs', '--no-color', '--no-log-prefix', '--since', from, 'app'])
}

/** 執行部署時建立第一位管理員的指令，回傳輸出 */
export function seedAdmin(): string {
  return compose(['exec', '-T', 'app', 'node', 'dist/identity/seed-admin.js'])
}
