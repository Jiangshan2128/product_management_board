import type { BoardIssue, SprintBucket } from '../types'

interface Props {
  issues: BoardIssue[]
  columns: string[]
  onSprintChange: (issue: BoardIssue, sprint: SprintBucket) => void
  onColumnChange: (issue: BoardIssue, column: string) => void
}

export function IssueTable({ issues, columns, onSprintChange, onColumnChange }: Props) {
  if (!issues.length) {
    return <div className="empty">没有任务。可在设置中添加仓库，或把 Issue 标为对应 sprint 标签。</div>
  }

  return (
    <div className="panel">
      <div className="issue-row" style={{ fontWeight: 600, background: '#fafbfc' }}>
        <span />
        <span>Key</span>
        <span>Summary</span>
        <span>Repo</span>
        <span>Status</span>
        <span>Sprint</span>
      </div>
      {issues.map((issue) => (
        <div className="issue-row" key={`${issue.repoFullName}#${issue.number}`}>
          <span>{issue.state === 'closed' ? '✓' : '○'}</span>
          <a href={issue.html_url} target="_blank" rel="noreferrer">
            {issue.repo}-{issue.number}
          </a>
          <span className="title" title={issue.title}>
            {issue.title}
          </span>
          <span title={issue.repoFullName}>{issue.repoFullName}</span>
          <select
            className="select"
            value={issue.column}
            onChange={(e) => onColumnChange(issue, e.target.value)}
          >
            {uniq([issue.column, ...columns]).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            className="select"
            value={issue.sprint}
            onChange={(e) => onSprintChange(issue, e.target.value as SprintBucket)}
          >
            <option value="current">Current Sprint</option>
            <option value="next">Next Sprint</option>
            <option value="backlog">Backlog</option>
          </select>
        </div>
      ))}
    </div>
  )
}

function uniq(arr: string[]) {
  const map = new Map<string, string>()
  for (const a of arr) map.set(a.toLowerCase(), a)
  return [...map.values()]
}
