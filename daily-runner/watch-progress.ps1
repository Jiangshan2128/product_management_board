#Requires -Version 5.1
<#
.SYNOPSIS
  监视当日各 mapping 的 agent 进度（日志尾部 + result 状态）。
.EXAMPLE
  .\watch-progress.ps1
  .\watch-progress.ps1 -Tag HJ01-handsend
  .\watch-progress.ps1 -Follow
#>
param(
    [string]$Tag,
    [switch]$Follow,
    [int]$IntervalSeconds = 3,
    [string]$Day = (Get-Date -Format "yyyy-MM-dd")
)

$ErrorActionPreference = "Stop"
$runnerRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$logDir = Join-Path $runnerRoot "logs\$Day"

if (-not (Test-Path -LiteralPath $logDir)) {
    Write-Host "尚无日志目录: $logDir"
    Write-Host "先在另一个窗口运行: .\run-all.ps1 -DryRun"
    exit 1
}

function Get-SafeTag([string]$t) {
    ($t -replace '[<>:"/\\|?*]', '_' -replace '\s+', '_')
}

function Show-Snapshot {
    Clear-Host
    Write-Host "=== daily-runner progress  $Day  $(Get-Date -Format 'HH:mm:ss') ==="
    Write-Host "logDir: $logDir"
    Write-Host ""

    $files = Get-ChildItem -LiteralPath $logDir -Filter "*.log" | Sort-Object Name
    if ($Tag) {
        $safe = Get-SafeTag $Tag
        $files = @($files | Where-Object { $_.BaseName -eq $safe })
    }
    if (-not $files -or $files.Count -eq 0) {
        Write-Host "(还没有 .log 文件)"
        return
    }

    foreach ($f in $files) {
        $name = $f.BaseName
        $rj = Join-Path $logDir "$name.result.json"
        $status = "running"
        $detail = ""
        $issues = ""
        if (Test-Path -LiteralPath $rj) {
            try {
                $r = Get-Content -LiteralPath $rj -Raw -Encoding UTF8 | ConvertFrom-Json
                $status = [string]$r.status
                $detail = [string]$r.detail
                if ($r.detectStatus) { $detail = "detect=$($r.detectStatus); $detail" }
                if ($r.detected) {
                    $parts = @()
                    foreach ($iss in @($r.detected)) {
                        $parts += ("#{0}" -f $iss.number)
                    }
                    $issues = $parts -join ","
                }
            }
            catch {
                $status = "result-parse-error"
            }
        }

        Write-Host ("---- {0}  [{1}] {2} {3}" -f $name, $status, $detail, $(if ($issues) { "issues=$issues" } else { "" }))
        # 最近若干非空行
        $tail = Get-Content -LiteralPath $f.FullName -Tail 12 -ErrorAction SilentlyContinue
        foreach ($line in $tail) {
            if ([string]::IsNullOrWhiteSpace($line)) { continue }
            Write-Host ("  {0}" -f $line)
        }
        Write-Host ""
    }

    $summary = Join-Path $logDir "summary.md"
    if (Test-Path -LiteralPath $summary) {
        Write-Host "summary 已生成: $summary"
    }
}

if ($Follow) {
    while ($true) {
        Show-Snapshot
        Start-Sleep -Seconds $IntervalSeconds
    }
}
else {
    Show-Snapshot
    Write-Host "提示: 持续刷新用  .\watch-progress.ps1 -Follow"
    Write-Host "      只看一个 tag: .\watch-progress.ps1 -Tag T131-online -Follow"
}
