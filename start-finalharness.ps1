# FinalHarness 一键启动脚本（Windows PowerShell 5.1+ / PowerShell 7+）
# 用法：
#   start-finalharness.bat               双击或直接运行，自动安装/构建并启动 Web，浏览器自动打开
#   start-finalharness.bat --port 8080   透传 dsh web 参数
#   设置环境变量 FINALHARNESS_REBUILD=1   强制重新构建产物后再启动
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $Root
$env:DSH_TELEMETRY_DISABLED = '1'
# 自动电脑操作的原生助手需要 .NET SDK；用户目录安装了 SDK 时优先使用，避免只找到了运行时。
$localDotnet = Join-Path $env:USERPROFILE '.dotnet'
if (Test-Path -LiteralPath (Join-Path $localDotnet 'dotnet.exe')) {
  $env:DOTNET_ROOT = $localDotnet
  $env:PATH = "$localDotnet;$env:PATH"
}
$DshArgs = @($args)

function Pause-OnError([string]$Message) {
  Write-Host ''
  Write-Host $Message -ForegroundColor Red
  Read-Host '按回车键退出'
}

Write-Host ''
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host '  FinalHarness 一键启动' -ForegroundColor Cyan
Write-Host '============================================================' -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Pause-OnError '[错误] 未检测到 Node.js，请先安装 Node.js 24 或更高版本并加入 PATH。'
  exit 1
}
if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
  Pause-OnError '[错误] 未检测到 pnpm，请先执行：npm install -g pnpm@11.28.5'
  exit 1
}
$nodeVersion = (& node --version 2>$null)
Write-Host "Node.js: $nodeVersion"

if (-not (Test-Path -LiteralPath (Join-Path $Root 'node_modules\.modules.yaml'))) {
  Write-Host '[1/3] 首次使用，正在安装依赖，请稍候...' -ForegroundColor Yellow
  & pnpm install --frozen-lockfile
  if ($LASTEXITCODE -ne 0) {
    Pause-OnError '[错误] 依赖安装失败，请检查网络或 pnpm 配置后重试。'
    exit $LASTEXITCODE
  }
} else {
  Write-Host '[1/3] 依赖已就绪'
}

$needBuild = $false
if ($env:FINALHARNESS_REBUILD -and $env:FINALHARNESS_REBUILD -ne '0') { $needBuild = $true }
$distIndex = Join-Path $Root 'apps\web\dist\index.html'
$sidebarLib = Join-Path $Root 'packages\client\ui-sidebar\lib'
if (-not (Test-Path -LiteralPath $distIndex)) { $needBuild = $true }
if (-not (Test-Path -LiteralPath $sidebarLib)) { $needBuild = $true }
if (-not $needBuild) {
  # Rebuild when any web or client source file is newer than the built web entry.
  $builtAt = (Get-Item -LiteralPath $distIndex).LastWriteTimeUtc
  $sourceLatest = [datetime]::MinValue
  $sourceDirs = @(
    (Join-Path $Root 'apps\web\src'),
    (Join-Path $Root 'apps\web\public'),
    (Join-Path $Root 'packages\*\*\src')
  )
  foreach ($dir in $sourceDirs) {
    foreach ($file in (Get-ChildItem -Path $dir -Recurse -File -ErrorAction SilentlyContinue)) {
      if ($file.LastWriteTimeUtc -gt $sourceLatest) { $sourceLatest = $file.LastWriteTimeUtc }
    }
  }
  $sourceFiles = @(
    (Join-Path $Root 'apps\web\index.html'),
    (Join-Path $Root 'packages\*\*\package.json')
  )
  foreach ($pattern in $sourceFiles) {
    foreach ($file in (Get-ChildItem -Path $pattern -File -ErrorAction SilentlyContinue)) {
      if ($file.LastWriteTimeUtc -gt $sourceLatest) { $sourceLatest = $file.LastWriteTimeUtc }
    }
  }
  if ($sourceLatest -gt $builtAt) { $needBuild = $true }
}

if ($needBuild) {
  Write-Host '[2/3] 正在构建应用产物，请稍候...' -ForegroundColor Yellow
  & pnpm run build:artifacts
  if ($LASTEXITCODE -ne 0) {
    Pause-OnError '[错误] 构建失败，请查看上方日志。'
    exit $LASTEXITCODE
  }
} else {
  Write-Host '[2/3] 构建产物已就绪'
}

$extraArgs = @()
$hasPortArg = $false
foreach ($arg in $DshArgs) {
  if ($arg -eq '--port' -or $arg -like '--port=*') { $hasPortArg = $true }
}
if (-not $hasPortArg) {
  $portBusy = $false
  try {
    $connection = Get-NetTCPConnection -LocalPort 3080 -State Listen -ErrorAction Stop | Select-Object -First 1
    if ($null -ne $connection) { $portBusy = $true }
  } catch {
    try {
      $lines = & netstat -ano 2>$null
      if ($lines | Select-String -Pattern ':3080\s' | Select-String -Pattern 'LISTENING') { $portBusy = $true }
    } catch {
      # Port probing is best-effort; a failed probe lets dsh web report its own bind error.
    }
  }
  if ($portBusy) {
    Write-Host '[提示] 端口 3080 已被占用，将改用系统分配的空闲端口。' -ForegroundColor DarkYellow
    $extraArgs += @('--port', '0')
  }
}

Write-Host '[3/3] 正在启动 FinalHarness Web，浏览器会自动打开...' -ForegroundColor Green
Write-Host '      按 Ctrl+C 可停止服务；保持本窗口开启即可继续使用。' -ForegroundColor DarkGray
$launchArgs = @('dsh', 'web') + $extraArgs + $DshArgs
& pnpm @launchArgs
$exitCode = $LASTEXITCODE
if ($exitCode -ne 0) {
  Pause-OnError '[错误] FinalHarness 启动失败，请查看上方日志。'
}
exit $exitCode
