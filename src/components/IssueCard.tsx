import { useDraggable } from '@dnd-kit/core'
import { CSS } from '@dnd-kit/utilities'
import { useOpenOnClick } from '../hooks/useOpenOnClick'
import type { BoardIssue } from '../types'

interface Props {
  issue: BoardIssue
}

export function IssueCard({ issue }: Props) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `${issue.repoFullName}#${issue.number}`,
    data: { issue },
  })
  const openClick = useOpenOnClick(issue.html_url)

  const style = {
    transform: CSS.Translate.toString(transform),
  }

  return (
    <article
      ref={setNodeRef}
      style={style}
      className={`issue-card${isDragging ? ' dragging' : ''}`}
      title="单击打开 Gitea Issue"
      {...listeners}
      {...attributes}
      onPointerDown={(e) => {
        openClick.onPointerDown(e)
        listeners?.onPointerDown?.(e)
      }}
      onClick={openClick.onClick}
    >
      <div className="labels">
        {issue.labels.slice(0, 3).map((l) => (
          <span
            key={l.id}
            className="label-pill"
            style={{
              background: `#${l.color}`,
              color: contrastText(`#${l.color}`),
            }}
            title={l.name}
          >
            {l.name}
          </span>
        ))}
      </div>
      <h4>{issue.title}</h4>
      <div className="issue-meta">
        <a
          className="issue-key"
          href={issue.html_url}
          target="_blank"
          rel="noreferrer"
          onPointerDown={(e) => e.stopPropagation()}
        >
          {shortKey(issue.repoFullName, issue.number)}
        </a>
        <span title={issue.repoFullName}>{issue.repo}</span>
      </div>
    </article>
  )
}

function shortKey(full: string, number: number) {
  const repo = full.split('/')[1] || full
  const abbr = repo
    .replace(/-Android$/i, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .slice(0, 6)
    .toUpperCase()
  return `${abbr}-${number}`
}

function contrastText(hex: string) {
  const c = hex.replace('#', '')
  const r = parseInt(c.slice(0, 2), 16)
  const g = parseInt(c.slice(2, 4), 16)
  const b = parseInt(c.slice(4, 6), 16)
  const yiq = (r * 299 + g * 587 + b * 114) / 1000
  return yiq >= 140 ? '#172b4d' : '#fff'
}
