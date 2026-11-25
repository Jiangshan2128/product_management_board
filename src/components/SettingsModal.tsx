import { useEffect, useState } from 'react'
import type { AppConfig } from '../types'

interface Props {
  open: boolean
  config: AppConfig
  onClose: () => void
  onSave: (config: AppConfig) => void
}

function reposToText(repos: string[]) {
  return repos.join('\n')
}

function textToRepos(value: string) {
  return value
    .split(/[\n,;，；]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

export function SettingsModal({ open, config, onClose, onSave }: Props) {
  const [draft, setDraft] = useState(config)
  const [reposText, setReposText] = useState(reposToText(config.repos))

  useEffect(() => {
    if (!open) return
    setDraft(config)
    setReposText(reposToText(config.repos))
  }, [open, config])

  if (!open) return null

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>项目设置</h3>
        <p className="form-hint">
          连接内网 Gitea，聚合多个仓库的 Issues。看板列由标签
          <code> status/* </code>
          驱动；Sprint 由
          <code> sprint/current|next|backlog </code>
          驱动。
        </p>

        <div className="form-row">
          <label>Gitea Base URL</label>
          <input
            value={draft.baseUrl}
            onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
            placeholder="http://192.168.91.99:3000"
          />
        </div>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={draft.useProxy}
            onChange={(e) => setDraft({ ...draft, useProxy: e.target.checked })}
          />
          开发模式走 Vite 代理（/api/gitea，避免 CORS）
        </label>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={draft.onlyMine !== false}
            onChange={(e) => setDraft({ ...draft, onlyMine: e.target.checked })}
          />
          仅与我有关（我创建 / 指派给我）
        </label>

        <div className="form-row">
          <label>Access Token</label>
          <input
            type="password"
            value={draft.token}
            onChange={(e) => setDraft({ ...draft, token: e.target.value })}
            placeholder="Gitea personal access token"
          />
        </div>

        <div className="form-row">
          <label>仓库列表（每行一个 owner/repo，也可用逗号分隔）</label>
          <textarea
            value={reposText}
            onChange={(e) => setReposText(e.target.value)}
            placeholder={'Android-Common/BK-Core-Library\nBK-A3/BK-A3-Android'}
            rows={5}
          />
        </div>
        <p className="form-hint">支持换行输入多个仓库。</p>

        <div className="form-row">
          <label>默认看板列（逗号分隔，可自动扩展）</label>
          <input
            value={draft.defaultColumns.join(', ')}
            onChange={(e) =>
              setDraft({
                ...draft,
                defaultColumns: e.target.value
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean),
              })
            }
          />
        </div>

        <div className="form-row">
          <label>状态标签前缀</label>
          <input
            value={draft.statusLabelPrefix}
            onChange={(e) => setDraft({ ...draft, statusLabelPrefix: e.target.value })}
          />
        </div>

        <div className="form-row">
          <label>Sprint 标签前缀</label>
          <input
            value={draft.sprintLabelPrefix}
            onChange={(e) => setDraft({ ...draft, sprintLabelPrefix: e.target.value })}
          />
        </div>

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onSave({ ...draft, repos: textToRepos(reposText) })
              onClose()
            }}
          >
            保存并刷新
          </button>
        </div>
      </div>
    </div>
  )
}
