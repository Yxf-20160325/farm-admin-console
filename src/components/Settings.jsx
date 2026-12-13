import React, { useCallback, useEffect, useState } from 'react'
import api from '../api.js'
import { Card, Empty, ErrorState, Field, PageHeader, Table, Tabs, formatDate } from './ui.jsx'

function SettingsTab({ notify }) {
  const [settings, setSettings] = useState(null)
  const [original, setOriginal] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await api.get('/settings')
      setSettings(data || {})
      setOriginal(JSON.stringify(data || {}, null, 2))
    } catch (err) {
      setError(err.message)
      setSettings(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  async function save() {
    let payload
    try {
      payload = JSON.parse(original)
    } catch {
      notify('设置内容不是合法 JSON', 'error')
      return
    }
    setBusy(true)
    try {
      await api.put('/settings', payload)
      notify('设置已保存')
      await load()
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title="系统参数" extra={<button className="btn btn-sm btn-primary" disabled={busy} onClick={save}>保存设置</button>}>
      {loading ? <div className="state-block"><span className="spinner" />加载中…</div> : error ? <ErrorState message={error} onRetry={load} /> : (
        <>
          <div className="form-grid">
            {Object.entries(settings || {}).map(([key, value]) => (
              <Field key={key} label={key} hint={key === 'pollIntervalSec' ? '单位：秒' : undefined}>
                <input
                  className="input"
                  value={typeof value === 'object' ? JSON.stringify(value) : (value ?? '')}
                  onChange={(e) => {
                    const next = { ...settings, [key]: e.target.value }
                    setSettings(next)
                    setOriginal(JSON.stringify(next, null, 2))
                  }}
                />
              </Field>
            ))}
            {(!settings || Object.keys(settings).length === 0) && <Empty text="暂无设置项" />}
          </div>
          <details style={{ marginTop: 14 }}>
            <summary style={{ cursor: 'pointer', color: '#6b7280', fontSize: 13 }}>查看 / 编辑原始 JSON</summary>
            <textarea className="textarea xml-editor" style={{ minHeight: 180, marginTop: 8 }} value={original} onChange={(e) => {
              setOriginal(e.target.value)
              try { setSettings(JSON.parse(e.target.value)) } catch { /* 编辑中允许临时非法 */ }
            }} />
          </details>
        </>
      )}
    </Card>
  )
}

function BackupsTab({ notify }) {
  const [list, setList] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await api.get('/backups')
      setList(Array.isArray(data) ? data : (data?.items || []))
    } catch (err) {
      setError(err.message)
      setList(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  async function create() {
    setBusy(true)
    try {
      await api.post('/backups')
      notify('备份已创建')
      await load()
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function restore(name) {
    if (!window.confirm(`确认从备份「${name}」恢复？当前数据将被覆盖。`)) return
    setBusy(true)
    try {
      await api.post(`/backups/${encodeURIComponent(name)}/restore`)
      notify('备份已恢复')
      await load()
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title="备份列表" extra={<button className="btn btn-sm btn-primary" disabled={busy} onClick={create}>手动备份</button>}>
      {error ? <ErrorState message={error} onRetry={load} /> : (
        <Table
          columns={[
            { key: 'name', title: '文件名' },
            { key: 'size', title: '大小', render: (row) => row.size != null ? `${row.size} B` : '—' },
            { key: 'createdAt', title: '创建时间', render: (row) => formatDate(row.createdAt) },
            { key: 'actions', title: '操作', render: (row) => (
              <div className="cell-actions">
                <button className="btn btn-sm" onClick={() => api.download(`/backups/${encodeURIComponent(row.name)}/download`, row.name).catch((err) => notify(err.message, 'error'))}>下载</button>
                <button className="btn btn-sm btn-danger" disabled={busy} onClick={() => restore(row.name)}>恢复</button>
              </div>
            ) },
          ]}
          rows={list || []}
          loading={loading}
          emptyText="暂无备份"
          rowKey={(row) => row.name}
        />
      )}
    </Card>
  )
}

export default function Settings({ notify }) {
  const [tab, setTab] = useState('settings')
  return (
    <>
      <PageHeader title="系统设置" description="键值配置与数据备份管理" />
      <Tabs tabs={[{ id: 'settings', label: '参数配置' }, { id: 'backups', label: '备份管理' }]} value={tab} onChange={setTab} />
      {tab === 'settings' ? <SettingsTab notify={notify} /> : <BackupsTab notify={notify} />}
    </>
  )
}
