# Daily Gitea Runner

基于 `C:\Users\Alpha\.agents\gitea-workspace-map.yaml`，按每条 mapping 启动本地 `cursor-agent`，发现带对应 label + `sprint/current`、且不含 `review`/`blocked` 的 open issue 后，**正式执行以** `gitea-issue-execute` skill **正文为准**（prompt 不复述 Flow），做到开 PR、打 `review` 并等待人工验证。

若正式执行中已锁定 issue 但流程失败：给该 issue 打上 `blocked`，并评论 `[daily-runner] blocked: ...` 原因；之后选单会跳过带 `blocked` 的工单。DryRun 不改 label/comment。

## 路径

| 用途 | 路径 |
|------|------|
| 本编排工具 | `E:\aaa_Ada\gitea-sprint-board\daily-runner\`（已并入 sprint-board；原路径 `E:\aaa_Ada\project\daily-runner` 可弃用） |
| 同仓 worktree | `E:\yang_x\workSpace-worktree\<tag>\` |
| 映射表（只读） | `C:\Users\Alpha\.agents\gitea-workspace-map.yaml` |
| Skill（只读） | `C:\Users\Alpha\.agents\skills\gitea-issue-execute\SKILL.md` |
| 正式执行编排约束（按需） | `references/execute-issue.md` |
| DETECTED JSON 格式（按需） | `references/detected-issues-json.md` |

主 prompt（`prompt-template.md`）只负责**选单**：

- **无单**：说「本轮无事」即退，不读任何 reference / skill，也不输出 JSON
- **DryRun 有单**：才 Read `detected-issues-json.md` 并输出结构化块
- **正式有单**：Read `execute-issue.md`（其中再引用 skill 与 `detected-issues-json.md`）

## 失败重试

`run-all.ps1` 按 `throttle` 并行跑各 tag。某个 tag 的 `run-one` 失败后，会重新排队，等有空闲槽位再试；同一 tag 最多 `maxAttempts` 次（默认 3，含首次），仍失败则放弃并记入 summary。

## 用法

```powershell
# 由 board 解析 Current Sprint 后传入 Tags；也可手动指定
.\run-all.ps1 -Tags T131-online,CST10-standard,HJ01-handsend

# 只跑一条
.\run-one.ps1 -Tag "HJ01-standard"

# 只列 issue，不改代码（跑完后终端会打印 DETECTED ISSUES 汇总）
.\run-all.ps1 -Tags T131-online,CST10-standard -DryRun
.\run-one.ps1 -Tag "HJ01-standard" -DryRun
```

DryRun 时请等全部 job 结束后看：

1. 终端末尾的 `======== DETECTED ISSUES ========`
2. `logs\YYYY-MM-DD\summary.md` 里的 Detected issues 段
3. 各 `logs\YYYY-MM-DD\<tag>.log` 中的 `DETECTED` / `ISSUE #...` 行

### 实时看各 agent 进度

`run-all` 并行时主窗口输出会交错，建议另开窗口监视：

```powershell
cd E:\aaa_Ada\project\daily-runner
.\watch-progress.ps1 -Follow
.\watch-progress.ps1 -Tag HJ01-handsend -Follow
```

或直接看文件：

- `logs\YYYY-MM-DD\<tag>.log` — 该 agent 完整输出（可用编辑器打开并自动刷新）
- `logs\YYYY-MM-DD\<tag>.result.json` — 出现即表示该 tag 已结束

若 log 里是 Gitea MCP 被拒绝，则不会有候选列表——需在 cursor-agent 弹出时批准 MCP，或把 MCP 设为自动批准后再跑。

## 注册计划任务（每天 09:00）

```powershell
.\register-task.ps1
# 卸载：
.\register-task.ps1 -Unregister
```

## 清理同仓 worktree

在主仓目录执行（确认无未完成工作后）：

```powershell
git -C "<主仓>" worktree list
git -C "<主仓>" worktree remove "E:/yang_x/workSpace-worktree/<tag>"
```

## 日志

`logs\YYYY-MM-DD\<tag>.log` 与 `logs\YYYY-MM-DD\summary.md`

- `run-all.ps1` **启动时会删除整个 `logs\` 目录**再重写，避免新旧轮次混在一起。
- `run-one.ps1` 启动时只删除该 tag 当日的 `.log` / `.result.json` / `.prompt.md`。
- `cursor-agent` 输出按 **UTF-8** 捕获（`Invoke-CursorAgentUtf8`），避免中文 issue 标题在 JSON 里乱码/拆断；原始输出另存 `*.agent-out.txt`。
