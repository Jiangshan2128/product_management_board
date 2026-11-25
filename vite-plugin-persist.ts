import fs from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'

type PersistBody = {
  config?: unknown
  ticketState?: unknown
  devices?: unknown
  sprintOverrides?: unknown
  columnOverrides?: unknown
}

function readJson(file: string, fallback: unknown) {
  try {
    if (!fs.existsSync(file)) return fallback
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

function writeJson(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8')
}

function removeFile(file: string) {
  try {
    if (fs.existsSync(file)) fs.unlinkSync(file)
  } catch {
    // ignore
  }
}

/**
 * 一次性把旧版 sprint/column 覆盖迁移进 ticket-state，并删除旧文件。
 * 旧逻辑每次 GET 都用 sprint-overrides.json 覆盖 ticket-state，
 * 导致拖拽更新 ticket-state 后一刷新又被旧值冲掉。
 */
function migrateTicketStateOnce(
  dataDir: string,
): Record<string, { sprint?: string; column?: string }> {
  const ticketFile = path.join(dataDir, 'ticket-state.json')
  const sprintFile = path.join(dataDir, 'sprint-overrides.json')
  const columnFile = path.join(dataDir, 'column-overrides.json')

  const state = {
    ...(readJson(ticketFile, {}) as Record<string, { sprint?: string; column?: string }>),
  }

  const hasLegacy =
    (fs.existsSync(sprintFile) && Object.keys(readJson(sprintFile, {}) as object).length > 0) ||
    (fs.existsSync(columnFile) && Object.keys(readJson(columnFile, {}) as object).length > 0)

  if (hasLegacy) {
    const sprints = readJson(sprintFile, {}) as Record<string, string>
    const columns = readJson(columnFile, {}) as Record<string, string>
    // 仅补齐 ticket-state 中尚未记录的字段，绝不覆盖已有 sprint/column
    for (const [key, sprint] of Object.entries(sprints)) {
      if (!state[key]?.sprint) state[key] = { ...state[key], sprint }
    }
    for (const [key, column] of Object.entries(columns)) {
      if (!state[key]?.column) state[key] = { ...state[key], column }
    }
    writeJson(ticketFile, state)
    removeFile(sprintFile)
    removeFile(columnFile)
  }

  return state
}

/** 开发服务器持久化：设置 + ticket 状态写入 data/ */
export function persistPlugin(): Plugin {
  let dataDir = ''

  return {
    name: 'gitea-sprint-board-persist',
    configResolved(config) {
      dataDir = path.resolve(config.root, 'data')
      fs.mkdirSync(dataDir, { recursive: true })
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/persist')) return next()

        const configFile = path.join(dataDir, 'config.json')
        const ticketFile = path.join(dataDir, 'ticket-state.json')
        const devicesFile = path.join(dataDir, 'devices.json')
        const sprintFile = path.join(dataDir, 'sprint-overrides.json')
        const columnFile = path.join(dataDir, 'column-overrides.json')

        if (req.method === 'GET' && (req.url === '/api/persist' || req.url.startsWith('/api/persist?'))) {
          const ticketState = migrateTicketStateOnce(dataDir)
          const payload = {
            config: readJson(configFile, null),
            ticketState,
            devices: readJson(devicesFile, []),
          }
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(JSON.stringify(payload))
          return
        }

        if (req.method === 'PUT' && req.url === '/api/persist') {
          const chunks: Buffer[] = []
          for await (const chunk of req) chunks.push(Buffer.from(chunk))
          try {
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as PersistBody
            if (body.config !== undefined) writeJson(configFile, body.config)
            if (body.devices !== undefined) writeJson(devicesFile, body.devices)

            if (body.ticketState !== undefined) {
              writeJson(ticketFile, body.ticketState)
              // ticket-state 为唯一权威，避免旧 override 文件再次覆盖
              removeFile(sprintFile)
              removeFile(columnFile)
            }

            // 兼容旧客户端：若只传 sprint/column overrides，合并进 ticket-state（不覆盖已有字段以外的更新意图时仍写入传入值）
            if (body.sprintOverrides !== undefined || body.columnOverrides !== undefined) {
              const current = {
                ...(readJson(ticketFile, {}) as Record<string, { sprint?: string; column?: string }>),
              }
              const sprints = (body.sprintOverrides || {}) as Record<string, string>
              const columns = (body.columnOverrides || {}) as Record<string, string>
              for (const [key, sprint] of Object.entries(sprints)) {
                current[key] = { ...current[key], sprint }
              }
              for (const [key, column] of Object.entries(columns)) {
                current[key] = { ...current[key], column }
              }
              writeJson(ticketFile, current)
              removeFile(sprintFile)
              removeFile(columnFile)
            }

            res.statusCode = 204
            res.end()
          } catch (e) {
            res.statusCode = 400
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.end(JSON.stringify({ error: String(e) }))
          }
          return
        }

        next()
      })
    },
  }
}
