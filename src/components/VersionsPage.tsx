import { useCallback, useEffect, useState } from 'react'

type ProjectVersionRow = {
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

type VersionsResponse = {
  mapPath: string
  fetchedAt: string
  projects: ProjectVersionRow[]
}

export function VersionsPage() {
  const [data, setData] = useState<VersionsResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/versions')
      const json = (await res.json()) as VersionsResponse & { error?: string }
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`)
      setData(json)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  return (
    <div className="versions-page">
      <div className="toolbar">
        <span className="chip">
          项目 <strong>{data?.projects.length ?? 0}</strong>
        </span>
        <span className="chip">优先读 Gitea 远程仓库（不依赖本地 pull）</span>
        {data?.fetchedAt ? (
          <span className="chip">更新于 {new Date(data.fetchedAt).toLocaleString()}</span>
        ) : null}
        <button type="button" className="btn btn-primary" onClick={() => void refresh()} disabled={loading}>
          {loading ? '读取中…' : '刷新版本'}
        </button>
      </div>

      {error ? <div className="banner-error">{error}</div> : null}

      {data?.mapPath ? <p className="form-hint">Map：{data.mapPath}</p> : null}

      <div className="panel versions-table-wrap">
        <div className="versions-table-head">
          <span>Tag</span>
          <span>版本</span>
          <span>versionCode</span>
          <span>仓库</span>
          <span>分支</span>
          <span>来源</span>
        </div>
        {!data?.projects.length && !loading ? (
          <div className="sprint-empty">暂无项目条目</div>
        ) : (
          data?.projects.map((row) => (
            <div key={`${row.tag}::${row.branch}`} className="versions-table-row" title={row.workspace}>
              <span className="versions-tag">{row.tag}</span>
              <span className={`versions-ver${row.versionName ? '' : ' muted'}`}>
                {row.versionName || row.error || '—'}
              </span>
              <span className="muted">{row.versionCode || '—'}</span>
              <span className="muted-repo">{row.repo || '（无 Gitea repo）'}</span>
              <span className="muted">{row.branch || '—'}</span>
              <span className="muted">{row.source || row.error || '—'}</span>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
