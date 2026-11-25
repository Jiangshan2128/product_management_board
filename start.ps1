# 启动 Gitea Sprint Board 并打开浏览器
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

if (-not (Test-Path '.\node_modules')) {
  Write-Host '正在安装依赖 (npm install)...'
  npm install
  if ($LASTEXITCODE -ne 0) { throw 'npm install 失败' }
}

# 清理本项目可能占用的旧 Vite 端口探测范围
function Wait-ViteUrl {
  param([int]$TimeoutSec = 30)
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $deadline) {
    foreach ($port in 5173..5185) {
      try {
        $tcp = Test-NetConnection -ComputerName 127.0.0.1 -Port $port -WarningAction SilentlyContinue
        if ($tcp.TcpTestSucceeded) {
          return "http://127.0.0.1:$port/"
        }
      } catch {}
    }
    Start-Sleep -Milliseconds 400
  }
  return $null
}

Write-Host '正在启动开发服务...'
$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $npm) { $npm = Get-Command npm -ErrorAction SilentlyContinue }
if (-not $npm) { throw '未找到 npm，请先安装 Node.js' }

$proc = Start-Process -FilePath $npm.Source -ArgumentList 'run','dev','--','--host','127.0.0.1' `
  -WorkingDirectory $PSScriptRoot -PassThru -WindowStyle Normal

$url = Wait-ViteUrl -TimeoutSec 45
if ($url) {
  Write-Host "服务已就绪: $url"
  Start-Process $url
} else {
  Write-Host '等待超时，请查看 npm 窗口中的地址后手动打开。'
  Start-Process 'http://127.0.0.1:5173/'
}

Write-Host '关闭本窗口不会停止服务；请在 npm 窗口按 Ctrl+C 结束。'
Wait-Process -Id $proc.Id
