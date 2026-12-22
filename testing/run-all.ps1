# 依序執行白箱、黑箱與無框架測試，各自產生報告。
# 用法：在 testing/ 下執行 .\run-all.ps1 [-Whitebox] [-Blackbox] [-NoFramework]（都不加＝三個都跑）
param(
  [switch]$Whitebox,
  [switch]$Blackbox,
  [switch]$NoFramework
)
$ErrorActionPreference = 'Continue'
if (-not $Whitebox -and -not $Blackbox -and -not $NoFramework) { $Whitebox = $true; $Blackbox = $true; $NoFramework = $true }
$results = @()

if ($Whitebox) {
  Push-Location (Join-Path $PSScriptRoot 'whitebox')
  try {
    if (-not (Test-Path node_modules)) { npm ci --no-audit --no-fund }
    npx vitest run
    $results += [pscustomobject]@{ Suite = '白箱'; ExitCode = $LASTEXITCODE }
  } finally { Pop-Location }
}

if ($Blackbox) {
  & (Join-Path $PSScriptRoot 'blackbox\run.ps1')
  $results += [pscustomobject]@{ Suite = '黑箱'; ExitCode = $LASTEXITCODE }
}

if ($NoFramework) {
  Push-Location (Join-Path $PSScriptRoot 'noframework')
  try {
    node run.mjs
    $results += [pscustomobject]@{ Suite = '無框架'; ExitCode = $LASTEXITCODE }
  } finally { Pop-Location }
}

Write-Host ''
foreach ($r in $results) {
  $verdict = if ($r.ExitCode -eq 0) { '通過' } else { "不通過（exit $($r.ExitCode)）" }
  Write-Host "$($r.Suite)：$verdict"
}
Write-Host '報告：testing/whitebox/results/、testing/blackbox/results/、testing/noframework/results/ 下最新的資料夾'
if ($results | Where-Object { $_.ExitCode -ne 0 }) { exit 1 }
exit 0
