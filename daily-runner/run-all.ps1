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

# board / -File 传入时常用 "a,b,c" 单个字符串，这里统一拆开
$selectedTags = New-Object System.Collections.Generic.List[string]
foreach ($raw in @($Tags)) {
    if (-not $raw) { continue }
    foreach ($part in ([string]$raw).Split(@(',', ';'), [System.StringSplitOptions]::RemoveEmptyEntries)) {
        $t = $part.Trim()
        if ($t -and -not $selectedTags.Contains($t)) {
            [void]$selectedTags.Add($t)
        }
    }
}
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
$maxAttempts = [Math]::Max(1, [int]$Config.maxAttempts)
if ($maxAttempts -lt 1) { $maxAttempts = 3 }
Write-Host "Jobs=$($jobs.Count) throttle=$($Config.throttle) dryRun=$dryFlag maxAttempts=$maxAttempts"

$runOne = Join-Path $runnerRoot "run-one.ps1"
$max = [Math]::Max(1, [int]$Config.throttle)
$pool = [runspacefactory]::CreateRunspacePool(1, $max)
$pool.Open()

function Start-TagWorker {
    param(
        [string]$Tag,
        [int]$Attempt
    )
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
    [void]$ps.AddArgument($Tag)
    [void]$ps.AddArgument([bool]$dryFlag)
    [void]$ps.AddArgument([bool]$stopFlag)
    [void]$ps.AddArgument($ConfigPath)
    return [pscustomobject]@{
        tag     = $Tag
        attempt = $Attempt
        pipe    = $ps
        handle  = $ps.BeginInvoke()
    }
}

function Read-TagResult {
    param(
        [string]$Tag,
        $InvokeOut,
        [int]$Attempt
    )
    $safe = ConvertTo-SafeTag $Tag
    $rj = Join-Path $logDir "$safe.result.json"
    if (Test-Path -LiteralPath $rj) {
        $obj = Get-Content -LiteralPath $rj -Raw -Encoding UTF8 | ConvertFrom-Json
        # 补上尝试次数，便于 summary
        try { $obj | Add-Member -NotePropertyName attempts -NotePropertyValue $Attempt -Force } catch { }
        return $obj
    }
    $code = $null
    if ($InvokeOut) { $code = $InvokeOut[0].exitCode }
    return [pscustomobject]@{
        tag       = $Tag
        status    = "failed"
        detail    = "missing result.json exit=$code attempt=$Attempt/$maxAttempts"
        agentRoot = ""
        attempts  = $Attempt
    }
}

function Test-TagSucceeded {
    param($ResultObj, $ExitCode)
    if ($null -ne $ResultObj -and [string]$ResultObj.status -eq "ok") { return $true }
    if ($null -ne $ExitCode -and [int]$ExitCode -eq 0 -and $null -ne $ResultObj -and [string]$ResultObj.status -ne "failed") {
        return $true
    }
    return $false
}

# 排队调度：失败则重新入队，等有空位再试；同一 tag 最多 maxAttempts 次
$pending = New-Object System.Collections.Generic.Queue[string]
$attemptCount = @{}
foreach ($j in $jobs) {
    $pending.Enqueue([string]$j.tag)
    $attemptCount[[string]$j.tag] = 0
}
$active = New-Object System.Collections.Generic.List[object]
$finished = @{}  # tag -> result

while ($pending.Count -gt 0 -or $active.Count -gt 0) {
    while ($active.Count -lt $max -and $pending.Count -gt 0) {
        $tag = $pending.Dequeue()
        $attemptCount[$tag] = [int]$attemptCount[$tag] + 1
        $n = [int]$attemptCount[$tag]
        if ($n -eq 1) {
            Write-Host ("QUEUE-START tag={0} attempt={1}/{2}" -f $tag, $n, $maxAttempts)
        }
        else {
            Write-Host ("QUEUE-RETRY tag={0} attempt={1}/{2} (slot free)" -f $tag, $n, $maxAttempts)
        }
        $active.Add((Start-TagWorker -Tag $tag -Attempt $n))
    }

    if ($active.Count -eq 0) { break }

    $done = $null
    while ($null -eq $done) {
        # 不能用 @($active)：List[object] 含 PSCustomObject 时会抛 ArgumentException
        foreach ($w in $active.ToArray()) {
            if ($w.handle.IsCompleted) {
                $done = $w
                break
            }
        }
        if ($null -eq $done) {
            Start-Sleep -Milliseconds 400
        }
    }

    $invokeOut = $null
    try {
        $invokeOut = $done.pipe.EndInvoke($done.handle)
    }
    catch {
        Write-Host ("WARN EndInvoke tag={0}: {1}" -f $done.tag, $_.Exception.Message)
    }
    finally {
        $done.pipe.Dispose()
        # List[object].Remove(PSCustomObject) 在 Windows PowerShell 5.1 会抛
        # “Argument types do not match”，改用按下标移除
        for ($i = $active.Count - 1; $i -ge 0; $i--) {
            $cur = $active[$i]
            if ($cur.tag -eq $done.tag -and $cur.attempt -eq $done.attempt) {
                $active.RemoveAt($i)
                break
            }
        }
    }

    $exitCode = $null
    if ($invokeOut) { $exitCode = $invokeOut[0].exitCode }
    $resultObj = Read-TagResult -Tag $done.tag -InvokeOut $invokeOut -Attempt ([int]$done.attempt)
    $ok = Test-TagSucceeded -ResultObj $resultObj -ExitCode $exitCode

    if ($ok) {
        Write-Host ("QUEUE-OK tag={0} attempt={1}/{2}" -f $done.tag, $done.attempt, $maxAttempts)
        $finished[$done.tag] = $resultObj
        continue
    }

    Write-Host ("QUEUE-FAIL tag={0} attempt={1}/{2} exit={3} detail={4}" -f `
            $done.tag, $done.attempt, $maxAttempts, $exitCode, $resultObj.detail)

    if ([int]$attemptCount[$done.tag] -lt $maxAttempts) {
        Write-Host ("QUEUE-REENQUEUE tag={0} waiting for free slot" -f $done.tag)
        $pending.Enqueue($done.tag)
    }
    else {
        Write-Host ("QUEUE-GIVEUP tag={0} after {1} attempts" -f $done.tag, $maxAttempts)
        if (-not $resultObj.detail) {
            $resultObj.detail = "failed after $maxAttempts attempts"
        }
        elseif ([string]$resultObj.detail -notmatch 'attempt=') {
            $resultObj.detail = "$($resultObj.detail); attempts=$maxAttempts/$maxAttempts"
        }
        $finished[$done.tag] = $resultObj
    }
}

$pool.Close()
$pool.Dispose()

# 按原始 jobs 顺序输出
$results = @()
foreach ($j in $jobs) {
    $tag = [string]$j.tag
    if ($finished.ContainsKey($tag)) {
        $results += $finished[$tag]
    }
    else {
        $results += [pscustomobject]@{
            tag       = $tag
            status    = "failed"
            detail    = "no result (scheduler bug)"
            agentRoot = ""
            attempts  = [int]$attemptCount[$tag]
        }
    }
}

$lines = New-Object System.Collections.Generic.List[string]
[void]$lines.Add("# Daily runner summary ($day)")
[void]$lines.Add("")
[void]$lines.Add("| tag | status | attempts | detect | issues | detail |")
[void]$lines.Add("|-----|--------|----------|--------|--------|--------|")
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
    $att = $r.attempts
    if (-not $att) { $att = $attemptCount[[string]$r.tag] }
    if (-not $att) { $att = "-" }
    [void]$lines.Add("| $($r.tag) | $($r.status) | $att/$maxAttempts | $($r.detectStatus) | $issueText | $($r.detail) |")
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
