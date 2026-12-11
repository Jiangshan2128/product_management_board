#Requires -Version 5.1
param(
    [Parameter(Mandatory = $true)]
    [string]$Tag,

    [switch]$DryRun,
    [switch]$StopBeforePush,
    [string]$ConfigPath
)

$ErrorActionPreference = "Stop"
$runnerRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $runnerRoot "lib.ps1")

if (-not $ConfigPath) {
    $ConfigPath = Join-Path $runnerRoot "config.yaml"
}
$Config = Read-RunnerConfig -ConfigPath $ConfigPath
$Config.runnerRoot = $runnerRoot -replace '\\', '/'

$jobs = Add-UseWorktreeFlags -Jobs (Get-MapJobs -MapPath $Config.mapPath -RunnerRoot $runnerRoot)
$Job = $jobs | Where-Object { $_.tag -eq $Tag } | Select-Object -First 1
if (-not $Job) {
    throw "tag not found in map: $Tag"
}

$day = Get-Date -Format "yyyy-MM-dd"
$logDir = Join-Path $runnerRoot "logs\$day"
$safe = ConvertTo-SafeTag $Tag
# 单 tag 重跑时只清该 tag 当日文件（run-all 会先清空整个 logs）
Clear-TagRunnerLogs -LogDir $logDir -SafeTag $safe
$logFile = Join-Path $logDir "$safe.log"

function Write-Log([string]$msg) {
    $line = "[{0}] {1}" -f (Get-Date -Format "HH:mm:ss"), $msg
    Add-Content -LiteralPath $logFile -Value $line -Encoding UTF8
    Write-Host $line
}

$result = [pscustomobject]@{
    tag       = $Tag
    status    = "failed"
    detail    = ""
    agentRoot = ""
    detected  = @()
    detectStatus = ""
    detectMessage = ""
}

try {
    Write-Log "START tag=$Tag workspace=$($Job.workspace) useWorktree=$($Job.useWorktree)"
    $prep = Initialize-AgentRoot -Job $Job -Config $Config
    $result.agentRoot = $prep.AgentRoot
    Write-Log "AGENT_ROOT=$($prep.AgentRoot) BASE=$($prep.BaseLocalBranch)"

    $dry = $DryRun.IsPresent -or [bool]$Config.dryRun
    $stop = $StopBeforePush.IsPresent -or [bool]$Config.stopBeforePush
    $prompt = Build-AgentPrompt -Job $Job -Config $Config -AgentRoot $prep.AgentRoot `
        -BaseLocalBranch $prep.BaseLocalBranch -DryRunOverride $dry -StopBeforePushOverride $stop

    # 完整 prompt 落盘；经 cmd 传多行 argv 会被截成第一行，导致 agent 只看到角色说明
    $promptFile = Join-Path $logDir "$safe.prompt.md"
    Set-Content -LiteralPath $promptFile -Value $prompt -Encoding UTF8
    $workspacePromptName = ".daily-runner-prompt.md"
    $workspacePromptFile = Join-Path ($prep.AgentRoot -replace '/', '\') $workspacePromptName
    Set-Content -LiteralPath $workspacePromptFile -Value $prompt -Encoding UTF8
    $promptFileUnix = ($promptFile -replace '\\', '/')
    $workspacePromptUnix = ($workspacePromptFile -replace '\\', '/')

    $agentBin = $Config.agentBin
    Write-Log "Launching $agentBin (dryRun=$dry stopBeforePush=$stop)"
    Write-Log "PROMPT_FILE=$promptFileUnix WORKSPACE_PROMPT=$workspacePromptUnix"

    # --approve-mcps 只批准「启用 MCP 服务器」；每次 list_issues 等工具调用仍要审批。
    # -p 无人值守时无人点批准 → User rejected MCP。需加 --force 自动放行工具调用。
    $argList = @(
        "-p",
        "--trust",
        "--approve-mcps",
        "--workspace", $prep.AgentRoot,
        "--add-dir", $logDir
    )
    if ([bool]$Config.forceAllow) {
        $argList += "--force"
        Write-Log "forceAllow=true (-> cursor-agent --force)"
    }
    # 单行入口：避免 Windows cmd 截断多行 prompt；要求先 Read 完整注入文件
    $bootstrap = "先 Read 文件 {0}（路径 {1}，备份 {2}）。该文件含完整「本轮注入变量」(TAG/REPO/DRY_RUN/MAX_ISSUES/ALLOWED_ISSUE_NUMBERS 等) 与流程；未读到变量前禁止猜 tag、禁止读映射表、禁止处理其他目标。读完后严格按文件执行。" -f `
        $workspacePromptName, $workspacePromptUnix, $promptFileUnix
    if ($bootstrap -match "`r|`n") {
        throw "bootstrap prompt must be single-line (cmd truncates multiline argv)"
    }
    $argList += $bootstrap

    # 不用 PS 管道捕获（会按系统代码页误解码 UTF-8 中文，弄坏 DETECTED JSON）
    $agentOutFile = Join-Path $logDir "$safe.agent-out.txt"
    $agentRun = Invoke-CursorAgentUtf8 -AgentBin $agentBin -ArgumentList $argList -OutputPath $agentOutFile
    $code = [int]$agentRun.ExitCode
    $text = [string]$agentRun.Text
    Add-Content -LiteralPath $logFile -Value $text -Encoding UTF8

    # 入口 prompt 被截断 / agent 拒跑时，不要当成「无单成功」（便于 run-all 重试）
    if ($text -match '没有注入变量|无法选单|本轮无法选单') {
        $code = 1
        $result.detail = "prompt delivery failed (agent missing injection vars)"
        Write-Log "PROMPT_DELIVERY_FAIL: agent reported missing injection vars"
    }

    # 解析 agent 末尾的 DETECTED_ISSUES_JSON，便于终端/summary 直接看见
    if ($text -match '(?s)<<<DETECTED_ISSUES_JSON>>>\s*(.*?)\s*<<<END_DETECTED_ISSUES_JSON>>>') {
        try {
            $detectedObj = $Matches[1].Trim() | ConvertFrom-Json
            $result.detectStatus = [string]$detectedObj.status
            $result.detectMessage = [string]$detectedObj.message
            if ($detectedObj.issues) {
                $result.detected = @($detectedObj.issues)
            }
            Write-Log "DETECTED status=$($result.detectStatus) count=$(@($result.detected).Count) $($result.detectMessage)"
            foreach ($iss in @($result.detected)) {
                $labs = @()
                if ($iss.labels) { $labs = @($iss.labels) }
                Write-Log ("  ISSUE #{0} | {1} | labels=[{2}]" -f $iss.number, $iss.title, ($labs -join ", "))
            }
            if (@($result.detected).Count -eq 0 -and $result.detectStatus -eq "empty") {
                Write-Log "  (no matching issues)"
            }
        }
        catch {
            Write-Log "WARN failed to parse DETECTED_ISSUES_JSON: $($_.Exception.Message)"
        }
    }
    else {
        # 无单退出不再要求 JSON：成功且无结构化块时记为 empty
        if ($code -eq 0) {
            $result.detectStatus = "empty"
            $result.detectMessage = "no DETECTED_ISSUES_JSON (treat as empty exit)"
            Write-Log "DETECTED status=empty (no JSON block; allowed for no-issue exit)"
        }
        else {
            Write-Log "WARN no DETECTED_ISSUES_JSON block in agent output (see log body)"
        }
    }

    if ($code -ne 0) {
        $result.status = "failed"
        $result.detail = "agent exit $code"
        Write-Log "FAIL exit=$code"
        exit $code
    }

    $result.status = "ok"
    if ($result.detectStatus) {
        $result.detail = "detect=$($result.detectStatus); issues=$(@($result.detected).Count)"
    }
    else {
        $result.detail = "agent completed"
    }
    Write-Log "OK"
    exit 0
}
catch {
    $result.status = "failed"
    $result.detail = $_.Exception.Message
    Write-Log "ERROR $($_.Exception.Message)"
    exit 1
}
finally {
    $result | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $logDir "$safe.result.json") -Encoding UTF8
}
