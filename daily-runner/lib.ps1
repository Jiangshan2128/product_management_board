# Shared helpers for daily-runner (Windows PowerShell 5.1+)

function Get-RunnerRoot {
    return Split-Path -Parent $PSCommandPath
}

function Read-RunnerConfig {
    param([string]$ConfigPath)
    if (-not $ConfigPath) {
        $ConfigPath = Join-Path (Get-RunnerRoot) "config.yaml"
    }
    $cfg = @{
        schedule            = "09:00"
        throttle            = 2
        maxIssuesPerMapping = 1
        maxAttempts         = 3
        inProgressLabel     = "sprint/current"
        reviewLabel         = "review"
        blockedLabel        = "blocked"
        dryRun              = $false
        stopBeforePush      = $false
        forceAllow          = $true
        runnerRoot          = "E:/aaa_Ada/project/daily-runner"
        worktreeRoot        = "E:/yang_x/workSpace-worktree"
        agentBin            = "cursor-agent"
        mapPath             = "C:/Users/Alpha/.agents/gitea-workspace-map.yaml"
        skillPath           = "C:/Users/Alpha/.agents/skills/gitea-issue-execute/SKILL.md"
        executeRefPath      = "E:/aaa_Ada/project/daily-runner/references/execute-issue.md"
        detectedJsonRefPath = "E:/aaa_Ada/project/daily-runner/references/detected-issues-json.md"
    }
    if (-not (Test-Path -LiteralPath $ConfigPath)) {
        return $cfg
    }
    Get-Content -LiteralPath $ConfigPath -Encoding UTF8 | ForEach-Object {
        $line = $_.Trim()
        if ($line -eq "" -or $line.StartsWith("#")) { return }
        if ($line -notmatch '^([A-Za-z0-9_]+)\s*:\s*(.*)$') { return }
        $k = $Matches[1]
        $v = $Matches[2].Trim().Trim('"').Trim("'")
        switch ($k) {
            "throttle" { $cfg.throttle = [int]$v }
            "maxIssuesPerMapping" { $cfg.maxIssuesPerMapping = [int]$v }
            "maxAttempts" { $cfg.maxAttempts = [Math]::Max(1, [int]$v) }
            "dryRun" { $cfg.dryRun = ($v -eq "true") }
            "stopBeforePush" { $cfg.stopBeforePush = ($v -eq "true") }
            "forceAllow" { $cfg.forceAllow = ($v -eq "true") }
            "schedule" { $cfg.schedule = $v }
            "inProgressLabel" { $cfg.inProgressLabel = $v }
            "reviewLabel" { $cfg.reviewLabel = $v }
            "blockedLabel" { $cfg.blockedLabel = $v }
            "runnerRoot" { $cfg.runnerRoot = $v }
            "worktreeRoot" { $cfg.worktreeRoot = $v }
            "agentBin" { $cfg.agentBin = $v }
            "mapPath" { $cfg.mapPath = $v }
            "skillPath" { $cfg.skillPath = $v }
            "executeRefPath" { $cfg.executeRefPath = $v }
            "detectedJsonRefPath" { $cfg.detectedJsonRefPath = $v }
        }
    }
    return $cfg
}

function ConvertTo-NormalizedPath {
    param([string]$Path)
    if ([string]::IsNullOrWhiteSpace($Path)) { return "" }
    $full = [System.IO.Path]::GetFullPath(($Path -replace '/', '\'))
    return $full.TrimEnd('\').ToLowerInvariant()
}

function ConvertTo-SafeTag {
    param([string]$Tag)
    $s = $Tag -replace '[<>:"/\\|?*]', '_'
    $s = $s -replace '\s+', '_'
    return $s
}

function Clear-AllRunnerLogs {
    param([Parameter(Mandatory = $true)][string]$RunnerRoot)
    $logsRoot = Join-Path ($RunnerRoot -replace '/', '\') "logs"
    if (Test-Path -LiteralPath $logsRoot) {
        Remove-Item -LiteralPath $logsRoot -Recurse -Force -ErrorAction Stop
    }
    New-Item -ItemType Directory -Force -Path $logsRoot | Out-Null
}

function Clear-TagRunnerLogs {
    param(
        [Parameter(Mandatory = $true)][string]$LogDir,
        [Parameter(Mandatory = $true)][string]$SafeTag
    )
    New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
    foreach ($ext in @(".log", ".result.json", ".prompt.md")) {
        $p = Join-Path $LogDir ($SafeTag + $ext)
        if (Test-Path -LiteralPath $p) {
            Remove-Item -LiteralPath $p -Force -ErrorAction Stop
        }
    }
}

function Get-MapJobs {
    param([string]$MapPath, [string]$RunnerRoot)
    $parser = Join-Path $RunnerRoot "parse_map.py"
    # PS 5.1 捕获 python stdout 易弄乱中文；改写 UTF-8 文件再读
    $tmp = Join-Path $env:TEMP ("daily-runner-map-{0}.json" -f [guid]::NewGuid().ToString("n"))
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    & python $parser $MapPath $tmp
    $code = $LASTEXITCODE
    $ErrorActionPreference = $prevEap
    if ($code -ne 0 -or -not (Test-Path -LiteralPath $tmp)) {
        Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
        throw "parse_map.py failed ($code)"
    }
    $raw = Get-Content -LiteralPath $tmp -Raw -Encoding UTF8
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
    $items = $raw | ConvertFrom-Json
    if ($null -eq $items) { return @() }
    if ($items -isnot [System.Array]) { $items = @($items) }
    return $items
}

function Add-UseWorktreeFlags {
    param([object[]]$Jobs)
    $groups = @{}
    foreach ($j in $Jobs) {
        $key = ConvertTo-NormalizedPath $j.workspace
        if (-not $groups.ContainsKey($key)) { $groups[$key] = 0 }
        $groups[$key]++
    }
    $out = @()
    foreach ($j in $Jobs) {
        $key = ConvertTo-NormalizedPath $j.workspace
        $useWt = $groups[$key] -ge 2
        $out += [pscustomobject]@{
            tag         = [string]$j.tag
            repo        = [string]$j.repo
            workspace   = ([string]$j.workspace) -replace '\\', '/'
            branch      = [string]$j.branch
            notes       = [string]$j.notes
            useWorktree = $useWt
        }
    }
    return $out
}

function ConvertTo-WinCommandArg {
    param([AllowNull()][string]$Value)
    if ($null -eq $Value) { return '""' }
    $s = [string]$Value
    if ($s -notmatch '[\s"]') { return $s }
    return '"' + ($s.Replace('"', '""')) + '"'
}

function Invoke-CursorAgentUtf8 {
    <#
    .SYNOPSIS
      以 UTF-8 解码 cursor-agent 标准输出，避免中文 title 在 PS 5.1 管道里被系统代码页弄乱。
    #>
    param(
        [Parameter(Mandatory = $true)][string]$AgentBin,
        [Parameter(Mandatory = $true)][string[]]$ArgumentList,
        [Parameter(Mandatory = $true)][string]$OutputPath
    )
    $utf8 = New-Object System.Text.UTF8Encoding $false
    $cmdInfo = Get-Command $AgentBin -ErrorAction Stop
    $source = $cmdInfo.Source
    $quotedArgs = ($ArgumentList | ForEach-Object { ConvertTo-WinCommandArg ([string]$_) }) -join ' '

    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $false
    $psi.CreateNoWindow = $true
    $psi.StandardOutputEncoding = $utf8

    # 经 cmd 合并 stderr，并先 chcp 65001，减少子进程按 OEM 页输出的概率
    if ($source -match '\.(cmd|bat)$') {
        $psi.FileName = $env:ComSpec
        $psi.Arguments = "/c chcp 65001>nul & " + (ConvertTo-WinCommandArg $source) + " " + $quotedArgs + " 2>&1"
    }
    elseif ($source -match '\.ps1$') {
        $psExe = (Get-Command powershell.exe -ErrorAction Stop).Source
        $psi.FileName = $env:ComSpec
        $inner = (ConvertTo-WinCommandArg $psExe) + " -NoProfile -ExecutionPolicy Bypass -File " +
            (ConvertTo-WinCommandArg $source) + " " + $quotedArgs
        $psi.Arguments = "/c chcp 65001>nul & " + $inner + " 2>&1"
    }
    else {
        $psi.FileName = $env:ComSpec
        $psi.Arguments = "/c chcp 65001>nul & " + (ConvertTo-WinCommandArg $source) + " " + $quotedArgs + " 2>&1"
    }

    $proc = New-Object System.Diagnostics.Process
    $proc.StartInfo = $psi
    [void]$proc.Start()
    $text = $proc.StandardOutput.ReadToEnd()
    $proc.WaitForExit()
    [System.IO.File]::WriteAllText($OutputPath, $text, $utf8)
    return [pscustomobject]@{
        ExitCode = $proc.ExitCode
        Text     = $text
    }
}

function Invoke-Git {
    param(
        [Parameter(Mandatory = $true)][string[]]$GitArgs,
        [switch]$AllowFail
    )
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $output = & git @GitArgs 2>&1
    $code = $LASTEXITCODE
    $ErrorActionPreference = $prev
    $text = ($output | ForEach-Object { "$_" }) -join "`n"
    if (-not $AllowFail -and $code -ne 0) {
        throw "git $($GitArgs -join ' ') failed ($code): $text"
    }
    return [pscustomobject]@{ ExitCode = $code; Text = $text }
}

function Test-GitClean {
    param([string]$RepoPath)
    $r = Invoke-Git -GitArgs @("-C", $RepoPath, "status", "--porcelain") -AllowFail
    if ($r.ExitCode -ne 0) {
        return $false
    }
    return [string]::IsNullOrWhiteSpace($r.Text.Trim())
}

function Get-CurrentBranch {
    param([string]$RepoPath)
    $r = Invoke-Git -GitArgs @("-C", $RepoPath, "branch", "--show-current") -AllowFail
    if ($r.ExitCode -ne 0) { return "" }
    return $r.Text.Trim()
}

function Test-WorktreeRegistered {
    param([string]$MapWs, [string]$WtPath)
    $fullWtNorm = ConvertTo-NormalizedPath $WtPath
    $listed = Invoke-Git -GitArgs @("-C", $MapWs, "worktree", "list", "--porcelain") -AllowFail
    foreach ($line in ($listed.Text -split "`n")) {
        $t = $line.Trim()
        if ($t.StartsWith("worktree ")) {
            $listedPath = ConvertTo-NormalizedPath ($t.Substring("worktree ".Length).Trim())
            if ($listedPath -eq $fullWtNorm) { return $true }
        }
        if ($t -match '^[A-Za-z]:[\\/]' -or $t.StartsWith("/")) {
            $first = ($t -split '\s+')[0]
            if ((ConvertTo-NormalizedPath $first) -eq $fullWtNorm) { return $true }
        }
    }
    return $false
}

function Enter-RepoFileLock {
    param(
        [Parameter(Mandatory = $true)][string]$MapWs,
        [Parameter(Mandatory = $true)][string]$RunnerRoot,
        [int]$TimeoutSec = 180
    )
    $lockDir = Join-Path ($RunnerRoot -replace '/', '\') "locks"
    New-Item -ItemType Directory -Force -Path $lockDir | Out-Null
    $key = ConvertTo-NormalizedPath $MapWs
    $hash = [BitConverter]::ToString(
        [System.Security.Cryptography.SHA256]::Create().ComputeHash(
            [System.Text.Encoding]::UTF8.GetBytes($key)
        )
    ).Replace("-", "").Substring(0, 16)
    $lockPath = Join-Path $lockDir "repo-$hash.lock"

    # 清理主仓残留的 git config.lock（并行 checkout 崩溃后常见）
    $gitConfigLock = Join-Path $MapWs ".git\config.lock"
    if (Test-Path -LiteralPath $gitConfigLock) {
        $age = (Get-Date) - (Get-Item -LiteralPath $gitConfigLock).LastWriteTime
        if ($age.TotalSeconds -gt 30) {
            Remove-Item -LiteralPath $gitConfigLock -Force -ErrorAction SilentlyContinue
        }
    }

    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    while ($true) {
        try {
            $fs = [System.IO.File]::Open(
                $lockPath,
                [System.IO.FileMode]::OpenOrCreate,
                [System.IO.FileAccess]::ReadWrite,
                [System.IO.FileShare]::None
            )
            return $fs
        }
        catch {
            if ($sw.Elapsed.TotalSeconds -ge $TimeoutSec) {
                throw "timeout waiting for repo lock: $MapWs"
            }
            Start-Sleep -Milliseconds 250
        }
    }
}

function Sync-WorktreeBase {
    # 避免 checkout -B（会写 .git/config upstream，同仓并行易锁冲突）
    param(
        [string]$WtPath,
        [string]$LocalBase,
        [string]$OriginRef
    )
    $cur = Get-CurrentBranch $WtPath
    if ($cur -ne $LocalBase) {
        $co = Invoke-Git -GitArgs @("-C", $WtPath, "checkout", $LocalBase) -AllowFail
        if ($co.ExitCode -ne 0) {
            [void](Invoke-Git -GitArgs @("-C", $WtPath, "checkout", "-B", $LocalBase, $OriginRef))
            return
        }
    }
    [void](Invoke-Git -GitArgs @("-C", $WtPath, "reset", "--hard", $OriginRef))
}

function Initialize-AgentRoot {
    param(
        [Parameter(Mandatory = $true)]$Job,
        [Parameter(Mandatory = $true)]$Config
    )

    $mapWs = ($Job.workspace -replace '/', '\')
    if (-not (Test-Path -LiteralPath $mapWs)) {
        throw "workspace missing: $mapWs"
    }

    # 同主仓的 fetch/worktree/config 写操作必须串行，否则 config.lock 冲突
    $lockFs = Enter-RepoFileLock -MapWs $mapWs -RunnerRoot $Config.runnerRoot
    try {
        if (-not $Job.useWorktree) {
            [void](Invoke-Git -GitArgs @("-C", $mapWs, "fetch", "--all", "--prune"))
            if (-not (Test-GitClean $mapWs)) {
                throw "dirty workspace (skip): $mapWs"
            }
            [void](Invoke-Git -GitArgs @("-C", $mapWs, "checkout", $Job.branch))
            $pull = Invoke-Git -GitArgs @("-C", $mapWs, "pull", "--ff-only") -AllowFail
            if ($pull.ExitCode -ne 0) {
                Write-Warning "pull warning: $($pull.Text)"
            }
            return [pscustomobject]@{
                AgentRoot       = ($mapWs -replace '\\', '/')
                BaseLocalBranch = $Job.branch
            }
        }

        $safe = ConvertTo-SafeTag $Job.tag
        $wtRoot = ($Config.worktreeRoot -replace '/', '\')
        New-Item -ItemType Directory -Force -Path $wtRoot | Out-Null
        $wtPath = Join-Path $wtRoot $safe
        $localBase = "daily/$($Job.tag)/base"
        $originRef = "origin/$($Job.branch)"

        [void](Invoke-Git -GitArgs @("-C", $mapWs, "fetch", "--all", "--prune"))

        $already = Test-WorktreeRegistered -MapWs $mapWs -WtPath $wtPath

        if (-not $already) {
            if (Test-Path -LiteralPath $wtPath) {
                [void](Invoke-Git -GitArgs @("-C", $mapWs, "worktree", "prune") -AllowFail)
                [void](Invoke-Git -GitArgs @("-C", $mapWs, "worktree", "repair") -AllowFail)
                $already = Test-WorktreeRegistered -MapWs $mapWs -WtPath $wtPath
                if (-not $already) {
                    Remove-Item -LiteralPath $wtPath -Recurse -Force -ErrorAction Stop
                    [void](Invoke-Git -GitArgs @("-C", $mapWs, "worktree", "add", "-B", $localBase, $wtPath, $originRef))
                }
            }
            else {
                [void](Invoke-Git -GitArgs @("-C", $mapWs, "worktree", "add", "-B", $localBase, $wtPath, $originRef))
            }
        }

        if ($already -or (Test-WorktreeRegistered -MapWs $mapWs -WtPath $wtPath)) {
            $cur = Get-CurrentBranch $wtPath
            $clean = Test-GitClean $wtPath
            $isFeature = $cur -match '^(feature|bugfix|chore)/'
            if ($clean -and -not $isFeature) {
                Sync-WorktreeBase -WtPath $wtPath -LocalBase $localBase -OriginRef $originRef
            }
        }

        return [pscustomobject]@{
            AgentRoot       = ($wtPath -replace '\\', '/')
            BaseLocalBranch = $localBase
        }
    }
    finally {
        if ($lockFs) {
            $lockFs.Close()
            $lockFs.Dispose()
        }
    }
}

function Get-AllowedIssueNumbersForTag {
    param(
        [Parameter(Mandatory = $true)][string]$Tag,
        [Parameter(Mandatory = $true)][string]$RunnerRoot
    )
    $path = Join-Path ($RunnerRoot -replace '/', '\') "cron-selection.json"
    if (-not (Test-Path -LiteralPath $path)) { return @() }
    try {
        $raw = Get-Content -LiteralPath $path -Raw -Encoding UTF8
        if ($raw.Length -gt 0 -and [int][char]$raw[0] -eq 0xFEFF) { $raw = $raw.Substring(1) }
        $obj = $raw | ConvertFrom-Json
        $nums = New-Object System.Collections.Generic.List[int]
        foreach ($iss in @($obj.issues)) {
            if ([string]$iss.tag -ne $Tag) { continue }
            $n = 0
            if ([int]::TryParse([string]$iss.number, [ref]$n) -and $n -gt 0) {
                if (-not $nums.Contains($n)) { [void]$nums.Add($n) }
            }
        }
        return @($nums)
    }
    catch {
        return @()
    }
}

function Build-AgentPrompt {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]$Job,
        [Parameter(Mandatory = $true)]$Config,
        [Parameter(Mandatory = $true)][string]$AgentRoot,
        [Parameter(Mandatory = $true)][string]$BaseLocalBranch,
        [bool]$DryRunOverride,
        [bool]$StopBeforePushOverride
    )
    $tplPath = Join-Path ($Config.runnerRoot -replace '/', '\') "prompt-template.md"
    $tpl = Get-Content -LiteralPath $tplPath -Raw -Encoding UTF8
    $dry = if ($PSBoundParameters.ContainsKey("DryRunOverride")) { $DryRunOverride } else { [bool]$Config.dryRun }
    $stop = if ($PSBoundParameters.ContainsKey("StopBeforePushOverride")) { $StopBeforePushOverride } else { [bool]$Config.stopBeforePush }

    $allowed = @(Get-AllowedIssueNumbersForTag -Tag ([string]$Job.tag) -RunnerRoot ([string]$Config.runnerRoot))
    $maxIssues = [int]$Config.maxIssuesPerMapping
    if ($allowed.Count -gt 0) {
        $maxIssues = [Math]::Max($maxIssues, $allowed.Count)
    }
    $allowedStr = if ($allowed.Count -gt 0) { ($allowed -join ',') } else { "" }

    $map = @{
        "{{TAG}}"               = $Job.tag
        "{{REPO}}"              = $Job.repo
        "{{BRANCH}}"            = $Job.branch
        "{{AGENT_ROOT}}"        = $AgentRoot
        "{{BASE_LOCAL_BRANCH}}" = $BaseLocalBranch
        "{{IN_PROGRESS_LABEL}}" = $Config.inProgressLabel
        "{{REVIEW_LABEL}}"      = $Config.reviewLabel
        "{{BLOCKED_LABEL}}"     = $Config.blockedLabel
        "{{MAX_ISSUES}}"        = [string]$maxIssues
        "{{ALLOWED_ISSUE_NUMBERS}}" = $allowedStr
        "{{DRY_RUN}}"           = ($(if ($dry) { "true" } else { "false" }))
        "{{STOP_BEFORE_PUSH}}"  = ($(if ($stop) { "true" } else { "false" }))
        "{{SKILL_PATH}}"        = ($Config.skillPath -replace '\\', '/')
        "{{EXECUTE_REF_PATH}}"  = ($Config.executeRefPath -replace '\\', '/')
        "{{DETECTED_JSON_REF_PATH}}" = ($Config.detectedJsonRefPath -replace '\\', '/')
    }
    foreach ($k in $map.Keys) {
        $tpl = $tpl.Replace($k, $map[$k])
    }
    return $tpl
}
