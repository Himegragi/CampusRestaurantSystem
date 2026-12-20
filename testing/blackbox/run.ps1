# 從乾淨狀態重新啟動整個系統，執行黑箱系統測試，產生報告。
# 用法：在 testing/blackbox/ 下執行 .\run.ps1 [-Keep] [-NoRebuild] [-Slow] [-- playwright 參數]
#   -Keep     ：測完不關閉系統、不刪除自動建立的 .env
#   -NoRebuild：不重建系統，直接測目前執行中的系統（測完也不關閉）
#   -Slow     ：加跑需要等待 10 分鐘的測試（驗證碼逾期）
# 報告寫在 testing/blackbox/results/<時間>_<commit>/report.md
param(
  [switch]$Keep,
  [switch]$NoRebuild,
  [switch]$Slow,
  [Parameter(ValueFromRemainingArguments = $true)] [string[]]$PwArgs
)
# 不用 'Stop'：Windows PowerShell 5.1 在輸出被重新導向時，會把 docker 寫到 stderr 的進度訊息當成錯誤。
$ErrorActionPreference = 'Continue'
$code = 1
$here = $PSScriptRoot
$root = Split-Path -Parent (Split-Path -Parent $here)
foreach ($bin in @($env:BLACKBOX_DOCKER_BIN, 'D:\Docker\DockerDesktop\resources\bin', 'C:\Program Files\Docker\Docker\resources\bin')) {
  if ($bin -and (Test-Path $bin) -and ($env:Path -notlike "*$bin*")) { $env:Path = "$bin;$env:Path" }
}

$envFile = Join-Path $root '.env'
$createdEnv = $false
Push-Location $root
try {
  if (-not $NoRebuild) {
    if (-not (Test-Path $envFile)) {
      $bytes = New-Object byte[] 32
      [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
      $secret = -join ($bytes | ForEach-Object { $_.ToString('x2') })
      (Get-Content -Encoding UTF8 (Join-Path $root '.env.example')) -replace '^LOGIN_CODE_SECRET=.*', "LOGIN_CODE_SECRET=$secret" |
        Set-Content -Encoding utf8 $envFile
      $createdEnv = $true
    }
    docker compose down -v
    if ($LASTEXITCODE -ne 0) { throw 'docker compose down 失敗' }
    docker compose up --build -d --wait
    if ($LASTEXITCODE -ne 0) { throw 'docker compose up 失敗：系統沒有啟動，測試結果無法判定' }
  }

  Set-Location $here
  if (-not (Test-Path node_modules)) { npm ci; if ($LASTEXITCODE -ne 0) { throw 'npm ci 失敗' } }
  npx playwright install chromium webkit
  if ($LASTEXITCODE -ne 0) { throw 'playwright 瀏覽器安裝失敗' }
  if ($Slow) { $env:BLACKBOX_SLOW = '1' }
  npx playwright test @PwArgs
  $code = $LASTEXITCODE
} finally {
  Remove-Item Env:BLACKBOX_SLOW -ErrorAction SilentlyContinue
  Set-Location $root
  if (-not $Keep -and -not $NoRebuild) {
    docker compose down -v
    if ($createdEnv) { Remove-Item -Force $envFile }
  }
  Pop-Location
}
exit $code
