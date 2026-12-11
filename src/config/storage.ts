import { DEFAULT_CONFIG, type AppConfig, type DeviceInfo, type SprintBucket } from '../types'

const CONFIG_KEY = 'gitea-sprint-board:config'
const TICKET_STATE_KEY = 'gitea-sprint-board:ticket-state'
const DEVICES_KEY = 'gitea-sprint-board:devices'
const SPRINT_OVERRIDE_KEY = 'gitea-sprint-board:sprint-overrides'
const COLUMN_OVERRIDE_KEY = 'gitea-sprint-board:column-overrides'

export type OverrideMap = Record<string, string>

export type TicketState = {
  sprint?: SprintBucket
  column?: string
}

export type TicketStateMap = Record<string, TicketState>

export function issueKey(owner: string, repo: string, number: number) {
  return `${owner}/${repo}#${number}`
}

function loadLocalConfig(): AppConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY)
    if (!raw) return { ...DEFAULT_CONFIG }
    return { ...DEFAULT_CONFIG, ...JSON.parse(raw) }
  } catch {
    return { ...DEFAULT_CONFIG }
  }
}

function saveLocalConfig(config: AppConfig) {
  localStorage.setItem(CONFIG_KEY, JSON.stringify(config))
}

/** 合并旧版 localStorage 覆盖 */
export function loadLocalTicketState(): TicketStateMap {
  const state: TicketStateMap = {}
  try {
    const raw = localStorage.getItem(TICKET_STATE_KEY)
    if (raw) Object.assign(state, JSON.parse(raw))
  } catch {
    // ignore
  }
  try {
    const sprints = JSON.parse(localStorage.getItem(SPRINT_OVERRIDE_KEY) || '{}') as Record<
      string,
      SprintBucket
    >
    for (const [key, sprint] of Object.entries(sprints)) {
      state[key] = { ...state[key], sprint }
    }
  } catch {
    // ignore
  }
  try {
    const columns = JSON.parse(localStorage.getItem(COLUMN_OVERRIDE_KEY) || '{}') as OverrideMap
    for (const [key, column] of Object.entries(columns)) {
      state[key] = { ...state[key], column }
    }
  } catch {
    // ignore
  }
  return state
}

function saveLocalTicketState(state: TicketStateMap) {
  localStorage.setItem(TICKET_STATE_KEY, JSON.stringify(state))
  // 同步拆一份旧 key，便于兼容
  const sprints: Record<string, SprintBucket> = {}
  const columns: OverrideMap = {}
  for (const [key, value] of Object.entries(state)) {
    if (value.sprint) sprints[key] = value.sprint
    if (value.column) columns[key] = value.column
  }
  localStorage.setItem(SPRINT_OVERRIDE_KEY, JSON.stringify(sprints))
  localStorage.setItem(COLUMN_OVERRIDE_KEY, JSON.stringify(columns))
}

/**
 * 磁盘优先：ticket-state.json 已有的 sprint/column 不被 localStorage 旧值覆盖。
 * localStorage 只补齐磁盘缺失的 key/字段（兼容仅存在于浏览器的临时状态）。
 */
function mergeTicketState(disk: TicketStateMap, local: TicketStateMap): TicketStateMap {
  const merged: TicketStateMap = { ...disk }
  for (const [key, value] of Object.entries(local)) {
    if (!merged[key]) {
      merged[key] = { ...value }
      continue
    }
    merged[key] = {
      sprint: merged[key].sprint ?? value.sprint,
      column: merged[key].column ?? value.column,
    }
  }
  return merged
}

export function loadConfig(): AppConfig {
  return loadLocalConfig()
}

function loadLocalDevices(): DeviceInfo[] {
  try {
    const raw = localStorage.getItem(DEVICES_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as DeviceInfo[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function saveLocalDevices(devices: DeviceInfo[]) {
  localStorage.setItem(DEVICES_KEY, JSON.stringify(devices))
}

async function persistPut(partial: {
  config?: AppConfig
  ticketState?: TicketStateMap
  devices?: DeviceInfo[]
}) {
  const res = await fetch('/api/persist', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(partial),
  })
  if (!res.ok && res.status !== 204) {
    throw new Error(`保存到磁盘失败: HTTP ${res.status}`)
  }
}

export async function hydrateFromDisk(): Promise<{
  config: AppConfig
  ticketState: TicketStateMap
  devices: DeviceInfo[]
}> {
  const localTickets = loadLocalTicketState()
  const localDevices = loadLocalDevices()
  try {
    const res = await fetch('/api/persist')
    if (res.ok) {
      const data = (await res.json()) as {
        config?: Partial<AppConfig> | null
        ticketState?: TicketStateMap
        devices?: DeviceInfo[]
        sprintOverrides?: Record<string, SprintBucket>
        columnOverrides?: OverrideMap
      }
      const config: AppConfig = data.config
        ? { ...DEFAULT_CONFIG, ...data.config }
        : loadLocalConfig()

      let diskTickets: TicketStateMap = { ...(data.ticketState || {}) }
      // 兼容旧接口字段
      for (const [key, sprint] of Object.entries(data.sprintOverrides || {})) {
        diskTickets[key] = { ...diskTickets[key], sprint }
      }
      for (const [key, column] of Object.entries(data.columnOverrides || {})) {
        diskTickets[key] = { ...diskTickets[key], column }
      }

      const ticketState = mergeTicketState(diskTickets, localTickets)
      const diskDevices = Array.isArray(data.devices) ? data.devices : []
      // 磁盘优先；磁盘为空时回退 localStorage
      const devices = diskDevices.length ? diskDevices : localDevices
      saveLocalConfig(config)
      saveLocalTicketState(ticketState)
      saveLocalDevices(devices)
      // 写回磁盘，保证合并结果长期保存
      try {
        await persistPut({ ticketState, devices })
      } catch {
        // ignore
      }
      return { config, ticketState, devices }
    }
  } catch {
    // ignore
  }
  return {
    config: loadLocalConfig(),
    ticketState: localTickets,
    devices: localDevices,
  }
}

export async function saveDevices(devices: DeviceInfo[]) {
  saveLocalDevices(devices)
  await persistPut({ devices })
}

export async function saveConfig(config: AppConfig) {
  saveLocalConfig(config)
  await persistPut({ config })
}

export async function saveTicketState(map: TicketStateMap): Promise<TicketStateMap> {
  saveLocalTicketState(map)
  await persistPut({ ticketState: map })
  return map
}

export async function saveTicketStatePatch(
  key: string,
  patch: TicketState,
  current?: TicketStateMap,
): Promise<TicketStateMap> {
  const map = { ...(current || loadLocalTicketState()) }
  map[key] = { ...map[key], ...patch }
  return saveTicketState(map)
}

/** @deprecated 兼容旧调用 */
export async function saveSprintOverride(key: string, sprint: SprintBucket) {
  return saveTicketStatePatch(key, { sprint })
}

/** @deprecated 兼容旧调用 */
export async function saveColumnOverride(key: string, column: string) {
  return saveTicketStatePatch(key, { column })
}

export function ticketStateToOverrides(ticketState: TicketStateMap): {
  sprintOverrides: Record<string, SprintBucket>
  columnOverrides: OverrideMap
} {
  const sprintOverrides: Record<string, SprintBucket> = {}
  const columnOverrides: OverrideMap = {}
  for (const [key, value] of Object.entries(ticketState)) {
    if (value.sprint) sprintOverrides[key] = value.sprint
    if (value.column) columnOverrides[key] = value.column
  }
  return { sprintOverrides, columnOverrides }
}
