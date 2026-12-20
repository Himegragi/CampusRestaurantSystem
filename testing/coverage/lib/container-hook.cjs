// 只在量測覆蓋率時，以 NODE_OPTIONS=--require 載入 app 容器裡的每個 node 程序（見 docker.mjs 產生的 compose 設定）。
//
// NODE_V8_COVERAGE 只在程序結束時寫出覆蓋率，而容器的 PID 1 是 sh，docker compose down 時 node 收不到 SIGTERM，
// 資料會遺失。所以收到 SIGUSR2 時先用 v8.takeCoverage() 寫出，run.mjs 在關閉系統前送這個訊號。
// 系統本身的程式不受影響。
'use strict'
if (process.env.NODE_V8_COVERAGE) {
  const v8 = require('node:v8')
  process.on('SIGUSR2', () => v8.takeCoverage())
  // 記下伺服器主程序的 PID，run.mjs 才知道要送訊號給誰
  if (/dist[\\/]main\.js$/.test(process.argv[1] ?? '')) {
    require('node:fs').writeFileSync('/tmp/v8cov-main.pid', String(process.pid))
  }
}
