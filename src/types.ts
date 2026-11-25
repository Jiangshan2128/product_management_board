/** Gitea Issue（跨仓聚合后的统一任务） */
export type SprintBucket = 'current' | 'next' | 'backlog'

export interface GiteaLabel {
  id: number
  name: string
  color: string
  description?: string
}

export interface GiteaUser {
  id: number
  login: string
  full_name?: string
  avatar_url?: string
}

export interface GiteaIssue {
  id: number
  number: number
  title: string
  body?: string
  state: 'open' | 'closed'
  html_url: string
  labels: GiteaLabel[]
  milestone?: { id: number; title: string } | null
  assignees?: GiteaUser[]
  user?: GiteaUser
  created_at: string
  updated_at: string
  pull_request?: unknown
}

/** 带仓库信息的任务卡片 */
export interface BoardIssue extends GiteaIssue {
  repoFullName: string
  owner: string
  repo: string
  /** 看板列名 */
  column: string
  /** Sprint 归属 */
  sprint: SprintBucket
}

export interface AppConfig {
  /** 经代理访问时用 /api/gitea；直连时填完整 baseUrl */
  baseUrl: string
  /** 是否走 Vite 代理 */
  useProxy: boolean
  token: string
  /** owner/repo 列表 */
  repos: string[]
  statusLabelPrefix: string
  sprintLabelPrefix: string
  /** 默认列（可被自动发现的 status 标签扩展） */
  defaultColumns: string[]
  /** 仅我创建或指派给我的 Issue */
  onlyMine: boolean
}

export const DEFAULT_CONFIG: AppConfig = {
  baseUrl: 'http://192.168.91.99:3000',
  useProxy: true,
  token: '',
  repos: [],
  statusLabelPrefix: 'status/',
  sprintLabelPrefix: 'sprint/',
  defaultColumns: ['In Progress', 'Blocked', 'Review', 'Done'],
  onlyMine: true,
}

/** 本地维护的测试/目标设备信息 */
export interface DeviceInfo {
  id: string
  /** 设备名称，如 CST-10 */
  name: string
  /** 型号 */
  model: string
  /** 分辨率，如 1920x1200 */
  resolution: string
  /** 像素密度，如 280dpi / 1.75x */
  density: string
  /** 系统版本号，如 Android 12 / 4.4.2 */
  osVersion: string
  /** API Level，可选 */
  apiLevel: string
  /** 备注 */
  notes: string
  updatedAt: string
}

export function createEmptyDevice(partial?: Partial<DeviceInfo>): DeviceInfo {
  return {
    id: partial?.id || `dev-${Date.now()}`,
    name: '',
    model: '',
    resolution: '',
    density: '',
    osVersion: '',
    apiLevel: '',
    notes: '',
    updatedAt: new Date().toISOString(),
    ...partial,
  }
}
