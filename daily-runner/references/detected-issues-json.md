# DETECTED_ISSUES_JSON 输出格式（按需阅读）

仅在需要向编排器回报**结构化选单/执行结果**时阅读本文件（例如 DryRun 列出了候选，或正式执行结束）。  
**无单退出不必读本文件，也不必输出本块。**

## 格式

标记与 JSON **不要**包在 markdown 代码围栏里。两行标记之间**有且仅有一行**合法 RFC8259 JSON 对象。

硬性规则：

1. 所有键名必须用双引号，例如 `"tag"`，禁止 `tag:`。
2. 所有字符串值必须用双引号，例如 `"T131-online"`，禁止裸写 `T131-online`。
3. 数字 `number` 不要加引号；`issues` 必须是数组。
4. `status` 只能是 `"ok"` | `"empty"` | `"error"` 三选一。
5. `tag` 必须等于本轮主 prompt 中的 TAG。
6. 禁止尾逗号、单引号、注释。
7. 标题或 message 里的双引号用 `\"` 转义。

字段：

- `"ok"`：有候选或已成功处理，`issues` 填条目
- `"empty"`：无候选（若你仍选择输出本块时）
- `"error"`：失败，`message` 写原因；尽量带上相关 issue

骨架：

<<<DETECTED_ISSUES_JSON>>>
{"tag":"TAG","status":"ok","issues":[{"number":1,"title":"title","labels":["a","b"]}],"message":"one line"}
<<<END_DETECTED_ISSUES_JSON>>>

## Few-shot

有候选（ok）：

<<<DETECTED_ISSUES_JSON>>>
{"tag":"CST10-standard","status":"ok","issues":[{"number":28,"title":"bug mix mode recognition","labels":["CST10-standard","sprint/current"]}],"message":"found 1 executable issue #28"}
<<<END_DETECTED_ISSUES_JSON>>>

选单 MCP 失败（error）：

<<<DETECTED_ISSUES_JSON>>>
{"tag":"Flag-signal","status":"error","issues":[],"message":"Gitea MCP list_issues failed"}
<<<END_DETECTED_ISSUES_JSON>>>

正式执行失败且已打 blocked（error）：

<<<DETECTED_ISSUES_JSON>>>
{"tag":"CST10-standard","status":"error","issues":[{"number":28,"title":"bug fix example","labels":["CST10-standard","sprint/current","blocked"]}],"message":"blocked #28: failed to open PR after implementation"}
<<<END_DETECTED_ISSUES_JSON>>>

## 反例（禁止）

`{tag:T131-online,status:empty,issues:[]}` — 缺少双引号。
