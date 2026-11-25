#Requires -Version 5.1
<#
.SYNOPSIS
  定时任务入口：请求 board 解析 Current Sprint 的 tag 并启动 daily-runner。
  需保证 sprint-board 开发服务（默认 5300）在跑。
#>
param(
    [string]$BoardUrl
)

$ErrorActionPreference = "Stop"
$runnerRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $BoardUrl) {
    $cronJob = Join-Path $runnerRoot "cron-job.json"
    if (Test-Path -LiteralPath $cronJob) {
        try {
            $cj = Get-Content -LiteralPath $cronJob -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($cj.boardUrl) { $BoardUrl = [string]$cj.boardUrl }
        }
        catch { }
    }
}
if (-not $BoardUrl) { $BoardUrl = "http://127.0.0.1:5300" }

$uri = "$($BoardUrl.TrimEnd('/'))/api/cron/run"
Write-Host "POST $uri"
try {
    $res = Invoke-RestMethod -Method Post -Uri $uri -ContentType "application/json; charset=utf-8" -Body "{}" -TimeoutSec 120
    $res | ConvertTo-Json -Depth 6
    if ($res.ok -eq $false) { exit 1 }
    exit 0
}
catch {
    Write-Host "ERROR: board 未响应或执行失败: $($_.Exception.Message)"
    Write-Host "请先启动 gitea-sprint-board（start.bat / 端口 5300）"
    exit 1
}
