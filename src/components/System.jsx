import React, { useCallback, useEffect, useState } from 'react'
import api from '../api.js'
import { Card, Empty, ErrorState, Field, Loading, PageHeader, Table, formatDate, statusTag } from './ui.jsx'

export default function System({ notify }) {
  const [status, setStatus] = useState(null)
  const [version, setVersion] = useState(null)
  const [backup, setBackup] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [restartConfirm, setRestartConfirm] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [s, v, b] = await Promise.all([
        api.get('/system/status'),
        api.get('/system/version'),
        api.get('/system/backup'),
      ])
      setStatus(s)
      setVersion(v)
      setBackup(b)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  async function handleRestart() {
    if (!window.confirm('确定要重启服务器吗？此操作会中断所有在线用户的连接。')) return
    setRestartConfirm(true)
    try {
      await api.post('/system/restart', { confirm: 'RESTART_CONFIRM' })
      notify('服务器重启请求已发送', 'success')
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setRestartConfirm(false)
    }
  }

  async function handleBackup() {
    if (!window.confirm('确定要触发数据库备份吗？实际备份由 filess.io 平台执行。')) return
    try {
      await api.post('/system/backup')
      notify('备份请求已提交', 'success')
      await load()
    } catch (err) {
      notify(err.message, 'error')
    }
  }

  const mem = status?.memory
  const rows = [
    { key: 'status', title: '运行状态', render: () => <span className="tag tag-green">运行中</span> },
    { key: 'nodeVersion', title: 'Node 版本', render: (r) => r.nodeVersion },
    { key: 'platform', title: '平台', render: (r) => r.platform },
    { key: 'cpuCount', title: 'CPU 核心', render: (r) => r.cpuCount },
    { key: 'uptimeSec', title: '运行时长', render: (r) => `${Math.floor(r.uptimeSec / 3600)} 小时 ${Math.floor((r.uptimeSec % 3600) / 60)} 分钟` },
    { key: 'database', title: '数据库', render: (r) => <span className={r.database === 'ok' ? 'tag tag-green' : 'tag tag-red'}>{r.database}</span> },
    { key: 'memory', title: '内存使用', render: (r) => mem ? `${mem.heapUsed} MB / ${mem.heapTotal} MB` : '-' },
    { key: 'serverTime', title: '服务器时间', render: (r) => formatDate(r.serverTime) },
  ]

  return (
    <>
      <PageHeader
        title="系统运维"
        description="服务器状态、重启、备份与版本信息（仅超级管理员可见）"
      />
      {loading ? <Loading /> : error ? <ErrorState message={error} onRetry={load} /> : (
        <>
          <Card title="服务器概览">
            <Table columns={rows} rows={[status || {}]} emptyText="暂无数据" />
          </Card>
          <Card title="版本信息">
            <Table
              columns={[
                { key: 'appVersion', title: '应用版本' },
                { key: 'apiVersion', title: 'API 版本' },
                { key: 'buildTime', title: '构建时间' },
              ]}
              rows={[version || {}]}
              emptyText="暂无数据"
            />
          </Card>
          <Card title="备份与重启">
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 16 }}>
              <button className="btn btn-primary" onClick={handleBackup} disabled={loading}>
                触发备份
              </button>
              <button className="btn btn-danger" onClick={handleRestart} disabled={loading || restartConfirm}>
                {restartConfirm ? '重启中…' : '重启服务器'}
              </button>
              <span className="tag tag-gray">备份由 filess.io 平台执行</span>
            </div>
            <div style={{ fontSize: 13, color: '#666' }}>
              <p>• 数据库由 filess.io 托管，备份/恢复请在 filess.io 控制台执行</p>
              <p>• 重启服务器会中断所有在线会话，请谨慎操作</p>
              <p>• 当前内存：{mem ? `${mem.rss} MB RSS，堆 ${mem.heapUsed} MB / ${mem.heapTotal} MB` : '—'}</p>
            </div>
          </Card>
        </>
      )}
    </>
  )
}
