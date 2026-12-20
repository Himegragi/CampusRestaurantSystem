// 路徑與共用小工具
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const TESTING = path.resolve(HERE, '..')
export const ROOT = path.resolve(TESTING, '..')
/** 執行期間產生的檔案（compose 設定、Dockerfile、provider 副本），已列入 .gitignore */
export const WORK = path.join(HERE, '.work')
export const RESULTS_DIR = path.join(HERE, 'results')

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function stamp(d) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

export function gitCommit() {
  try {
    return execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim()
  } catch {
    return 'nogit'
  }
}

/** 受測程式有沒有未提交的修改（報告會註明） */
export function gitDirty() {
  try {
    return execFileSync('git', ['status', '--porcelain', '--', 'server/src', 'web/src'], { cwd: ROOT, encoding: 'utf8' }).trim() !== ''
  } catch {
    return null
  }
}

/** 補上 Docker Desktop 常見的安裝位置到 PATH */
export function withDockerPath(env) {
  const out = { ...env }
  const extra = [process.env.COVERAGE_DOCKER_BIN, 'D:\\Docker\\DockerDesktop\\resources\\bin', 'C:\\Program Files\\Docker\\Docker\\resources\\bin'].filter(
    (p) => p && existsSync(p),
  )
  if (extra.length > 0) {
    const sep = process.platform === 'win32' ? ';' : ':'
    const key = Object.keys(out).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
    out[key] = `${extra.join(sep)}${sep}${out[key] ?? ''}`
  }
  return out
}

/** 絕對路徑 → 相對於儲存庫根目錄的 posix 路徑；不在儲存庫內回傳 null（Windows 不分大小寫） */
export function repoRel(abs) {
  const rel = path.relative(ROOT, abs)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null
  return rel.split(path.sep).join('/')
}

/** file:// URL 或檔案路徑 → 絕對路徑 */
export function urlToPath(url) {
  if (url.startsWith('file://')) return fileURLToPath(url)
  return path.resolve(url)
}
