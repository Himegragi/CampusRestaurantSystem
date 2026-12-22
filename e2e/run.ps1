# 從乾淨狀態重新啟動整個系統並執行端對端驗收。
# 用法：在 e2e/ 下執行 .\run.ps1 [-Keep] [-- playwright 參數]
#   -Keep：測完不關閉系統、不刪除自動建立的 e2e/.env
param(
  [switch]$Keep,
  [Parameter(ValueFromRemainingArguments = $true)] [string[]]$PwArgs
)
# 不用 'Stop'：Windows PowerShell 5.1 在輸出被重新導向時，會把 docker 寫到 stderr 的進度訊息當成錯誤而中止。
# 改為逐一檢查原生指令的結束碼。
$ErrorActionPreference = 'Continue'
$code = 1
$root = Split-Path -Parent $PSScriptRoot
$dockerBin = 'D:\Docker\DockerDesktop\resources\bin'
if ((Test-Path $dockerBin) -and ($env:Path -notlike "*$dockerBin*")) { $env:Path = "$dockerBin;$env:Path" }

$envFile = Join-Path $PSScriptRoot '.env'
$compose = @('compose', '-p', 'campus-restaurant-e2e', '--env-file', $envFile, '-f', (Join-Path $root 'compose.yaml'), '-f', (Join-Path $PSScriptRoot 'compose.yaml'))
$createdEnv = $false
$composeReady = $false
Push-Location $root
try {
  if (-not (Test-Path $envFile)) {
    $bytes = New-Object byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $secret = -join ($bytes | ForEach-Object { $_.ToString('x2') })
    $lines = (Get-Content -Encoding UTF8 (Join-Path $root '.env.example')) -replace '^LOGIN_CODE_SECRET=.*', "LOGIN_CODE_SECRET=$secret"
    $stream = [IO.File]::Open($envFile, [IO.FileMode]::CreateNew)
    if (-not $stream) { throw '建立驗收用 e2e/.env 失敗' }
    $createdEnv = $true
    try {
      $data = [Text.Encoding]::UTF8.GetBytes(($lines -join "`n") + "`n")
      $stream.Write($data, 0, $data.Length)
    } finally {
      $stream.Dispose()
    }
  }
  $composeReady = $true
  docker @compose down -v
  if ($LASTEXITCODE -ne 0) { throw 'docker compose down 失敗' }
  docker @compose up --build -d --wait
  if ($LASTEXITCODE -ne 0) { throw 'docker compose up 失敗' }

  Set-Location (Join-Path $root 'e2e')
  if (-not (Test-Path node_modules)) { npm ci; if ($LASTEXITCODE -ne 0) { throw 'npm ci 失敗' } }
  npx playwright test @PwArgs
  $code = $LASTEXITCODE
} finally {
  Set-Location $root
  if (-not $Keep) {
    if ($composeReady) { docker @compose down -v }
    if ($createdEnv) { Remove-Item -Force $envFile }
  }
  Pop-Location
}
exit $code
