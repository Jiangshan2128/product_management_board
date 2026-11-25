import { useEffect, useState } from 'react'
import { createEmptyDevice, type DeviceInfo } from '../types'

interface Props {
  devices: DeviceInfo[]
  onSave: (devices: DeviceInfo[]) => Promise<void>
}

export function DeviceInfoPage({ devices, onSave }: Props) {
  const [list, setList] = useState<DeviceInfo[]>(devices)
  const [selectedId, setSelectedId] = useState<string | null>(devices[0]?.id ?? null)
  const [draft, setDraft] = useState<DeviceInfo | null>(devices[0] ?? null)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setList(devices)
    if (!devices.length) {
      setSelectedId(null)
      setDraft(null)
      return
    }
    const still = devices.find((d) => d.id === selectedId)
    const next = still || devices[0]
    setSelectedId(next.id)
    setDraft({ ...next })
  }, [devices])

  const selectDevice = (id: string) => {
    const found = list.find((d) => d.id === id)
    if (!found) return
    setSelectedId(id)
    setDraft({ ...found })
    setMessage(null)
    setError(null)
  }

  const addDevice = () => {
    const created = createEmptyDevice({ name: `新设备 ${list.length + 1}` })
    const next = [...list, created]
    setList(next)
    setSelectedId(created.id)
    setDraft({ ...created })
    setMessage(null)
    setError(null)
  }

  const removeDevice = async () => {
    if (!selectedId) return
    if (!window.confirm('确定删除该设备信息？')) return
    const next = list.filter((d) => d.id !== selectedId)
    setSaving(true)
    setError(null)
    try {
      await onSave(next)
      setList(next)
      const first = next[0] ?? null
      setSelectedId(first?.id ?? null)
      setDraft(first ? { ...first } : null)
      setMessage('已删除并保存')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const saveCurrent = async () => {
    if (!draft) return
    if (!draft.name.trim()) {
      setError('设备名称不能为空')
      return
    }
    const updated: DeviceInfo = {
      ...draft,
      name: draft.name.trim(),
      updatedAt: new Date().toISOString(),
    }
    const next = list.some((d) => d.id === updated.id)
      ? list.map((d) => (d.id === updated.id ? updated : d))
      : [...list, updated]
    setSaving(true)
    setError(null)
    try {
      await onSave(next)
      setList(next)
      setDraft(updated)
      setSelectedId(updated.id)
      setMessage('已保存到磁盘')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="device-page">
      <div className="toolbar">
        <span className="chip">
          设备 <strong>{list.length}</strong>
        </span>
        <span className="chip">分辨率、系统版本等会写入 data/devices.json</span>
        <button type="button" className="btn btn-primary" onClick={addDevice}>
          新增设备
        </button>
      </div>

      {error ? <div className="banner-error">{error}</div> : null}
      {message ? <div className="banner-ok">{message}</div> : null}

      <div className="device-layout">
        <aside className="device-list panel">
          <div className="panel-header">
            <h3>设备列表</h3>
          </div>
          {list.length === 0 ? (
            <div className="sprint-empty">暂无设备，点击「新增设备」开始填写</div>
          ) : (
            list.map((device) => (
              <button
                key={device.id}
                type="button"
                className={`device-list-item${selectedId === device.id ? ' active' : ''}`}
                onClick={() => selectDevice(device.id)}
              >
                <strong>{device.name || '未命名设备'}</strong>
                <span className="muted">
                  {[device.resolution, device.osVersion].filter(Boolean).join(' · ') || '未填写规格'}
                </span>
              </button>
            ))
          )}
        </aside>

        <section className="device-editor panel">
          {!draft ? (
            <div className="empty">请选择或新增一台设备</div>
          ) : (
            <>
              <div className="panel-header">
                <h3>编辑设备</h3>
                <div className="topbar-actions">
                  <button type="button" className="btn" onClick={() => void removeDevice()} disabled={saving}>
                    删除
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void saveCurrent()}
                    disabled={saving}
                  >
                    {saving ? '保存中…' : '保存'}
                  </button>
                </div>
              </div>

              <div className="device-form">
                <div className="form-grid">
                  <div className="form-row">
                    <label>设备名称</label>
                    <input
                      value={draft.name}
                      onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                      placeholder="如 CST-10"
                    />
                  </div>
                  <div className="form-row">
                    <label>型号</label>
                    <input
                      value={draft.model}
                      onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                      placeholder="如 CST-10 / Pixel 7"
                    />
                  </div>
                  <div className="form-row">
                    <label>分辨率</label>
                    <input
                      value={draft.resolution}
                      onChange={(e) => setDraft({ ...draft, resolution: e.target.value })}
                      placeholder="如 1920x1200"
                    />
                  </div>
                  <div className="form-row">
                    <label>像素密度</label>
                    <input
                      value={draft.density}
                      onChange={(e) => setDraft({ ...draft, density: e.target.value })}
                      placeholder="如 280dpi / 1.75x"
                    />
                  </div>
                  <div className="form-row">
                    <label>系统版本号</label>
                    <input
                      value={draft.osVersion}
                      onChange={(e) => setDraft({ ...draft, osVersion: e.target.value })}
                      placeholder="如 Android 12"
                    />
                  </div>
                  <div className="form-row">
                    <label>API Level</label>
                    <input
                      value={draft.apiLevel}
                      onChange={(e) => setDraft({ ...draft, apiLevel: e.target.value })}
                      placeholder="如 31"
                    />
                  </div>
                </div>

                <div className="form-row">
                  <label>备注</label>
                  <textarea
                    value={draft.notes}
                    onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                    placeholder="屏幕类型、特殊限制、测试账号等"
                  />
                </div>

                <p className="form-hint">
                  上次更新：
                  {draft.updatedAt ? new Date(draft.updatedAt).toLocaleString() : '尚未保存'}
                </p>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  )
}
