import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Plugin } from 'vite'

export type WorkspaceMapping = {
  tag: string
  repo: string
  workspace: string
  branch: string
  notes: string
}

export type ProjectVersionRow = {
  tag: string
  repo: string
  workspace: string
  branch: string
  notes: string
  versionName: string | null
  versionCode: string | null
  source: string | null
  error: string | null
}

type GiteaAppConfig = {
  baseUrl?: string
  token?: string
}

const DEFAULT_MAP = path.join(os.homedir(), '.agents', 'gitea-workspace-map.yaml')

function parseWorkspaceMap(content: string): WorkspaceMapping[] {
  const mappings: WorkspaceMapping[] = []
  let current: Partial<WorkspaceMapping> | null = null

  const flush = () => {
    if (!current?.tag?.trim() || !current.workspace?.trim()) {
      current = null
      return
    }
    mappings.push({
      tag: current.tag.trim(),
      repo: (current.repo || '').trim(),
      workspace: current.workspace.trim().replace(/\//g, path.sep),
      branch: (current.branch || '').trim(),
      notes: (current.notes || '').trim(),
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
    const kv = raw.match(/^\s+(repo|workspace|branch|notes):\s*"([^"]*)"/)
    if (kv) {
      const key = kv[1] as keyof WorkspaceMapping
      current[key] = kv[2]
    }
  }
  flush()
  return mappings
}

function loadGiteaConfig(dataDir: string): GiteaAppConfig {
  try {
    const raw = fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8')
    return JSON.parse(raw) as GiteaAppConfig
  } catch {
    return {}
  }
}

function gitShow(workspace: string, branch: string, filePath: string): string | null {
  if (!branch || !fs.existsSync(workspace)) return null
  try {
    return execFileSync('git', ['-C', workspace, 'show', `${branch}:${filePath}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024,
    })
  } catch {
    return null
  }
}

function readLocal(workspace: string, filePath: string): string | null {
  if (!fs.existsSync(workspace)) return null
  const full = path.join(workspace, filePath)
  try {
    if (!fs.existsSync(full)) return null
    return fs.readFileSync(full, 'utf8')
  } catch {
    return null
  }
}

async function giteaRawFile(
  baseUrl: string,
  token: string,
  owner: string,
  repo: string,
  filePath: string,
  ref: string,
): Promise<string | null> {
  const root = baseUrl.replace(/\/$/, '')
  const url = `${root}/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/raw/${filePath
    .split('/')
    .map(encodeURIComponent)
    .join('/')}?ref=${encodeURIComponent(ref)}`
  try {
    const res = await fetch(url, {
      headers: {
        Authorization: `token ${token}`,
        Accept: 'application/octet-stream',
      },
    })
    if (!res.ok) return null
    return await res.text()
  } catch {
    return null
  }
}

function extractVersionNameFallback(gradleText: string): string | null {
  let m = gradleText.match(/\bversionName\s*\(?\s*['"]([^'"]+)['"]/)
  if (m) return m[1].trim()
  m = gradleText.match(
    /\bversionName\s*\(\s*findProperty\([^)]+\)\s*\?:\s*['"]([^'"]+)['"]\s*\)/,
  )
  return m ? m[1].trim() : null
}

function extractVersionCodeFallback(gradleText: string): string | null {
  let m = gradleText.match(/\bversionCode\s*\(?\s*(\d+)\s*\)?/)
  if (m) return m[1]
  m = gradleText.match(
    /\bversionCode\s*\(\s*\(\s*findProperty\([^)]+\)\s*\?:\s*['"]?(\d+)['"]?/,
  )
  return m ? m[1] : null
}

function extractProperty(propsText: string, key: string): string | null {
  const re = new RegExp(`^\\s*${key}\\s*=\\s*(.+)\\s*$`, 'm')
  const m = propsText.match(re)
  return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : null
}

type FileReader = (filePath: string) => Promise<string | null> | string | null

async function resolveWithReader(
  readFile: FileReader,
  sourcePrefix: string,
): Promise<{ versionName: string | null; versionCode: string | null; source: string } | null> {
  const candidates = ['app/build.gradle', 'app/build.gradle.kts', 'build.gradle', 'build.gradle.kts']
  for (const rel of candidates) {
    const gradle = await readFile(rel)
    if (!gradle) continue

    const props = await readFile('gradle.properties')
    const usesProps = /findProperty\s*\(\s*['"]appVersionName['"]\s*\)/.test(gradle)

    let versionName: string | null = null
    let versionCode: string | null = null
    let source = `${sourcePrefix}:${rel}`

    if (usesProps && props) {
      versionName = extractProperty(props, 'appVersionName')
      versionCode = extractProperty(props, 'appVersionCode')
      if (versionName) source = `${sourcePrefix}:gradle.properties`
    }

    if (!versionName) versionName = extractVersionNameFallback(gradle)
    if (!versionCode) versionCode = extractVersionCodeFallback(gradle)

    if (versionName || versionCode) {
      return { versionName, versionCode, source }
    }
  }

  const pkgText = await readFile('package.json')
  if (pkgText) {
    try {
      const pkg = JSON.parse(pkgText) as { version?: string }
      if (pkg.version) {
        return {
          versionName: pkg.version,
          versionCode: null,
          source: `${sourcePrefix}:package.json`,
        }
      }
    } catch {
      // ignore
    }
  }
  return null
}

async function resolveProjectVersion(
  mapping: WorkspaceMapping,
  gitea: GiteaAppConfig,
): Promise<ProjectVersionRow> {
  const base: ProjectVersionRow = {
    tag: mapping.tag,
    repo: mapping.repo,
    workspace: mapping.workspace,
    branch: mapping.branch,
    notes: mapping.notes,
    versionName: null,
    versionCode: null,
    source: null,
    error: null,
  }

  const branch = mapping.branch || 'master'
  const [owner, repo] = mapping.repo.includes('/') ? mapping.repo.split('/') : [null, null]
  const baseUrl = (gitea.baseUrl || '').trim()
  const token = (gitea.token || '').trim()

  // 1) 优先读 Gitea 远程仓库（不依赖本地是否已 pull）
  if (owner && repo && baseUrl && token) {
    const remote = await resolveWithReader(
      (filePath) => giteaRawFile(baseUrl, token, owner, repo, filePath, branch),
      `gitea:${mapping.repo}@${branch}`,
    )
    if (remote) {
      return {
        ...base,
        versionName: remote.versionName,
        versionCode: remote.versionCode,
        source: remote.source,
      }
    }
  }

  // 2) 回退：本地 git show 基线分支
  const localGit = await resolveWithReader(
    (filePath) => gitShow(mapping.workspace, branch, filePath),
    `git:${branch}`,
  )
  if (localGit) {
    return {
      ...base,
      versionName: localGit.versionName,
      versionCode: localGit.versionCode,
      source: localGit.source,
    }
  }

  // 3) 再回退：工作区文件
  const localFile = await resolveWithReader(
    (filePath) => readLocal(mapping.workspace, filePath),
    'local',
  )
  if (localFile) {
    return {
      ...base,
      versionName: localFile.versionName,
      versionCode: localFile.versionCode,
      source: localFile.source,
    }
  }

  if (!mapping.repo) {
    return { ...base, error: '无 Gitea repo，且本地未找到 versionName' }
  }
  if (!token || !baseUrl) {
    return { ...base, error: '请先在设置中配置 Gitea Base URL / Token' }
  }
  return { ...base, error: '远程与本地均未找到 versionName' }
}

/** 读取 workspace map；优先从 Gitea 远程分支取最新版本 */
export function versionsPlugin(): Plugin {
  let dataDir = ''

  return {
    name: 'gitea-sprint-board-versions',
    configResolved(config) {
      dataDir = path.resolve(config.root, 'data')
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url || ''
        const isVersions = url === '/api/versions' || url.startsWith('/api/versions?')
        const isTags = url === '/api/workspace-tags' || url.startsWith('/api/workspace-tags?')
        if (!isVersions && !isTags) return next()
        if (req.method !== 'GET') return next()

        try {
          const mapPath = process.env.GITEA_WORKSPACE_MAP || DEFAULT_MAP
          if (!fs.existsSync(mapPath)) {
            res.statusCode = 404
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(JSON.stringify({ error: `找不到 map 文件: ${mapPath}` }))
            return
          }
          const content = fs.readFileSync(mapPath, 'utf8')
          const mappings = parseWorkspaceMap(content)

          if (isTags) {
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(
              JSON.stringify({
                mapPath,
                tags: mappings.map((m) => ({
                  tag: m.tag,
                  repo: m.repo,
                  branch: m.branch,
                })),
              }),
            )
            return
          }

          const gitea = loadGiteaConfig(dataDir)
          const projects = await Promise.all(
            mappings.map((m) => resolveProjectVersion(m, gitea)),
          )
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(
            JSON.stringify({
              mapPath,
              fetchedAt: new Date().toISOString(),
              sourcePriority: ['gitea-remote', 'local-git', 'local-file'],
              projects,
            }),
          )
        } catch (e) {
          res.statusCode = 500
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(JSON.stringify({ error: String(e) }))
        }
      })
    },
  }
}
