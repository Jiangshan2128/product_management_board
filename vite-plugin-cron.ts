import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { IncomingMessage } from 'node:http'
import type { Plugin } from 'vite'

type CronJobConfig = {
  schedule: string
  dryRun: boolean
  boardUrl: string
  updatedAt: string | null
}

type WorkspaceMapping = {
  tag: string
  repo: string
  branch: string
}

type ResolvedIssue = {
  tag: string
  repo: string
  number: number
  title: string
  labels: string[]
}

type GiteaIssueLite = {
  number: number
  title: string
  labels?: { name: string }[]
  pull_request?: unknown
}

const TASK_NAME = 'AgentsDailyGiteaRunner'
const DEFAULT_MAP = path.join(os.homedir(), '.agents', 'gitea-workspace-map.yaml')

function safeTag(tag: string): string {
  return tag.replace(/[<>:"/\\|?*]/g, '_').replace(/\s+/g, '_')
}

function today(): string {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function listLogDays(logsRoot: string): string[] {
  if (!fs.existsSync(logsRoot)) return []
  return fs
    .readdirSync(logsRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(e.name))
    .map((e) => e.name)
    .sort()
    .reverse()
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

function readResult(logDir: string, tag: string): {
  finished: boolean
  status: string
  detail: string
  result: unknown | null
} {
  const rj = path.join(logDir, `${safeTag(tag)}.result.json`)
  if (!fs.existsSync(rj)) {
    return { finished: false, status: 'running', detail: '', result: null }
  }
  try {
    const raw = stripBom(fs.readFileSync(rj, 'utf8'))
    const parsed = JSON.parse(raw) as {
      status?: string
      detail?: string
      detectMessage?: string
    }
    return {
      finished: true,
      status: String(parsed.status || 'done'),
      detail: String(parsed.detail || parsed.detectMessage || ''),
      result: parsed,
    }
  } catch {
    return { finished: true, status: 'result-parse-error', detail: '', result: null }
  }
}

function readLogMeta(logDir: string, tag: string) {
  const logPath = path.join(logDir, `${safeTag(tag)}.log`)
  if (!fs.existsSync(logPath)) {
    return { hasLog: false, mtimeMs: null as number | null, size: 0, content: '' }
  }
  const st = fs.statSync(logPath)
  const content = stripBom(fs.readFileSync(logPath, 'utf8'))
  return { hasLog: true, mtimeMs: st.mtimeMs, size: st.size, content }
}

function defaultJob(): CronJobConfig {
  return {
    schedule: '09:00',
    dryRun: false,
    boardUrl: 'http://127.0.0.1:5300',
    updatedAt: null,
  }
}

function readJob(runnerRoot: string): CronJobConfig {
  const file = path.join(runnerRoot, 'cron-job.json')
  const base = defaultJob()
  try {
    const yaml = fs.readFileSync(path.join(runnerRoot, 'config.yaml'), 'utf8')
    const m = yaml.match(/^\s*schedule:\s*"([^"]+)"/m)
    if (m) base.schedule = m[1]
  } catch {
    // ignore
  }
  if (!fs.existsSync(file)) return base
  try {
    const parsed = JSON.parse(stripBom(fs.readFileSync(file, 'utf8'))) as Partial<CronJobConfig>
    return {
      schedule: typeof parsed.schedule === 'string' && parsed.schedule ? parsed.schedule : base.schedule,
      dryRun: Boolean(parsed.dryRun),
      boardUrl:
        typeof parsed.boardUrl === 'string' && parsed.boardUrl.trim()
          ? parsed.boardUrl.trim()
          : base.boardUrl,
      updatedAt: parsed.updatedAt ? String(parsed.updatedAt) : null,
    }
  } catch {
    return base
  }
}

function writeJob(runnerRoot: string, job: CronJobConfig) {
  const file = path.join(runnerRoot, 'cron-job.json')
  fs.writeFileSync(file, `${JSON.stringify(job, null, 2)}\n`, 'utf8')

  const cfgPath = path.join(runnerRoot, 'config.yaml')
  try {
    let yaml = fs.readFileSync(cfgPath, 'utf8')
    if (/^\s*schedule:\s*".*"/m.test(yaml)) {
      yaml = yaml.replace(/^\s*schedule:\s*".*"/m, `schedule: "${job.schedule}"`)
    } else {
      yaml = `schedule: "${job.schedule}"\n${yaml}`
    }
    fs.writeFileSync(cfgPath, yaml, 'utf8')
  } catch {
    // ignore
  }
}

function normalizeSchedule(raw: string): string {
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})$/)
  if (!m) throw new Error('定时格式应为 HH:mm，例如 09:00')
  const h = Number(m[1])
  const min = Number(m[2])
  if (h < 0 || h > 23 || min < 0 || min > 59) throw new Error('定时超出范围')
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

function queryScheduledTask(): {
  registered: boolean
  taskName: string
  schedule: string | null
  state: string | null
  error: string | null
} {
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `$t = Get-ScheduledTask -TaskName '${TASK_NAME}' -ErrorAction SilentlyContinue; if (-not $t) { 'NONE' } else { $trig = @($t.Triggers)[0]; $at = $null; if ($trig -and $trig.StartBoundary) { $at = ([datetime]$trig.StartBoundary).ToString('HH:mm') }; \"OK|$($t.State)|$at\" }`,
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 15000 },
    ).trim()
    if (!out || out === 'NONE') {
      return { registered: false, taskName: TASK_NAME, schedule: null, state: null, error: null }
    }
    const parts = out.split('|')
    return {
      registered: true,
      taskName: TASK_NAME,
      state: parts[1] || null,
      schedule: parts[2] || null,
      error: null,
    }
  } catch (e) {
    return {
      registered: false,
      taskName: TASK_NAME,
      schedule: null,
      state: null,
      error: String(e),
    }
  }
}

function registerSchedule(runnerRoot: string, schedule: string) {
  const script = path.join(runnerRoot, 'register-task.ps1')
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Time', schedule],
    { cwd: runnerRoot, encoding: 'utf8', windowsHide: true, timeout: 30000 },
  )
}

function unregisterSchedule(runnerRoot: string) {
  const script = path.join(runnerRoot, 'register-task.ps1')
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Unregister'],
    { cwd: runnerRoot, encoding: 'utf8', windowsHide: true, timeout: 30000 },
  )
}

function writeCronSelection(runnerRoot: string, issues: ResolvedIssue[]) {
  const file = path.join(runnerRoot, 'cron-selection.json')
  const payload = {
    updatedAt: new Date().toISOString(),
    issues: issues.map((i) => ({
      tag: i.tag,
      repo: i.repo,
      number: i.number,
      title: i.title,
      labels: i.labels || [],
    })),
  }
  fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  return file
}

function startRunNow(runnerRoot: string, tags: string[], dryRun: boolean, issues: ResolvedIssue[]) {
  writeCronSelection(runnerRoot, issues)

  const runAll = path.join(runnerRoot, 'run-all.ps1')
  // -File 模式下多个独立 argv 会错绑到其它参数；必须打成逗号串一次传入
  const args = [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    runAll,
    '-Tags',
    tags.join(','),
  ]
  if (dryRun) args.push('-DryRun')

  const launchLogDir = path.join(runnerRoot, 'logs', today())
  fs.mkdirSync(launchLogDir, { recursive: true })
  const launchLog = path.join(launchLogDir, '_board-launch.log')
  const out = fs.openSync(launchLog, 'a')
  const issueSummary = issues.map((i) => `${i.tag}#${i.number}`).join(',')
  fs.writeFileSync(
    out,
    `\n==== ${new Date().toISOString()} tags=${tags.join(',')} issues=${issueSummary} dryRun=${dryRun} ====\n`,
  )

  // Windows 上 detached:true 会导致 powershell 立刻退出且不跑脚本；
  // board/vite 进程常驻即可，子进程挂在其下异步跑。
  const child = spawn('powershell.exe', args, {
    cwd: runnerRoot,
    detached: false,
    stdio: ['ignore', out, out],
    windowsHide: true,
  })
  child.on('error', (err) => {
    try {
      fs.writeFileSync(out, `\n[board-spawn-error] ${String(err)}\n`)
    } catch {
      // ignore
    }
  })
  return { pid: child.pid ?? null, launchLog }
}

function parseWorkspaceMap(content: string): WorkspaceMapping[] {
  const mappings: WorkspaceMapping[] = []
  let current: Partial<WorkspaceMapping> | null = null
  const flush = () => {
    if (!current?.tag?.trim()) {
      current = null
      return
    }
    mappings.push({
      tag: current.tag.trim(),
      repo: (current.repo || '').trim(),
      branch: (current.branch || '').trim(),
    })
    current = null
  }
  for (const raw of content.split(/\r?\n/)) {
    const tagMatch = raw.match(/^\s*-\s+tag:\s*"([^"]*)"/)
    if (tagMatch) {
      flush()
      current = { tag: tagMatch[1] }
      continue
    }
    if (!current) continue
    const kv = raw.match(/^\s+(repo|branch):\s*"([^"]*)"/)
    if (kv) {
      const key = kv[1] as 'repo' | 'branch'
      current[key] = kv[2]
    }
  }
  flush()
  return mappings
}

function loadBoardConfig(dataDir: string): {
  baseUrl: string
  token: string
  sprintLabelPrefix: string
} {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8')) as {
      baseUrl?: string
      token?: string
      sprintLabelPrefix?: string
    }
    return {
      baseUrl: (raw.baseUrl || '').trim(),
      token: (raw.token || '').trim(),
      sprintLabelPrefix: (raw.sprintLabelPrefix || 'sprint/').trim() || 'sprint/',
    }
  } catch {
    return { baseUrl: '', token: '', sprintLabelPrefix: 'sprint/' }
  }
}

function loadTicketState(dataDir: string): Record<string, { sprint?: string }> {
  try {
    return JSON.parse(
      stripBom(fs.readFileSync(path.join(dataDir, 'ticket-state.json'), 'utf8')),
    ) as Record<string, { sprint?: string }>
  } catch {
    return {}
  }
}

async function fetchOpenIssues(
  baseUrl: string,
  token: string,
  owner: string,
  repo: string,
): Promise<GiteaIssueLite[]> {
  const root = baseUrl.replace(/\/$/, '')
  const all: GiteaIssueLite[] = []
  for (let page = 1; page <= 20; page++) {
    const url = `${root}/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues?state=open&type=issues&limit=50&page=${page}`
    const res = await fetch(url, {
      headers: { Authorization: `token ${token}`, Accept: 'application/json' },
    })
    if (!res.ok) {
      throw new Error(`Gitea ${owner}/${repo} issues HTTP ${res.status}`)
    }
    const batch = (await res.json()) as GiteaIssueLite[]
    if (!batch.length) break
    all.push(...batch.filter((i) => !i.pull_request))
    if (batch.length < 50) break
  }
  return all
}

function labelNames(issue: GiteaIssueLite): string[] {
  return (issue.labels || []).map((l) => l.name)
}

function isCurrentSprint(
  issue: GiteaIssueLite,
  owner: string,
  repo: string,
  sprintPrefix: string,
  ticketState: Record<string, { sprint?: string }>,
): boolean {
  const key = `${owner}/${repo}#${issue.number}`
  const override = ticketState[key]?.sprint
  if (override) return override === 'current'

  const prefix = sprintPrefix.toLowerCase()
  for (const name of labelNames(issue)) {
    if (!name.toLowerCase().startsWith(prefix)) continue
    const rest = name.slice(sprintPrefix.length).trim().toLowerCase()
    if (rest === 'current' || rest === 'current-sprint') return true
  }
  return false
}

function isExcluded(issue: GiteaIssueLite): boolean {
  const names = labelNames(issue).map((n) => n.toLowerCase())
  return names.includes('blocked') || names.includes('review')
}

/** 从 Current Sprint 符合条件的 issue 收集 workspace-map tag */
async function resolveTagsFromCurrentSprint(
  runnerRoot: string,
  dataDir: string,
): Promise<{ tags: string[]; issues: ResolvedIssue[]; mapPath: string }> {
  const mapPath = process.env.GITEA_WORKSPACE_MAP || DEFAULT_MAP
  if (!fs.existsSync(mapPath)) {
    throw new Error(`找不到 map 文件: ${mapPath}`)
  }
  const mappings = parseWorkspaceMap(fs.readFileSync(mapPath, 'utf8'))
  const knownTags = new Set(mappings.map((m) => m.tag))
  const repos = [
    ...new Set(mappings.map((m) => m.repo).filter((r) => r.includes('/'))),
  ]

  const cfg = loadBoardConfig(dataDir)
  if (!cfg.baseUrl || !cfg.token) {
    throw new Error('请先在 board 设置中配置 Gitea Base URL / Token')
  }
  const ticketState = loadTicketState(dataDir)

  const issues: ResolvedIssue[] = []
  const tagSet = new Set<string>()

  for (const full of repos) {
    const [owner, repo] = full.split('/')
    const list = await fetchOpenIssues(cfg.baseUrl, cfg.token, owner, repo)
    for (const issue of list) {
      if (!isCurrentSprint(issue, owner, repo, cfg.sprintLabelPrefix, ticketState)) continue
      if (isExcluded(issue)) continue
      const labels = labelNames(issue)
      const matched = labels.filter((n) => knownTags.has(n))
      if (!matched.length) continue
      for (const tag of matched) {
        tagSet.add(tag)
        issues.push({
          tag,
          repo: full,
          number: issue.number,
          title: issue.title,
          labels,
        })
      }
    }
  }

  return {
    tags: [...tagSet].sort((a, b) => a.localeCompare(b)),
    issues,
    mapPath,
  }
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.from(chunk))
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw.trim()) return {}
  return JSON.parse(raw)
}

function sendJson(res: { statusCode: number; setHeader: Function; end: Function }, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(body))
}

/** Cron：日志监测 + 由 board 解析 Current Sprint tag 后传给 daily-runner */
export function cronPlugin(): Plugin {
  let runnerRoot = ''
  let dataDir = ''

  return {
    name: 'gitea-sprint-board-cron',
    configResolved(config) {
      runnerRoot = path.resolve(config.root, 'daily-runner')
      dataDir = path.resolve(config.root, 'data')
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url || ''
        const url = new URL(rawUrl, 'http://127.0.0.1')
        const pathname = url.pathname
        if (!pathname.startsWith('/api/cron')) return next()

        try {
          if (pathname === '/api/cron/job') {
            if (req.method === 'GET') {
              const job = readJob(runnerRoot)
              const task = queryScheduledTask()
              sendJson(res, 200, { job, task, runnerRoot })
              return
            }
            if (req.method === 'PUT') {
              const body = (await readJsonBody(req)) as {
                schedule?: string
                dryRun?: boolean
                boardUrl?: string
                register?: boolean
                unregister?: boolean
              }
              const prev = readJob(runnerRoot)
              const schedule = normalizeSchedule(
                typeof body.schedule === 'string' ? body.schedule : prev.schedule,
              )
              const dryRun = body.dryRun !== undefined ? Boolean(body.dryRun) : prev.dryRun
              const boardUrl =
                typeof body.boardUrl === 'string' && body.boardUrl.trim()
                  ? body.boardUrl.trim()
                  : prev.boardUrl
              const job: CronJobConfig = {
                schedule,
                dryRun,
                boardUrl,
                updatedAt: new Date().toISOString(),
              }
              writeJob(runnerRoot, job)

              let task = queryScheduledTask()
              let registerMessage: string | null = null
              if (body.unregister) {
                unregisterSchedule(runnerRoot)
                registerMessage = `已卸载计划任务 ${TASK_NAME}`
                task = queryScheduledTask()
              } else if (body.register !== false) {
                registerSchedule(runnerRoot, schedule)
                registerMessage = `已注册 ${TASK_NAME} 每日 ${schedule}（经 board 解析 tag）`
                task = queryScheduledTask()
              }

              sendJson(res, 200, { job, task, registerMessage, runnerRoot })
              return
            }
            return next()
          }

          if (pathname === '/api/cron/resolve-tags' && req.method === 'GET') {
            const resolved = await resolveTagsFromCurrentSprint(runnerRoot, dataDir)
            sendJson(res, 200, {
              ...resolved,
              fetchedAt: new Date().toISOString(),
              rule: 'Current Sprint（sprint/current 或 ticket-state）且非 blocked/review，取 workspace-map 中的产品 tag',
            })
            return
          }

          if (pathname === '/api/cron/run' && req.method === 'POST') {
            const body = (await readJsonBody(req)) as {
              dryRun?: boolean
              issues?: ResolvedIssue[]
            }
            const job = readJob(runnerRoot)
            const resolved = await resolveTagsFromCurrentSprint(runnerRoot, dataDir)

            // 有勾选则只用勾选；定时任务未传 issues 时跑全部解析结果
            let selected = Array.isArray(body.issues)
              ? body.issues
                  .map((i) => ({
                    tag: String(i.tag || '').trim(),
                    repo: String(i.repo || '').trim(),
                    number: Number(i.number),
                    title: String(i.title || ''),
                    labels: Array.isArray(i.labels) ? i.labels.map(String) : [],
                  }))
                  .filter((i) => i.tag && i.number > 0)
              : resolved.issues

            // 仅保留仍落在本次解析集合内的条目，避免过期勾选
            if (resolved.issues.length) {
              const allowed = new Set(
                resolved.issues.map((i) => `${i.tag}::${i.repo}#${i.number}`),
              )
              selected = selected.filter((i) => allowed.has(`${i.tag}::${i.repo}#${i.number}`))
            }

            const tags = [...new Set(selected.map((i) => i.tag))].sort((a, b) =>
              a.localeCompare(b),
            )
            if (!tags.length || !selected.length) {
              sendJson(res, 200, {
                ok: false,
                tags: [],
                issues: selected,
                resolvedIssues: resolved.issues,
                message: '未选择任何可执行 issue，未启动 runner',
                day: today(),
              })
              return
            }
            const dryRun = body.dryRun !== undefined ? Boolean(body.dryRun) : job.dryRun
            const started = startRunNow(runnerRoot, tags, dryRun, selected)
            sendJson(res, 200, {
              ok: true,
              pid: started.pid,
              tags,
              issues: selected,
              dryRun,
              launchLog: started.launchLog,
              message: `已启动 run-all（tags=${tags.join(', ')} issues=${selected.length} dryRun=${dryRun}）`,
              day: today(),
            })
            return
          }

          if (req.method !== 'GET') return next()

          const logsRoot = path.join(runnerRoot, 'logs')
          const days = listLogDays(logsRoot)
          const day = url.searchParams.get('day') || days[0] || today()
          const logDir = path.join(logsRoot, day)

          if (pathname === '/api/cron' || pathname === '/api/cron/') {
            const tagsParam = url.searchParams.get('tags')
            const tags = tagsParam
              ? tagsParam.split(',').map((t) => t.trim()).filter(Boolean)
              : days.length && fs.existsSync(logDir)
                ? fs
                    .readdirSync(logDir)
                    .filter((f) => f.endsWith('.log'))
                    .map((f) => f.replace(/\.log$/, ''))
                : []

            const projects = tags.map((tag) => {
              const meta = readLogMeta(logDir, tag)
              const result = readResult(logDir, tag)
              let status = 'idle'
              if (result.finished) status = result.status
              else if (meta.hasLog) status = 'running'
              return {
                tag,
                status,
                detail: result.detail,
                finished: result.finished,
                hasLog: meta.hasLog,
                mtimeMs: meta.mtimeMs,
                size: meta.size,
              }
            })

            sendJson(res, 200, {
              runnerRoot,
              logDir: fs.existsSync(logDir) ? logDir : null,
              day,
              days,
              projects,
              fetchedAt: new Date().toISOString(),
            })
            return
          }

          if (pathname === '/api/cron/log') {
            const tag = url.searchParams.get('tag') || ''
            if (!tag) {
              sendJson(res, 400, { error: '缺少 tag' })
              return
            }
            const meta = readLogMeta(logDir, tag)
            const result = readResult(logDir, tag)
            let status = 'idle'
            if (result.finished) status = result.status
            else if (meta.hasLog) status = 'running'

            sendJson(res, 200, {
              tag,
              day,
              logDir: fs.existsSync(logDir) ? logDir : null,
              status,
              detail: result.detail,
              finished: result.finished,
              hasLog: meta.hasLog,
              mtimeMs: meta.mtimeMs,
              size: meta.size,
              content: meta.content,
              result: result.result,
              fetchedAt: new Date().toISOString(),
            })
            return
          }

          return next()
        } catch (e) {
          sendJson(res, 500, { error: String(e) })
        }
      })
    },
  }
}
