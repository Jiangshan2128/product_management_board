import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { Board } from './components/Board'
import { CronPage } from './components/CronPage'
import { DeviceInfoPage } from './components/DeviceInfoPage'
import { SettingsModal } from './components/SettingsModal'
import { SprintBacklogPage } from './components/SprintBacklogPage'
import { VersionsPage } from './components/VersionsPage'
import { useBoardData } from './hooks/useBoardData'

const pageTitle: Record<string, string> = {
  '/board': 'Active sprints',
  '/backlog': 'Backlog',
  '/devices': '设备信息',
  '/versions': 'Versions',
  '/cron': 'Cron',
}

export default function App() {
  const data = useBoardData()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const location = useLocation()
  const title = pageTitle[location.pathname] || 'Board'

  // 仅在磁盘配置加载完成后，若缺少必要项才自动打开设置
  useEffect(() => {
    if (!data.ready) return
    if (!data.config.token || !data.config.repos.length) {
      setSettingsOpen(true)
    }
  }, [data.ready])

  const current = data.bySprint('current')
  const next = data.bySprint('next')
  const backlog = data.bySprint('backlog')

  return (
    <div className="app-shell">
      <aside className="global-nav">
        <div className="brand" title="Gitea Sprint Board">
          GS
        </div>
        <button type="button" title="看板" className={location.pathname === '/board' ? 'active' : ''}>
          ▦
        </button>
        <button type="button" title="设置" onClick={() => setSettingsOpen(true)}>
          ⚙
        </button>
      </aside>

      <aside className="project-sidebar">
        <div className="project-title">
          <div className="avatar">GJ</div>
          <div>
            <h1>Gitea Projects</h1>
            <p className="muted">跨仓库 Sprint 看板</p>
          </div>
        </div>

        <NavLink className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`} to="/board">
          ▦ 看板（Current Sprint）
        </NavLink>
        <NavLink className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`} to="/backlog">
          ≡ Backlog
        </NavLink>
        <NavLink className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`} to="/devices">
          ⧉ 设备信息
        </NavLink>
        <NavLink className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`} to="/versions">
          ⌁ Versions
        </NavLink>
        <NavLink className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`} to="/cron">
          ⏱ Cron
        </NavLink>
      </aside>

      <header className="topbar">
        <h2>{title}</h2>
        <div className="topbar-actions">
          <span className="chip">
            仓库 <strong>{data.config.repos.length}</strong>
          </span>
          {data.meLogin ? (
            <span className="chip">
              用户 <strong>{data.meLogin}</strong>
            </span>
          ) : null}
          <span className="chip">
            Issues <strong>{data.issues.length}</strong>
            {data.config.onlyMine !== false ? '（仅与我有关）' : ''}
          </span>
          <button type="button" className="btn" onClick={() => void data.refresh()} disabled={data.loading}>
            {data.loading ? '同步中…' : '刷新'}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setSettingsOpen(true)}>
            设置
          </button>
        </div>
      </header>

      <main className="main">
        {data.error ? (
          <div className="banner-error">
            {data.error}
            <button type="button" className="btn" style={{ marginLeft: 12 }} onClick={() => data.setError(null)}>
              关闭
            </button>
          </div>
        ) : null}

        <Routes>
          <Route path="/" element={<Navigate to="/board" replace />} />
          <Route path="/current" element={<Navigate to="/backlog" replace />} />
          <Route path="/next" element={<Navigate to="/backlog" replace />} />
          <Route
            path="/board"
            element={
              <>
                <div className="toolbar">
                  <span className="chip">
                    Current Sprint <strong>{current.length}</strong>
                  </span>
                  <span className="chip">Blocked 列由 blocked 标签驱动；其它列用 status/*</span>
                </div>
                {current.length || data.loading ? (
                  <Board columns={data.columns} issues={current} onMove={data.moveToColumn} />
                ) : (
                  <div className="empty">
                    Current Sprint 暂无任务。请到 Backlog 页把故事拖入 Current Sprint。
                  </div>
                )}
              </>
            }
          />
          <Route
            path="/backlog"
            element={
              <SprintBacklogPage
                current={current}
                next={next}
                backlog={backlog}
                onMoveSprint={data.moveToSprint}
              />
            }
          />
          <Route
            path="/devices"
            element={
              <DeviceInfoPage devices={data.devices} onSave={data.updateDevices} />
            }
          />
          <Route path="/versions" element={<VersionsPage />} />
          <Route path="/cron" element={<CronPage />} />
        </Routes>
      </main>

      <SettingsModal
        open={settingsOpen}
        config={data.config}
        onClose={() => setSettingsOpen(false)}
        onSave={data.updateConfig}
      />
    </div>
  )
}
