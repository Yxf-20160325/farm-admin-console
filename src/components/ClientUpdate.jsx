import React, { useCallback, useEffect, useState } from 'react'
import api from '../api.js'
import { Card, ErrorState, Field, Loading, PageHeader } from './ui.jsx'

export default function ClientUpdate({ notify }) {
  const [config, setConfig] = useState({ forceVersion: '', hotUpdateEnabled: true, cdnUrl: '' })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await api.get('/client-update/version')
      setConfig(res)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const handleSave = useCallback(async () => {
    setLoading(true)
    try {
      await api.post('/client-update/version', config)
      notify('客户端热更新配置已保存', 'success')
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setLoading(false)
    }
  }, [config])

  return (
    <>
      <PageHeader
        title="客户端热更新"
        description="客户端版本强制更新、热更新开关、CDN 资源地址（仅超级管理员可见）"
      />
      {loading ? <Loading /> : error ? <ErrorState message={error} onRetry={load} /> : (
        <>
          <Card title="强制更新版本">
            <div className="inline-fields" style={{ marginBottom: 16 }}>
              <Field label="最小客户端版本">
                <input className="input" value={config.forceVersion} onChange={(e) => setConfig({ ...config, forceVersion: e.target.value })} placeholder="如 1.5.0" />
                <span style={{ fontSize: 12, color: '#666' }}>低于此版本的客户端将被提示强制更新</span>
              </Field>
              <Field label="热更新开关">
                <select className="select" value={config.hotUpdateEnabled ? '1' : '0'} onChange={(e) => setConfig({ ...config, hotUpdateEnabled: e.target.value === '1' })}>
                  <option value="1">启用</option>
                  <option value="0">禁用</option>
                </select>
              </Field>
              <Field label="CDN 资源地址">
                <input className="input" value={config.cdnUrl} onChange={(e) => setConfig({ ...config, cdnUrl: e.target.value })} placeholder="https://cdn.example.com" />
              </Field>
              <button className="btn btn-primary" onClick={handleSave} disabled={loading}>保存配置</button>
            </div>
          </Card>

          <Card title="资源/CDN 管理">
            <div style={{ fontSize: 13, color: '#666' }}>
              <p>• 客户端拉取 /api/client/config 时，会下发 forceVersion、hotUpdateEnabled、cdnUrl 等配置</p>
              <p>• 资源文件上传需结合对象存储（OSS/COS），此处仅管理 CDN 域名地址</p>
              <p>• 客户端端需自行实现版本比对与热更新下载逻辑</p>
            </div>
          </Card>
        </>
      )}
    </>
  )
}
