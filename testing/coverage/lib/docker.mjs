// 以「覆蓋率版本」啟動系統，並在關閉前取出伺服器的 V8 覆蓋率。
//
// 不修改 compose.yaml 與 server/Dockerfile：執行時在 .work/ 產生
//   Dockerfile               ：server/Dockerfile 的副本，只把前端建置改成產生 source map、不壓縮
//   compose.coverage.yaml    ：疊加在 compose.yaml 上，替 app 設定 NODE_V8_COVERAGE 並載入 container-hook.cjs
// 以 COMPOSE_FILE 環境變數讓 docker compose（包括黑箱、無框架自己呼叫的）同時讀這兩個檔。
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { HERE, ROOT, WORK, sleep, withDockerPath } from './env.mjs'

const COV_DIR = '/tmp/v8cov'
const PID_FILE = '/tmp/v8cov-main.pid'
/** 覆蓋率版本的映像另外命名，不覆蓋平常的 campus-restaurant-app */
const IMAGE = 'campus-restaurant-app-coverage'

const WEB_BUILD = 'RUN npm run build'
const WEB_BUILD_COVERAGE = 'RUN npx tsc -b && npx vite build --sourcemap --minify false'

/** 產生 .work/ 下的 Dockerfile 與 compose 設定，回傳要放進子程序環境的變數 */
export function prepareComposeFiles() {
  mkdirSync(WORK, { recursive: true })
  const original = readFileSync(path.join(ROOT, 'server', 'Dockerfile'), 'utf8')
  // 只改前端建置階段（FROM ... AS web 之後的第一個 npm run build）
  const webStage = original.search(/^FROM\s+\S+\s+AS\s+web\s*$/im)
  const at = webStage < 0 ? -1 : original.indexOf(WEB_BUILD, webStage)
  if (at < 0) throw new Error(`server/Dockerfile 的前端建置階段找不到「${WEB_BUILD}」，請更新 testing/coverage/lib/docker.mjs`)
  const dockerfile =
    '# 由 testing/coverage 產生：server/Dockerfile 的副本，前端改成產生 source map、不壓縮（覆蓋率才能對回原始碼）\n' +
    original.slice(0, at) +
    WEB_BUILD_COVERAGE +
    original.slice(at + WEB_BUILD.length)
  const dockerfilePath = path.join(WORK, 'Dockerfile')
  writeFileSync(dockerfilePath, dockerfile)

  const posix = (p) => p.split(path.sep).join('/')
  // JSON 也是合法的 YAML，路徑不必另外跳脫
  const override = {
    services: {
      app: {
        image: IMAGE,
        build: { dockerfile: posix(dockerfilePath) },
        environment: {
          NODE_V8_COVERAGE: COV_DIR,
          NODE_OPTIONS: '--require /cov/container-hook.cjs',
        },
        volumes: [
          {
            type: 'bind',
            source: posix(path.join(HERE, 'lib', 'container-hook.cjs')),
            target: '/cov/container-hook.cjs',
            read_only: true,
          },
        ],
      },
    },
  }
  const overridePath = path.join(WORK, 'compose.coverage.yaml')
  writeFileSync(overridePath, JSON.stringify(override, null, 2) + '\n')

  const sep = process.platform === 'win32' ? ';' : ':'
  return {
    COMPOSE_FILE: [path.join(ROOT, 'compose.yaml'), overridePath].join(sep),
    COMPOSE_PATH_SEPARATOR: sep,
  }
}

export class Compose {
  constructor(extraEnv) {
    this.env = withDockerPath({ ...process.env, ...extraEnv })
  }

  run(args, { inherit = false } = {}) {
    try {
      return execFileSync('docker', ['compose', ...args], {
        cwd: ROOT,
        env: this.env,
        stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      })
    } catch (e) {
      throw new Error(`docker compose ${args.join(' ')} 失敗：${e.stderr || e.message}`)
    }
  }

  exec(script) {
    return this.run(['exec', '-T', 'app', 'sh', '-c', script])
  }

  down() {
    this.run(['down', '-v'], { inherit: true })
  }

  up() {
    this.run(['up', '--build', '-d', '--wait'], { inherit: true })
  }

  /** 讓伺服器主程序寫出覆蓋率，等檔案出現 */
  async flushServer() {
    const pid = this.exec(`cat ${PID_FILE}`).trim()
    if (!/^\d+$/.test(pid)) throw new Error(`讀不到伺服器主程序的 PID：${pid}`)
    const count = () => Number(this.exec(`ls ${COV_DIR} | grep -c "^coverage-${pid}-" || true`).trim())
    const before = count()
    this.exec(`kill -USR2 ${pid}`)
    const deadline = Date.now() + 30_000
    while (count() <= before) {
      if (Date.now() > deadline) throw new Error('伺服器 30 秒內沒有寫出覆蓋率')
      await sleep(300)
    }
    // 等檔案寫完（大小不再變化）
    let last = ''
    for (;;) {
      await sleep(500)
      const now = this.exec(`ls -l ${COV_DIR}`)
      if (now === last) break
      last = now
    }
  }

  /** 取出覆蓋率原始檔、實際執行的後端程式（含 source map）與前端靜態檔 */
  copyOut(dest) {
    mkdirSync(dest, { recursive: true })
    this.run(['cp', `app:${COV_DIR}`, path.join(dest, 'v8')])
    this.run(['cp', 'app:/app/dist', path.join(dest, 'dist')])
    this.run(['cp', 'app:/app/public', path.join(dest, 'public')])
  }
}
