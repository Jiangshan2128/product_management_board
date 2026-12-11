import type { AppConfig, BoardIssue, GiteaIssue, SprintBucket } from '../types'
import { issueKey, type OverrideMap } from '../config/storage'

const SPRINT_ALIASES: Record<string, SprintBucket> = {
  current: 'current',
  'current-sprint': 'current',
  next: 'next',
  'next-sprint': 'next',
  backlog: 'backlog',
}

const COLUMN_ALIASES: Record<string, string> = {
  todo: 'In Progress',
  'to-do': 'In Progress',
  'to do': 'In Progress',
  'in-progress': 'In Progress',
  'in progress': 'In Progress',
  doing: 'In Progress',
  blocked: 'Blocked',
  block: 'Blocked',
  'pr-review': 'Review',
  'pr review': 'Review',
  review: 'Review',
  done: 'Done',
  closed: 'Done',
}

const BLOCKED_LABEL = 'blocked'
const REVIEW_LABEL = 'review'

export function normalizeColumnName(raw: string): string {
  const key = raw.trim().toLowerCase()
  return COLUMN_ALIASES[key] || raw.trim()
}

function labelAfterPrefix(name: string, prefix: string): string | null {
  if (!name.toLowerCase().startsWith(prefix.toLowerCase())) return null
  return name.slice(prefix.length).trim()
}

function hasLabel(issue: GiteaIssue, name: string): boolean {
  return (issue.labels || []).some((l) => l.name.toLowerCase() === name.toLowerCase())
}

function hasBlockedLabel(issue: GiteaIssue): boolean {
  return hasLabel(issue, BLOCKED_LABEL)
}

/**
 * 由 Gitea 工作流标签推导列（优先于本地 ticket-state 覆盖）。
 * - blocked → Blocked
 * - review（daily-runner 使用的裸标签）→ Review
 * - status/<列名> → 对应列
 */
export function columnFromWorkflowLabels(issue: GiteaIssue, config: AppConfig): string | null {
  if (hasBlockedLabel(issue)) return 'Blocked'
  if (hasLabel(issue, REVIEW_LABEL)) return 'Review'

  for (const label of issue.labels || []) {
    const rest = labelAfterPrefix(label.name, config.statusLabelPrefix)
    if (rest) return normalizeColumnName(rest)
  }
  return null
}

export function resolveSprint(
  issue: GiteaIssue,
  config: AppConfig,
  owner: string,
  repo: string,
  overrides: Record<string, SprintBucket>,
): SprintBucket {
  const key = issueKey(owner, repo, issue.number)
  if (overrides[key]) return overrides[key]

  for (const label of issue.labels || []) {
    const rest = labelAfterPrefix(label.name, config.sprintLabelPrefix)
    if (!rest) continue
    const mapped = SPRINT_ALIASES[rest.toLowerCase()]
    if (mapped) return mapped
  }

  // 里程碑名含 current/next 也可识别
  const ms = issue.milestone?.title?.toLowerCase() || ''
  if (ms.includes('current')) return 'current'
  if (ms.includes('next')) return 'next'

  return 'backlog'
}

export function resolveColumn(
  issue: GiteaIssue,
  config: AppConfig,
  owner: string,
  repo: string,
  overrides: OverrideMap,
): string {
  // Gitea 工作流标签优先：agent 打上 review/blocked 后，看板刷新即进对应列
  const fromLabels = columnFromWorkflowLabels(issue, config)
  if (fromLabels) return fromLabels

  const key = issueKey(owner, repo, issue.number)
  if (overrides[key]) return normalizeColumnName(overrides[key])

  return 'In Progress'
}

export function toBoardIssue(
  issue: GiteaIssue,
  config: AppConfig,
  owner: string,
  repo: string,
  sprintOverrides: Record<string, SprintBucket>,
  columnOverrides: OverrideMap,
): BoardIssue {
  return {
    ...issue,
    owner,
    repo,
    repoFullName: `${owner}/${repo}`,
    sprint: resolveSprint(issue, config, owner, repo, sprintOverrides),
    column: resolveColumn(issue, config, owner, repo, columnOverrides),
  }
}

/** 按默认列顺序展示；未知列插在 Done 前 */
export function collectColumns(issues: BoardIssue[], defaults: string[]): string[] {
  const ordered: string[] = []
  const seen = new Set<string>()

  const push = (raw: string) => {
    const n = normalizeColumnName(raw)
    const k = n.toLowerCase()
    if (seen.has(k)) return
    seen.add(k)
    ordered.push(n)
  }

  for (const d of defaults) push(d)
  for (const issue of issues) push(issue.column)

  // Done 永远靠右
  const withoutDone = ordered.filter((c) => c.toLowerCase() !== 'done')
  if (ordered.some((c) => c.toLowerCase() === 'done')) withoutDone.push('Done')
  return withoutDone
}

export function statusLabelName(config: AppConfig, column: string) {
  return `${config.statusLabelPrefix}${column}`
}

export function sprintLabelName(config: AppConfig, sprint: SprintBucket) {
  return `${config.sprintLabelPrefix}${sprint}`
}

/** 更新标签列表：去掉旧 prefix，加上新值 */
export function rewritePrefixedLabels(
  current: { name: string }[],
  prefix: string,
  nextValueLabel: string,
): string[] {
  const kept = current
    .map((l) => l.name)
    .filter((n) => !n.toLowerCase().startsWith(prefix.toLowerCase()))
  return [...kept, nextValueLabel]
}

/**
 * 同步看板列对应的 Gitea 标签：
 * - Blocked 列 → 打 blocked，去掉 status/* 与 review
 * - Review 列 → 打 review（与 daily-runner 一致），去掉 status/* 与 blocked
 * - 其它列 → 打 status/<列名>，去掉 blocked / review
 */
export function labelsForColumn(
  current: { name: string }[],
  config: AppConfig,
  column: string,
): string[] {
  const normalized = normalizeColumnName(column)
  const cleaned = current
    .map((l) => l.name)
    .filter((n) => !n.toLowerCase().startsWith(config.statusLabelPrefix.toLowerCase()))
    .filter((n) => n.toLowerCase() !== BLOCKED_LABEL)
    .filter((n) => n.toLowerCase() !== REVIEW_LABEL)

  if (normalized.toLowerCase() === 'blocked') {
    return [...cleaned, BLOCKED_LABEL]
  }
  if (normalized.toLowerCase() === 'review') {
    return [...cleaned, REVIEW_LABEL]
  }
  return [...cleaned, statusLabelName(config, normalized)]
}
