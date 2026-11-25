#Requires -Version 5.1
param(
    [switch]$DryRun,
    [switch]$StopBeforePush,
    [string]$ConfigPath,
    [int]$Throttle,
    # 必须由 board 传入；runner 自身不再筛选 / 读取 cron-job.json
    [Parameter(Mandatory = $true)]
    [string[]]$Tags
)

$ErrorActionPreference = "Stop"
$runnerRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $runnerRoot "lib.ps1")

if (-not $ConfigPath) {
    $ConfigPath = Join-Path $runnerRoot "config.yaml"
}
$Config = Read-RunnerConfig -ConfigPath $ConfigPath
$Config.runnerRoot = $runnerRoot -replace '\\', '/'
if ($PSBoundParameters.ContainsKey("Throttle") -and $Throttle -gt 0) {
    $Config.throttle = $Throttle
}

$selectedTags = @($Tags | Where-Object { $_ -and "$_".Trim() } | ForEach-Object { "$_".Trim() } | Select-Object -Unique)
if ($selectedTags.Count -eq 0) {
    Write-Host "No tags passed from board. Nothing to run."
    exit 0
}

$jobs = Add-UseWorktreeFlags -Jobs (Get-MapJobs -MapPath $Config.mapPath -RunnerRoot $runnerRoot)
$jobs = @($jobs | Where-Object { $selectedTags -contains $_.tag })
Write-Host "Tags from board: $($selectedTags -join ', ')"

if ($jobs.Count -eq 0) {
    Write-Host "No valid mappings for passed tags."
    exit 0
}

$day = Get-Date -Format "yyyy-MM-dd"
$logDir = Join-Path $runnerRoot "logs\$day"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$summaryPath = Join-Path $logDir "summary.md"
# 各 run-one 自行清理对应 tag 当日文件

$dryFlag = $DryRun.IsPresent -or [bool]$Config.dryRun
$stopFlag = $StopBeforePush.IsPresent -or [bool]$Config.stopBeforePush
Write-Host "Jobs=$($jobs.Count) throttle=$($Config.throttle) dryRun=$dryFlag"

$runOne = Join-Path $runnerRoot "run-one.ps1"
$max = [Math]::Max(1, [int]$Config.throttle)
$pool = [runspacefactory]::CreateRunspacePool(1, $max)
$pool.Open()
$workers = New-Object System.Collections.Generic.List[object]

foreach ($j in $jobs) {
    $ps = [powershell]::Create()
    $ps.RunspacePool = $pool
    [void]$ps.AddScript({
        param($runOnePath, $tag, $dry, $stop, $cfgPath)
        $argList = New-Object System.Collections.Generic.List[string]
        [void]$argList.Add("-NoProfile")
        [void]$argList.Add("-ExecutionPolicy")
        [void]$argList.Add("Bypass")
        [void]$argList.Add("-File")
        [void]$argList.Add($runOnePath)
        [void]$argList.Add("-Tag")
        [void]$argList.Add($tag)
        [void]$argList.Add("-ConfigPath")
        [void]$argList.Add($cfgPath)
        if ($dry) {
            [void]$argList.Add("-DryRun")
        }
        if ($stop) {
            [void]$argList.Add("-StopBeforePush")
        }
        $p = Start-Process -FilePath "powershell.exe" -ArgumentList $argList.ToArray() -Wait -PassThru -NoNewWindow
        return [pscustomobject]@{ tag = $tag; exitCode = $p.ExitCode }
    })
    [void]$ps.AddArgument($runOne)
    [void]$ps.AddArgument([string]$j.tag)
    [void]$ps.AddArgument([bool]$dryFlag)
    [void]$ps.AddArgument([bool]$stopFlag)
    [void]$ps.AddArgument($ConfigPath)
    $workers.Add([pscustomobject]@{
            tag    = [string]$j.tag
            pipe   = $ps
            handle = $ps.BeginInvoke()
        })
}

$results = @()
foreach ($w in $workers) {
    $invokeOut = $w.pipe.EndInvoke($w.handle)
    $w.pipe.Dispose()

    $safe = ConvertTo-SafeTag $w.tag
    $rj = Join-Path $logDir "$safe.result.json"
    if (Test-Path -LiteralPath $rj) {
        $results += Get-Content -LiteralPath $rj -Raw -Encoding UTF8 | ConvertFrom-Json
    }
    else {
        $code = $null
        if ($invokeOut) { $code = $invokeOut[0].exitCode }
        $results += [pscustomobject]@{
            tag       = $w.tag
            status    = "failed"
            detail    = "missing result.json exit=$code"
            agentRoot = ""
        }
    }
}

$pool.Close()
$pool.Dispose()

$lines = New-Object System.Collections.Generic.List[string]
[void]$lines.Add("# Daily runner summary ($day)")
[void]$lines.Add("")
[void]$lines.Add("| tag | status | detect | issues | detail |")
[void]$lines.Add("|-----|--------|--------|--------|--------|")
foreach ($r in $results) {
    $issueText = ""
    if ($r.detected) {
        $parts = @()
        foreach ($iss in @($r.detected)) {
            $parts += ("#{0} {1}" -f $iss.number, $iss.title)
        }
        $issueText = ($parts -join "; ")
    }
    elseif ($r.detectStatus -eq "empty") {
        $issueText = "(none)"
    }
    elseif ($r.detectMessage) {
        $issueText = $r.detectMessage
    }
    [void]$lines.Add("| $($r.tag) | $($r.status) | $($r.detectStatus) | $issueText | $($r.detail) |")
}
$ok = @($results | Where-Object { $_.status -eq "ok" }).Count
$fail = @($results | Where-Object { $_.status -ne "ok" }).Count
[void]$lines.Add("")
[void]$lines.Add("ok=$ok fail=$fail total=$($results.Count)")
[void]$lines.Add("")
[void]$lines.Add("## Detected issues (detail)")
foreach ($r in $results) {
    [void]$lines.Add("")
    [void]$lines.Add("### $($r.tag)")
    if ($r.detected -and @($r.detected).Count -gt 0) {
        foreach ($iss in @($r.detected)) {
            $labs = @()
            if ($iss.labels) { $labs = @($iss.labels) }
            [void]$lines.Add(("- #{0} {1} (labels: {2})" -f $iss.number, $iss.title, ($labs -join ", ")))
        }
    }
    else {
        $msg = $r.detectMessage
        if (-not $msg) { $msg = $r.detail }
        [void]$lines.Add("- $msg")
    }
}
$lines | Set-Content -LiteralPath $summaryPath -Encoding UTF8

Write-Host ""
Write-Host "======== DETECTED ISSUES ========"
foreach ($r in $results) {
    Write-Host ("[{0}] detect={1}" -f $r.tag, $r.detectStatus)
    if ($r.detected -and @($r.detected).Count -gt 0) {
        foreach ($iss in @($r.detected)) {
            Write-Host ("  #{0} {1}" -f $iss.number, $iss.title)
        }
    }
    else {
        $msg = $r.detectMessage
        if (-not $msg) { $msg = $r.detail }
        Write-Host "  $msg"
    }
}
Write-Host "================================="
Write-Host "Summary: $summaryPath (ok=$ok fail=$fail)"
if ($fail -gt 0) { exit 1 }
exit 0
