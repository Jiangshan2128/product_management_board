import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ensureLabel,
  getCurrentUser,
  listRepoIssues,
  parseRepo,
  replaceIssueLabels,
} from '../api/gitea'
import {
  hydrateFromDisk,
  issueKey,
  loadConfig,
  saveConfig,
  saveDevices,
  saveTicketState,
  saveTicketStatePatch,
  ticketStateToOverrides,
  type TicketStateMap,
} from '../config/storage'
import {
  collectColumns,
  columnFromWorkflowLabels,
  labelsForColumn,
  rewritePrefixedLabels,
  sprintLabelName,
  toBoardIssue,
} from '../lib/issueMapping'
import type { AppConfig, BoardIssue, DeviceInfo, SprintBucket } from '../types'

export function useBoardData() {
  const [config, setConfig] = useState<AppConfig>(() => loadConfig())
  const [issues, setIssues] = useState<BoardIssue[]>([])
  const [devices, setDevices] = useState<DeviceInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [bootstrapping, setBootstrapping] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [meLogin, setMeLogin] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const ticketStateRef = useRef<TicketStateMap>({})

  const refresh = useCallback(async (cfg = config) => {
    if (!cfg.repos.length) {
      setIssues([])
      setError('请在设置中添加至少一个仓库（owner/repo）')
      return
    }
    if (!cfg.token.trim()) {
      setIssues([])
      setError('请在设置中填写 Gitea Token')
      return
    }
    setLoading(true)
    setError(null)
    try {
      const hydrated = await hydrateFromDisk()
      ticketStateRef.current = hydrated.ticketState
      const { sprintOverrides, columnOverrides } = ticketStateToOverrides(hydrated.ticketState)

      let login: string | undefined
      if (cfg.onlyMine) {
        const me = await getCurrentUser(cfg)
        login = me.login
        setMeLogin(me.login)
      } else {
        setMeLogin(null)
      }

      const chunks = await Promise.all(
        cfg.repos.map(async (full) => {
          const { owner, repo } = parseRepo(full.trim())
          const raw = await listRepoIssues(cfg, owner, repo, login)
          return raw.map((i) =>
            toBoardIssue(i, cfg, owner, repo, sprintOverrides, columnOverrides),
          )
        }),
      )
      const boardIssues = chunks.flat().sort((a, b) => b.updated_at.localeCompare(a.updated_at))

      // 若 Gitea 已有 review/blocked/status/*，把本地 column 覆盖同步过去
      let ticketState = { ...ticketStateRef.current }
      let ticketDirty = false
      for (const issue of boardIssues) {
        const fromLabels = columnFromWorkflowLabels(issue, cfg)
        if (!fromLabels) continue
        const key = issueKey(issue.owner, issue.repo, issue.number)
        if (ticketState[key]?.column === fromLabels) continue
        ticketState[key] = { ...ticketState[key], column: fromLabels }
        ticketDirty = true
      }
      if (ticketDirty) {
        ticketStateRef.current = await saveTicketState(ticketState)
      }

      setIssues(boardIssues)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [config])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setBootstrapping(true)
      const hydrated = await hydrateFromDisk()
      if (cancelled) return
      ticketStateRef.current = hydrated.ticketState
      setConfig(hydrated.config)
      setDevices(hydrated.devices)
      setReady(true)
      setBootstrapping(false)
      await refresh(hydrated.config)
    })()
    return () => {
      cancelled = true
    }
  }, []) // 首次从磁盘恢复

  const updateConfig = async (next: AppConfig) => {
    await saveConfig(next)
    setConfig(next)
    await refresh(next)
  }

  const updateDevices = async (next: DeviceInfo[]) => {
    await saveDevices(next)
    setDevices(next)
  }

  const columns = useMemo(
    () => collectColumns(issues.filter((i) => i.sprint === 'current'), config.defaultColumns),
    [issues, config.defaultColumns],
  )

  const bySprint = useCallback(
    (sprint: SprintBucket) => issues.filter((i) => i.sprint === sprint),
    [issues],
  )

  const moveToColumn = async (issue: BoardIssue, column: string) => {
    const key = issueKey(issue.owner, issue.repo, issue.number)
    // 先落盘本地状态（权威来源），再尽力同步 Gitea 标签
    ticketStateRef.current = await saveTicketStatePatch(
      key,
      { column },
      ticketStateRef.current,
    )

    setIssues((prev) =>
      prev.map((i) =>
        i.id === issue.id && i.repoFullName === issue.repoFullName
          ? { ...i, column }
          : i,
      ),
    )

    try {
      const nextLabels = labelsForColumn(issue.labels, config, column)
      // Blocked / review 用裸标签；其它列用 status/<列名>
      for (const name of nextLabels) {
        const lower = name.toLowerCase()
        if (lower === 'blocked') {
          await ensureLabel(config, issue.owner, issue.repo, name, 'B60205')
        } else if (lower === 'review') {
          await ensureLabel(config, issue.owner, issue.repo, name, 'FBCA04')
        } else if (lower.startsWith(config.statusLabelPrefix.toLowerCase())) {
          await ensureLabel(config, issue.owner, issue.repo, name)
        }
      }
      await replaceIssueLabels(config, issue.owner, issue.repo, issue.number, nextLabels)
      // 同步内存中的 labels，便于下次拖拽/刷新前判定 blocked
      setIssues((prev) =>
        prev.map((i) =>
          i.id === issue.id && i.repoFullName === issue.repoFullName
            ? {
                ...i,
                column,
                labels: nextLabels.map((name, idx) => ({
                  id: i.labels[idx]?.id || idx,
                  name,
                  color: name.toLowerCase() === 'blocked' ? 'b60205' : '0052cc',
                })),
              }
            : i,
        ),
      )
    } catch (e) {
      // 本地状态已保存，不 refresh，避免把排期冲掉
      setError(
        `状态已本地保存，但同步 Gitea 标签失败：${e instanceof Error ? e.message : String(e)}`,
      )
    }
  }

  const moveToSprint = async (issue: BoardIssue, sprint: SprintBucket) => {
    const key = issueKey(issue.owner, issue.repo, issue.number)
    ticketStateRef.current = await saveTicketStatePatch(
      key,
      { sprint },
      ticketStateRef.current,
    )
    setIssues((prev) =>
      prev.map((i) =>
        i.id === issue.id && i.repoFullName === issue.repoFullName ? { ...i, sprint } : i,
      ),
    )

    try {
      const labelName = sprintLabelName(config, sprint)
      await ensureLabel(config, issue.owner, issue.repo, labelName, '36B37E')
      const nextLabels = rewritePrefixedLabels(
        issue.labels,
        config.sprintLabelPrefix,
        labelName,
      )
      await replaceIssueLabels(config, issue.owner, issue.repo, issue.number, nextLabels)
    } catch (e) {
      setError(
        `Sprint 已本地保存，但同步 Gitea 标签失败：${e instanceof Error ? e.message : String(e)}`,
      )
    }
  }

  return {
    config,
    updateConfig,
    devices,
    updateDevices,
    issues,
    loading,
    bootstrapping,
    ready,
    error,
    setError,
    refresh,
    columns,
    bySprint,
    moveToColumn,
    moveToSprint,
    meLogin,
  }
}

export type BoardData = ReturnType<typeof useBoardData>
