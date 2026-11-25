import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import { useMemo, useState } from 'react'
import type { BoardIssue } from '../types'
import { IssueCard } from './IssueCard'

interface Props {
  columns: string[]
  issues: BoardIssue[]
  onMove: (issue: BoardIssue, column: string) => void
}

export function Board({ columns, issues, onMove }: Props) {
  const [active, setActive] = useState<BoardIssue | null>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))

  const grouped = useMemo(() => {
    const map = new Map<string, BoardIssue[]>()
    for (const col of columns) map.set(col, [])
    for (const issue of issues) {
      const col = columns.find((c) => c.toLowerCase() === issue.column.toLowerCase()) || columns[0]
      map.get(col)!.push(issue)
    }
    return map
  }, [columns, issues])

  const onDragStart = (event: DragStartEvent) => {
    setActive((event.active.data.current?.issue as BoardIssue) || null)
  }

  const onDragEnd = (event: DragEndEvent) => {
    setActive(null)
    const issue = event.active.data.current?.issue as BoardIssue | undefined
    const column = event.over?.id as string | undefined
    if (!issue || !column) return
    if (issue.column.toLowerCase() === column.toLowerCase()) return
    onMove(issue, column)
  }

  return (
    <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd}>
      <div className="board">
        {columns.map((col) => (
          <BoardColumn key={col} id={col} title={col} issues={grouped.get(col) || []} />
        ))}
      </div>
      <DragOverlay>
        {active ? (
          <div className="issue-card dragging">
            <h4>{active.title}</h4>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  )
}

function BoardColumn({
  id,
  title,
  issues,
}: {
  id: string
  title: string
  issues: BoardIssue[]
}) {
  const { setNodeRef, isOver } = useDroppable({ id })
  return (
    <section className={`column${isOver ? ' drag-over' : ''}`} ref={setNodeRef}>
      <header className="column-header">
        <h3>{title}</h3>
        <span className="column-count">{issues.length}</span>
      </header>
      <div className="column-body">
        {issues.map((issue) => (
          <IssueCard key={`${issue.repoFullName}#${issue.number}`} issue={issue} />
        ))}
      </div>
    </section>
  )
}
