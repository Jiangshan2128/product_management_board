import type { AppConfig, GiteaIssue, GiteaLabel, GiteaUser } from '../types'

function apiRoot(config: AppConfig) {
  if (config.useProxy) return '/api/gitea/api/v1'
  return `${config.baseUrl.replace(/\/$/, '')}/api/v1`
}

async function giteaFetch<T>(
  config: AppConfig,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  if (!config.token.trim()) {
    throw new Error('请先在设置中填写 Gitea Token')
  }
  const headers = new Headers(init.headers)
  headers.set('Authorization', `token ${config.token}`)
  headers.set('Accept', 'application/json')
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const res = await fetch(`${apiRoot(config)}${path}`, { ...init, headers })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Gitea API ${res.status}: ${text || res.statusText}`)
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

export function parseRepo(fullName: string): { owner: string; repo: string } {
  const [owner, repo] = fullName.split('/')
  if (!owner || !repo) throw new Error(`仓库格式应为 owner/repo：${fullName}`)
  return { owner, repo }
}

export async function getCurrentUser(config: AppConfig): Promise<GiteaUser> {
  return giteaFetch<GiteaUser>(config, '/user')
}

function isRelatedToMe(issue: GiteaIssue, login: string) {
  const me = login.toLowerCase()
  if (issue.user?.login?.toLowerCase() === me) return true
  return (issue.assignees || []).some((a) => a.login?.toLowerCase() === me)
}

async function listOpenIssuesPaged(
  config: AppConfig,
  owner: string,
  repo: string,
  extraQuery = '',
): Promise<GiteaIssue[]> {
  const all: GiteaIssue[] = []
  let page = 1
  const suffix = extraQuery ? `&${extraQuery}` : ''
  while (page <= 20) {
    const batch = await giteaFetch<GiteaIssue[]>(
      config,
      `/repos/${owner}/${repo}/issues?state=open&type=issues&limit=50&page=${page}${suffix}`,
    )
    if (!batch.length) break
    all.push(...batch.filter((i) => !i.pull_request))
    if (batch.length < 50) break
    page += 1
  }
  return all
}

/** 只拉取单仓 open issues；onlyMine 时仅保留我创建或指派给我的 */
export async function listRepoIssues(
  config: AppConfig,
  owner: string,
  repo: string,
  myLogin?: string,
): Promise<GiteaIssue[]> {
  if (!config.onlyMine || !myLogin) {
    return listOpenIssuesPaged(config, owner, repo)
  }

  const login = encodeURIComponent(myLogin)
  // 分别按创建者 / 指派者拉取后合并（再本地兜底过滤）
  const [created, assigned] = await Promise.all([
    listOpenIssuesPaged(config, owner, repo, `created_by=${login}`).catch(() => [] as GiteaIssue[]),
    listOpenIssuesPaged(config, owner, repo, `assigned=${login}`).catch(() => [] as GiteaIssue[]),
  ])

  const merged = new Map<number, GiteaIssue>()
  for (const issue of [...created, ...assigned]) merged.set(issue.id, issue)

  // 若服务端过滤参数无效导致结果为空，回退全量 open 再本地过滤
  if (merged.size === 0) {
    const all = await listOpenIssuesPaged(config, owner, repo)
    return all.filter((i) => isRelatedToMe(i, myLogin))
  }

  return [...merged.values()].filter((i) => isRelatedToMe(i, myLogin))
}

export async function listRepoLabels(
  config: AppConfig,
  owner: string,
  repo: string,
): Promise<GiteaLabel[]> {
  return giteaFetch<GiteaLabel[]>(config, `/repos/${owner}/${repo}/labels?limit=100`)
}

/** 用标签名替换 Issue 全部标签（内部解析为 label id） */
export async function replaceIssueLabels(
  config: AppConfig,
  owner: string,
  repo: string,
  index: number,
  labelNames: string[],
): Promise<GiteaIssue> {
  const existing = await listRepoLabels(config, owner, repo)
  const ids: number[] = []
  for (const name of labelNames) {
    let found = existing.find((l) => l.name.toLowerCase() === name.toLowerCase())
    if (!found) {
      found = await ensureLabel(config, owner, repo, name)
      existing.push(found)
    }
    ids.push(found.id)
  }
  return giteaFetch<GiteaIssue>(config, `/repos/${owner}/${repo}/issues/${index}/labels`, {
    method: 'PUT',
    body: JSON.stringify({ labels: ids }),
  })
}

export async function ensureLabel(
  config: AppConfig,
  owner: string,
  repo: string,
  name: string,
  color = '0052CC',
): Promise<GiteaLabel> {
  const existing = await listRepoLabels(config, owner, repo)
  const found = existing.find((l) => l.name.toLowerCase() === name.toLowerCase())
  if (found) return found
  return giteaFetch<GiteaLabel>(config, `/repos/${owner}/${repo}/labels`, {
    method: 'POST',
    body: JSON.stringify({ name, color, description: 'gitea-sprint-board' }),
  })
}

export async function setIssueState(
  config: AppConfig,
  owner: string,
  repo: string,
  index: number,
  state: 'open' | 'closed',
): Promise<GiteaIssue> {
  return giteaFetch<GiteaIssue>(config, `/repos/${owner}/${repo}/issues/${index}`, {
    method: 'PATCH',
    body: JSON.stringify({ state }),
  })
}
