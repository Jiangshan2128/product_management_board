# 正式执行 issue 时的编排约束（按需阅读）

仅当主 prompt 已确认存在可执行 issue，且 `DRY_RUN=false` 时，才阅读本文件。无单 / DryRun 列单场景不要读本文件，也不要读 gitea skill。

下列名称均以**主 prompt 已注入的变量**为准：`TAG`、`REPO`、`BRANCH`、`AGENT_ROOT`、`BASE_LOCAL_BRANCH`、`IN_PROGRESS_LABEL`、`REVIEW_LABEL`、`BLOCKED_LABEL`、`MAX_ISSUES`、`STOP_BEFORE_PUSH`、`SKILL_PATH`、`DETECTED_JSON_REF_PATH`。

## 执行

1. **Read** `SKILL_PATH` 指向的 `gitea-issue-execute` skill，严格按其**当前正文**执行到验证门。不要依赖其它摘要；skill 变更以正文为准。
2. 全程 Gitea 只用 Gitea MCP。代码注释与 commit message 用英文。
3. 只在 `AGENT_ROOT` 内改代码（`git -C "<AGENT_ROOT>"`）。不要切换到其它 map workspace；跨仓同步只在 issue comment 中说明。
4. 若 `STOP_BEFORE_PUSH` 为 true：做到本地 commit + bugbot（若 skill 要求且可做）后停止，不要 push / 开 PR / 打 `REVIEW_LABEL`。
5. 不要合并基线、不要关闭 issue、不要改负责人/里程碑。label：除 skill/本文要求添加的 `REVIEW_LABEL`、`BLOCKED_LABEL` 外，不要改其它 label。
6. 结束前 **Read** `DETECTED_JSON_REF_PATH`，按其格式输出 `DETECTED_ISSUES_JSON`（先简短中文总结，**最后**输出该块）。

## 失败打 blocked

当已锁定具体 issue 编号且执行失败（脏仓无法继续、开分支失败、实现失败、bugbot 阻断且无法完成、开 PR 失败、必要 MCP 写失败等）：

1. Gitea MCP 给该 issue **添加** `BLOCKED_LABEL`（不要移除 TAG / IN_PROGRESS_LABEL 等）。
2. Gitea MCP 发 comment：

```text
[daily-runner] blocked: <一句话原因>
step=<步骤名>; tag=<TAG>; agentRoot=<AGENT_ROOT>; time=<ISO8601带时区>
```

3. 再按 `DETECTED_JSON_REF_PATH` 输出 `"status":"error"` 的 JSON（`issues` 含该 issue，`message` 含原因）。

未锁定 issue 号时不要打 blocked。
