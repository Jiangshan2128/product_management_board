import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

type CronProjectStatus = {
  tag: string
  status: string
  detail: string
  finished: boolean
  hasLog: boolean
  mtimeMs: number | null
  size: number
}

type CronOverview = {
  runnerRoot: string
  logDir: string | null
  day: string
  days: string[]
  projects: CronProjectStatus[]
  fetchedAt: string
}

type CronLogResponse = {
  tag: string
  day: string
  logDir: string | null
  status: string
  detail: string
  finished: boolean
  hasLog: boolean
  mtimeMs: number | null
  size: number
  content: string
  result: unknown
  fetchedAt: string
  error?: string
}

type CronJobConfig = {
  schedule: string
  dryRun: boolean
  boardUrl: string
  updatedAt: string | null
}

type CronTaskInfo = {
  registered: boolean
  taskName: string
  schedule: string | null
  state: string | null
  error: string | null
}

type ResolvedIssue = {
  tag: string
  repo: string
  number: number
  title: string
  labels: string[]
}

type ResolveTagsResponse = {
  tags: string[]
  issues: ResolvedIssue[]
  mapPath?: string
  rule?: string
  fetchedAt?: string
  error?: string
}

const POLL_MS = 10_000

function issueKey(issue: ResolvedIssue): string {
  return `${issue.tag}::${issue.repo}#${issue.number}`
}

function statusClass(status: string): string {
  if (status === 'ok' || status === 'done') return 'cron-status ok'
  if (status === 'running') return 'cron-status running'
  if (status === 'idle') return 'cron-status idle'
  return 'cron-status warn'
}

export function CronPage() {
  const [resolvedTags, setResolvedTags] = useState<string[]>([])
  const [resolvedIssues, setResolvedIssues] = useState<ResolvedIssue[]>([])
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])
  const [schedule, setSchedule] = useState('09:00')
  const [dryRun, setDryRun] = useState(false)
  const [task, setTask] = useState<CronTaskInfo | null>(null)
  const [jobMessage, setJobMessage] = useState<string | null>(null)

  const [activeTag, setActiveTag] = useState<string>('')
  const [day, setDay] = useState<string>('')
  const [days, setDays] = useState<string[]>([])
  const [overview, setOverview] = useState<CronOverview | null>(null)
  const [log, setLog] = useState<CronLogResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)
  const logEndRef = useRef<HTMLPreElement>(null)
  const stickBottom = useRef(true)

  const selectedIssues = useMemo(
    () => resolvedIssues.filter((i) => selectedKeys.includes(issueKey(i))),
    [resolvedIssues, selectedKeys],
  )

  const monitorTags = useMemo(() => {
    const fromSelected = [...new Set(selectedIssues.map((i) => i.tag))]
    if (fromSelected.length) return fromSelected.sort((a, b) => a.localeCompare(b))
    return resolvedTags
  }, [selectedIssues, resolvedTags])

  const refreshOverview = useCallback(async (tagList: string[], selectedDay?: string) => {
    const qs = new URLSearchParams()
    if (tagList.length) qs.set('tags', tagList.join(','))
    if (selectedDay) qs.set('day', selectedDay)
    const res = await fetch(`/api/cron?${qs}`)
    const json = (await res.json()) as CronOverview & { error?: string }
    if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`)
    setOverview(json)
    setDays(json.days || [])
    if (!selectedDay) setDay(json.day)
    return json
  }, [])

  const refreshLog = useCallback(async (tag: string, selectedDay: string) => {
    if (!tag) return null
    const qs = new URLSearchParams({ tag, day: selectedDay })
    const res = await fetch(`/api/cron/log?${qs}`)
    const json = (await res.json()) as CronLogResponse
    if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`)
    setLog(json)
    return json
  }, [])

  const resolveTags = useCallback(async () => {
    const res = await fetch('/api/cron/resolve-tags')
    const json = (await res.json()) as ResolveTagsResponse
    if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`)
    const issues = json.issues || []
    const tags = json.tags || []
    setResolvedTags(tags)
    setResolvedIssues(issues)
    // 默认全选；重新解析时保留仍存在的勾选，并勾上新增项
    setSelectedKeys((prev) => {
      const nextKeys = issues.map(issueKey)
      if (!prev.length) return nextKeys
      const kept = prev.filter((k) => nextKeys.includes(k))
      const added = nextKeys.filter((k) => !prev.includes(k))
      return [...kept, ...added]
    })
    return json
  }, [])

  const loadJob = useCallback(async () => {
    const res = await fetch('/api/cron/job')
    const json = (await res.json()) as {
      job?: CronJobConfig
      task?: CronTaskInfo
      error?: string
    }
    if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`)
    if (json.job) {
      setSchedule(json.job.schedule || '09:00')
      setDryRun(Boolean(json.job.dryRun))
    }
    setTask(json.task || null)
    return json
  }, [])

  const bootstrap = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      await loadJob()
      const resolved = await resolveTags()
      const tags = resolved.tags || []
      const first = tags[0] || ''
      setActiveTag((prev) => (prev && tags.includes(prev) ? prev : first))

      const ov = await refreshOverview(tags)
      if (first && ov.day) {
        await refreshLog(first, ov.day)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [loadJob, refreshLog, refreshOverview, resolveTags])

  useEffect(() => {
    void bootstrap()
  }, [bootstrap])

  useEffect(() => {
    if (!activeTag || !day) return
    void refreshLog(activeTag, day).catch((e) => {
      setError(e instanceof Error ? e.message : String(e))
    })
  }, [activeTag, day, refreshLog])

  useEffect(() => {
    if (!activeTag || !day) return
    if (log?.tag === activeTag && log.finished) return

    const timer = window.setInterval(() => {
      void (async () => {
        try {
          await refreshOverview(monitorTags, day)
          const next = await refreshLog(activeTag, day)
          if (next?.finished) {
            await refreshOverview(monitorTags, day)
          }
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e))
        }
      })()
    }, POLL_MS)

    return () => window.clearInterval(timer)
  }, [activeTag, day, log?.finished, log?.tag, monitorTags, refreshLog, refreshOverview])

  useEffect(() => {
    if (!stickBottom.current || !logEndRef.current) return
    logEndRef.current.scrollTop = logEndRef.current.scrollHeight
  }, [log?.content, log?.mtimeMs])

  useEffect(() => {
    if (!monitorTags.length) {
      setActiveTag('')
      return
    }
    if (!monitorTags.includes(activeTag)) {
      setActiveTag(monitorTags[0])
    }
  }, [monitorTags, activeTag])

  const toggleIssue = (key: string) => {
    setSelectedKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
  }

  const selectAllIssues = () => setSelectedKeys(resolvedIssues.map(issueKey))
  const clearIssues = () => setSelectedKeys([])

  const saveJob = async (opts?: { register?: boolean; unregister?: boolean }) => {
    setSaving(true)
    setError(null)
    setJobMessage(null)
    try {
      const res = await fetch('/api/cron/job', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schedule,
          dryRun,
          register: opts?.unregister ? false : opts?.register !== false,
          unregister: Boolean(opts?.unregister),
        }),
      })
      const json = (await res.json()) as {
        job?: CronJobConfig
        task?: CronTaskInfo
        registerMessage?: string
        error?: string
      }
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`)
      if (json.job) {
        setSchedule(json.job.schedule)
        setDryRun(Boolean(json.job.dryRun))
      }
      setTask(json.task || null)
      setJobMessage(json.registerMessage || '已保存 Cron 配置')
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return false
    } finally {
      setSaving(false)
    }
  }

  const runNow = async () => {
    if (!selectedIssues.length) {
      setError('请至少勾选一个 issue')
      return
    }
    setRunning(true)
    setError(null)
    setJobMessage(null)
    try {
      const saved = await saveJob({ register: false })
      if (!saved) return
      const res = await fetch('/api/cron/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dryRun, issues: selectedIssues }),
      })
      const json = (await res.json()) as {
        ok?: boolean
        message?: string
        day?: string
        tags?: string[]
        issues?: ResolvedIssue[]
        error?: string
      }
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`)
      setJobMessage(json.message || '已触发运行')
      const tags = json.tags || []
      if (json.issues) {
        setSelectedKeys(json.issues.map(issueKey))
      }
      if (json.day) setDay(json.day)
      if (!tags.length) return
      const first = tags[0]
      setActiveTag(first)
      setLog((prev) => (prev ? { ...prev, finished: false, hasLog: false, content: '' } : prev))
      await refreshOverview(tags, json.day)
      await refreshLog(first, json.day || day || '')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setRunning(false)
    }
  }

  const statusByTag = new Map((overview?.projects || []).map((p) => [p.tag, p]))

  return (
    <div className="cron-page">
      <div className="panel cron-job-panel">
        <div className="panel-header">
          <div>
            <h3>Cron Job</h3>
            <p className="muted">
              {task?.registered
                ? `计划任务 ${task.taskName} · ${task.schedule || schedule} · ${task.state || '—'}`
                : `尚未注册 Windows 计划任务（保存时可注册）`}
            </p>
          </div>
          <label className="checkbox-row cron-dryrun">
            <input type="checkbox" checked={dryRun} onChange={(e) => setDryRun(e.target.checked)} />
            DryRun
          </label>
        </div>

        <div className="cron-job-body">
          <div className="cron-job-controls">
            <label className="filter-field">
              定时启动
              <input
                className="select cron-time"
                type="time"
                value={schedule}
                onChange={(e) => setSchedule(e.target.value)}
              />
            </label>
            <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void saveJob()}>
              {saving ? '保存中…' : '保存并注册定时'}
            </button>
            <button
              type="button"
              className="btn"
              disabled={saving || !task?.registered}
              onClick={() => void saveJob({ unregister: true })}
            >
              卸载定时
            </button>
            <button type="button" className="btn btn-primary" disabled={running || saving} onClick={() => void runNow()}>
              {running ? '启动中…' : 'Run Now'}
            </button>
            <button
              type="button"
              className="btn"
              disabled={loading}
              onClick={() => void resolveTags().catch((e) => setError(String(e)))}
            >
              重新解析
            </button>
          </div>

          <div className="cron-issue-picker">
            <div className="cron-tag-picker-head">
              <strong>
                本次构建 Issues
                <span className="muted">
                  {' '}
                  （已选 {selectedIssues.length}/{resolvedIssues.length}）
                </span>
              </strong>
              <div className="cron-tag-picker-actions">
                <button type="button" className="btn" onClick={selectAllIssues} disabled={!resolvedIssues.length}>
                  全选
                </button>
                <button type="button" className="btn" onClick={clearIssues} disabled={!selectedKeys.length}>
                  清空
                </button>
              </div>
            </div>
            <p className="form-hint" style={{ margin: '0 0 8px' }}>
              来自 Current Sprint（sprint/current，排除 blocked / review）。Run Now 只跑勾选项；定时任务未传勾选时跑全部解析结果。
            </p>
            {resolvedIssues.length ? (
              <div className="cron-issue-list">
                {resolvedIssues.map((iss) => {
                  const key = issueKey(iss)
                  return (
                    <label key={key} className="cron-issue-item" title={iss.labels.join(', ')}>
                      <input
                        type="checkbox"
                        checked={selectedKeys.includes(key)}
                        onChange={() => toggleIssue(key)}
                      />
                      <span className="cron-issue-tag">{iss.tag}</span>
                      <span className="cron-issue-num">#{iss.number}</span>
                      <span className="cron-issue-title">{iss.title}</span>
                      <span className="muted cron-issue-repo">{iss.repo}</span>
                    </label>
                  )
                })}
              </div>
            ) : (
              <div className="sprint-empty">Current Sprint 暂无符合条件的 issue</div>
            )}
          </div>
        </div>
      </div>

      <div className="toolbar">
        <span className="chip">
          监视 <strong>{monitorTags.length}</strong> tag / <strong>{selectedIssues.length}</strong> issue
        </span>
        <span className="chip">日志每 10 秒刷新；出现 result.json 后停止</span>
        {overview?.fetchedAt ? (
          <span className="chip">更新于 {new Date(overview.fetchedAt).toLocaleString()}</span>
        ) : null}
        <label className="filter-field">
          日期
          <select
            className="select"
            value={day}
            onChange={(e) => setDay(e.target.value)}
            disabled={!days.length}
          >
            {(days.length ? days : day ? [day] : []).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn" onClick={() => void bootstrap()} disabled={loading}>
          {loading ? '读取中…' : '刷新'}
        </button>
      </div>

      {jobMessage ? <div className="banner-ok">{jobMessage}</div> : null}
      {error ? <div className="banner-error">{error}</div> : null}

      {overview?.logDir ? (
        <p className="form-hint">Log：{overview.logDir}</p>
      ) : (
        <p className="form-hint">尚无日志目录（先 Run Now 或等待定时任务；定时需 board 在 5300 运行）</p>
      )}

      <div className="cron-tabs">
        {monitorTags.map((tag) => {
          const st = statusByTag.get(tag)
          const status = st?.status || 'idle'
          const count = selectedIssues.filter((i) => i.tag === tag).length
          return (
            <button
              key={tag}
              type="button"
              className={`cron-tab${activeTag === tag ? ' active' : ''}`}
              onClick={() => setActiveTag(tag)}
            >
              <span className="cron-tab-name">{tag}</span>
              <span className="chip">{count}</span>
              <span className={statusClass(status)}>{status}</span>
            </button>
          )
        })}
      </div>

      <div className="panel cron-log-panel">
        <div className="panel-header">
          <div>
            <h3>{activeTag || '（无 tag）'}</h3>
            <p className="muted">
              {log?.finished
                ? `已结束 · ${log.status}${log.detail ? ` · ${log.detail}` : ''}`
                : log?.hasLog
                  ? '运行中（自动刷新）'
                  : '暂无日志'}
            </p>
          </div>
          <span className="chip">
            {log?.size != null ? `${log.size} bytes` : '—'}
            {log?.mtimeMs ? ` · ${new Date(log.mtimeMs).toLocaleTimeString()}` : ''}
          </span>
        </div>
        <pre
          className="cron-log"
          ref={logEndRef}
          onScroll={(e) => {
            const el = e.currentTarget
            stickBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
          }}
        >
          {log?.content || (loading ? '加载中…' : '（空）')}
        </pre>
      </div>
    </div>
  )
}
