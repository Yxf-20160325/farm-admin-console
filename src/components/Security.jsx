import React, { useCallback, useEffect, useState } from 'react'
import api from '../api.js'
import { Card, Empty, ErrorState, Field, Loading, PageHeader, Table, formatDate } from './ui.jsx'

export default function Security({ notify }) {
  const [ips, setIps] = useState({ blacklist: [], whitelist: [] })
  const [apiKeys, setApiKeys] = useState({})
  const [auditLogs, setAuditLogs] = useState(null)
  const [retention, setRetention] = useState(30)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const loadIps = useCallback(async () => {
    try {
      const res = await api.get('/security/ips')
      setIps(res)
    } catch (err) {
      setError(err.message)
    }
  }, [])

  const loadApiKeys = useCallback(async () => {
    try {
      const res = await api.get('/security/api-keys')
      setApiKeys(res)
    } catch (err) {
      setError(err.message)
    }
  }, [])

  const loadAudit = useCallback(async () => {
    try {
      const res = await api.get('/security/audit')
      setAuditLogs(res)
    } catch (err) {
      setError(err.message)
    }
  }, [])

  const loadRetention = useCallback(async () => {
    try {
      const res = await api.get('/security/retention')
      setRetention(res.retentionDays || 30)
    } catch (err) {
      setError(err.message)
    }
  }, [])

  useEffect(() => {
    loadIps()
    loadApiKeys()
    loadAudit()
    loadRetention()
  }, [loadIps, loadApiKeys, loadAudit, loadRetention])

  const handleSaveIps = useCallback(async () => {
    setLoading(true)
    try {
      await api.post('/security/ips', ips)
      notify('IP 黑白名单已保存', 'success')
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setLoading(false)
    }
  }, [ips])

  const handleCreateApiKey = useCallback(async () => {
    const name = window.confirm ? (window.prompt('请输入 API 密钥名称') || '') : ''
    if (!name) return
    setLoading(true)
    try {
      const res = await api.post('/security/api-keys', { name })
      notify('API 密钥已创建', 'success')
      window.alert(`密钥：${res.secret}\n（仅显示一次，请妥善保存）`)
      loadApiKeys()
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setLoading(false)
    }
  }, [loadApiKeys])

  const handleDeleteApiKey = useCallback(async (keyId) => {
    if (!window.confirm('确定删除这个 API 密钥吗？')) return
    setLoading(true)
    try {
      await api.del(`/security/api-keys/${keyId}`)
      notify('API 密钥已删除', 'success')
      loadApiKeys()
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setLoading(false)
    }
  }, [loadApiKeys])

  const handleSaveRetention = useCallback(async () => {
    setLoading(true)
    try {
      await api.post('/security/retention', { retentionDays: retention })
      notify('留存策略已保存', 'success')
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setLoading(false)
    }
  }, [retention])

  return (
    <>
      <PageHeader
        title="安全审计"
        description="IP 黑白名单、API 密钥、审计日志过滤、日志留存策略（仅超级管理员可见）"
      />
      {loading ? <Loading /> : error ? <ErrorState message={error} onRetry={() => {}} /> : (
        <>
          {/* IP 黑白名单 */}
          <Card title="IP 黑白名单">
            <div className="inline-fields" style={{ marginBottom: 16 }}>
              <Field label="黑名单（逗号分隔）">
                <input className="input" value={ips.blacklist.join(',')} onChange={(e) => setIps({ ...ips, blacklist: e.target.value.split(',').map(s => s.trim()).filter(s => s) })} />
              </Field>
              <Field label="白名单（逗号分隔）">
                <input className="input" value={ips.whitelist.join(',')} onChange={(e) => setIps({ ...ips, whitelist: e.target.value.split(',').map(s => s.trim()).filter(s => s) })} />
              </Field>
              <button className="btn btn-primary" onClick={handleSaveIps} disabled={loading}>保存</button>
            </div>
          </Card>

          {/* API 密钥 */}
          <Card title="API 密钥管理">
            <div style={{ marginBottom: 12 }}>
              <button className="btn btn-primary" onClick={handleCreateApiKey} disabled={loading}>+ 创建密钥</button>
            </div>
            <Table
              columns={[
                { key: 'name', title: '名称' },
                { key: 'prefix', title: '密钥前缀' },
                { key: 'createdAt', title: '创建时间', render: (row) => formatDate(row.createdAt) },
                { key: 'active', title: '状态', render: (row) => row.active ? <span className="tag tag-green">启用</span> : <span className="tag tag-red">禁用</span> },
                { key: 'actions', title: '操作', render: (row) => (
                  <button className="btn btn-sm btn-danger" onClick={() => handleDeleteApiKey(row.keyId)}>删除</button>
                ) },
              ]}
              rows={Object.entries(apiKeys).map(([keyId, v]) => ({ keyId, ...v }))}
              emptyText="暂无 API 密钥"
            />
          </Card>

          {/* 审计日志 */}
          <Card title="审计日志（高级过滤）">
            <Table
              columns={[
                { key: 'id', title: 'ID' },
                { key: 'actor', title: '操作人' },
                { key: 'action', title: '动作' },
                { key: 'target', title: '对象' },
                { key: 'detail', title: '详情', render: (row) => <span style={{ fontSize: 12 }}>{typeof row.detail === 'string' ? row.detail : JSON.stringify(row.detail)}</span> },
                { key: 'createdAt', title: '时间', render: (row) => formatDate(row.createdAt) },
              ]}
              rows={auditLogs?.items || []}
              emptyText="暂无审计日志"
            />
          </Card>

          {/* 留存策略 */}
          <Card title="操作日志留存策略">
            <div className="inline-fields" style={{ marginBottom: 16 }}>
              <Field label="保留天数">
                <input className="input" type="number" value={retention} onChange={(e) => setRetention(parseInt(e.target.value, 10))} />
              </Field>
              <button className="btn btn-primary" onClick={handleSaveRetention} disabled={loading}>保存</button>
              <span style={{ fontSize: 12, color: '#666', marginLeft: 12 }}>超过保留天数的审计日志将被清理</span>
            </div>
          </Card>
        </>
      )}
    </>
  )
}
