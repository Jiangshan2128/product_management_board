# Gitea Sprint Board

跨仓库聚合 Gitea Issues 的类 Jira 项目管理页：

- **Current Sprint / Next Sprint / Backlog** 列表
- **Current Sprint 敏捷看板**（拖拽改状态）
- 看板列可自动扩展（发现 `status/*` 标签时新增列）
- 默认列：`TODO` · `In Progress` · `PR Review` · `Done`

## 快速开始

```bash
npm install
npm run dev
```

浏览器打开 Vite 提示的地址（默认 `http://localhost:5173`）。

首次进入点 **设置**：

1. Gitea Base URL（默认 `http://192.168.91.99:3000`）
2. Personal Access Token
3. 仓库列表，每行一个 `owner/repo`
4. 勾选「走 Vite 代理」以避免 CORS（开发推荐）

代理目标可用环境变量：

```bash
# .env
VITE_GITEA_PROXY_TARGET=http://192.168.91.99:3000
```

## 标签约定

| 用途 | 标签示例 |
|------|----------|
| Sprint | `sprint/current` `sprint/next` `sprint/backlog` |
| 看板状态 | `status/TODO` `status/In Progress` `status/PR Review` `status/Done` |

- 未标注 Sprint → 进入 **Backlog**
- Issue `closed` → 视为 **Done**
- 拖拽看板或改列表下拉时，会尝试写回 Gitea 标签（并本地缓存覆盖）

## 技术栈

Vite + React + TypeScript + React Router + dnd-kit
