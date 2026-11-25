import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDroppable,
  useDraggable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import { CSS } from '@dnd-kit/utilities'
import { useEffect, useMemo, useState } from 'react'
import { useOpenOnClick } from '../hooks/useOpenOnClick'
import type { BoardIssue, SprintBucket } from '../types'

interface Props {
  current: BoardIssue[]
  next: BoardIssue[]
  backlog: BoardIssue[]
  onMoveSprint: (issue: BoardIssue, sprint: SprintBucket) => void
}

type WorkspaceTag = {
  tag: string
  repo: string
  branch: string
}

const SECTIONS: { id: SprintBucket; title: string; hint: string }[] = [
  { id: 'current', title: 'Current Sprint', hint: '当前迭代要完成的工作' },
  { id: 'next', title: 'Next Sprint', hint: '下一迭代候选' },
  { id: 'backlog', title: 'Backlog', hint: '尚未排期的故事' },
]

const ALL_TAGS = ''

function issueHasTag(issue: BoardIssue, tag: string) {
  return (issue.labels || []).some((l) => l.name === tag)
}

function filterByTag(issues: BoardIssue[], tag: string) {
  if (!tag) return issues
  return issues.filter((i) => issueHasTag(i, tag))
}

function productTagsOnIssue(issue: BoardIssue, knownTags: string[]) {
  if (!knownTags.length) return []
  const set = new Set(knownTags)
  return (issue.labels || []).map((l) => l.name).filter((n) => set.has(n))
}

export function SprintBacklogPage({ current, next, backlog, onMoveSprint }: Props) {
  const [active, setActive] = useState<BoardIssue | null>(null)
  const [tagFilter, setTagFilter] = useState(ALL_TAGS)
  const [workspaceTags, setWorkspaceTags] = useState<WorkspaceTag[]>([])
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch('/api/workspace-tags')
        if (!res.ok) return
        const data = (await res.json()) as { tags?: WorkspaceTag[] }
        if (!cancelled) setWorkspaceTags(Array.isArray(data.tags) ? data.tags : [])
      } catch {
        // ignore — 无 map 时仍可按 issue 上的标签兜底
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const knownTagNames = useMemo(() => {
    const fromMap = workspaceTags.map((t) => t.tag)
    const fromIssues = new Set<string>()
    for (const issue of [...current, ...next, ...backlog]) {
      for (const label of issue.labels || []) {
        const name = label.name
        // 排除 sprint/status 等流程标签，保留产品 tag
        if (name.startsWith('sprint/') || name.startsWith('status/')) continue
        if (['bug', 'enhancement', 'duplicate', 'invalid', 'question', 'wontfix', 'migration', 'all', 'help wanted'].includes(name)) {
          continue
        }
        fromIssues.add(name)
      }
    }
    const merged = new Set([...fromMap, ...fromIssues])
    return [...merged].sort((a, b) => a.localeCompare(b))
  }, [workspaceTags, current, next, backlog])

  const tagMeta = useMemo(() => {
    const map = new Map<string, WorkspaceTag>()
    for (const t of workspaceTags) map.set(t.tag, t)
    return map
  }, [workspaceTags])

  const effectiveFilter =
    tagFilter && knownTagNames.includes(tagFilter) ? tagFilter : ALL_TAGS

  const map: Record<SprintBucket, BoardIssue[]> = {
    current: filterByTag(current, effectiveFilter),
    next: filterByTag(next, effectiveFilter),
    backlog: filterByTag(backlog, effectiveFilter),
  }

  const visibleCount = map.current.length + map.next.length + map.backlog.length
  const totalCount = current.length + next.length + backlog.length

  const onDragStart = (e: DragStartEvent) => {
    setActive((e.active.data.current?.issue as BoardIssue) || null)
  }

  const onDragEnd = (e: DragEndEvent) => {
    setActive(null)
    const issue = e.active.data.current?.issue as BoardIssue | undefined
    const overId = e.over?.id
    if (!issue || !overId) return
    const sprint = String(overId).replace(/^sprint:/, '') as SprintBucket
    if (!['current', 'next', 'backlog'].includes(sprint)) return
    if (issue.sprint === sprint) return
    onMoveSprint(issue, sprint)
  }

  return (
    <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd}>
      <div className="toolbar">
        <span className="chip">可在 Current / Next / Backlog 之间拖拽故事</span>
        <label className="filter-field">
          <span>Tag</span>
          <select
            className="select"
            value={effectiveFilter}
            onChange={(e) => setTagFilter(e.target.value)}
          >
            <option value={ALL_TAGS}>全部 Tag</option>
            {knownTagNames.map((tag) => {
              const meta = tagMeta.get(tag)
              const suffix = meta?.branch ? ` · ${meta.branch}` : ''
              return (
                <option key={tag} value={tag}>
                  {tag}
                  {suffix}
                </option>
              )
            })}
          </select>
        </label>
        <span className="chip">
          显示 <strong>{visibleCount}</strong>
          {effectiveFilter ? ` / ${totalCount}` : ''}
        </span>
      </div>
      <div className="sprint-stack">
        {SECTIONS.map((sec) => (
          <SprintSection
            key={sec.id}
            id={sec.id}
            title={sec.title}
            hint={sec.hint}
            issues={map[sec.id]}
            knownTags={knownTagNames}
          />
        ))}
      </div>
      <DragOverlay>
        {active ? (
          <div className="backlog-row overlay">
            <span className="issue-key">
              {active.repo}-{active.number}
            </span>
            <span className="title">{active.title}</span>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  )
}

function SprintSection({
  id,
  title,
  hint,
  issues,
  knownTags,
}: {
  id: SprintBucket
  title: string
  hint: string
  issues: BoardIssue[]
  knownTags: string[]
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `sprint:${id}` })

  return (
    <section className={`sprint-section${isOver ? ' drag-over' : ''}`} ref={setNodeRef}>
      <header className="sprint-section-header">
        <div>
          <h3>{title}</h3>
          <p>{hint}</p>
        </div>
        <span className="column-count">{issues.length}</span>
      </header>
      <div className="sprint-section-body">
        {issues.length === 0 ? (
          <div className="sprint-empty">拖拽故事到此处</div>
        ) : (
          issues.map((issue) => (
            <BacklogRow
              key={`${issue.repoFullName}#${issue.number}`}
              issue={issue}
              knownTags={knownTags}
            />
          ))
        )}
      </div>
    </section>
  )
}

function BacklogRow({ issue, knownTags }: { issue: BoardIssue; knownTags: string[] }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `story:${issue.repoFullName}#${issue.number}`,
    data: { issue },
  })
  const openClick = useOpenOnClick(issue.html_url)
  const tags = productTagsOnIssue(issue, knownTags)

  return (
    <div
      ref={setNodeRef}
      className={`backlog-row${isDragging ? ' dragging' : ''}`}
      style={{ transform: CSS.Translate.toString(transform) }}
      title="单击打开 Gitea Issue"
      {...listeners}
      {...attributes}
      onPointerDown={(e) => {
        openClick.onPointerDown(e)
        listeners?.onPointerDown?.(e)
      }}
      onClick={openClick.onClick}
    >
      <span className="grip" aria-hidden>
        ⋮⋮
      </span>
      <a
        className="issue-key"
        href={issue.html_url}
        target="_blank"
        rel="noreferrer"
        onPointerDown={(e) => e.stopPropagation()}
      >
        {issue.repo}-{issue.number}
      </a>
      <span className="title" title={issue.title}>
        {issue.title}
      </span>
      <span className="chip">{issue.column}</span>
      <span className="muted-repo" title={tags.join(', ') || issue.repoFullName}>
        {tags.length ? tags.join(', ') : issue.repoFullName}
      </span>
    </div>
  )
}
