import React, { useCallback, useEffect, useState } from 'react'
import api from '../api.js'
import { Card, Empty, ErrorState, Field, Loading, Modal, PageHeader, Table, formatDate, statusTag } from './ui.jsx'

export default function DataManager({ notify }) {
  const [table, setTable] = useState('')
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [sql, setSql] = useState('')
  const [sqlConfirm, setSqlConfirm] = useState('')
  const [updates, setUpdates] = useState([{ id: '', diamond: '', coin: '', heart: '', banned: '' }])
  const [cleanup, setCleanup] = useState({ type: 'audit', olderThanDays: '30' })

  const tables = [
    'users','sessions','login_attempts','audit','missions','mission_versions','approvals',
    'players','saves','events','errors','crashes','snapshots','grant_log',
    'cdkeys','redemptions','events_config','announcements','settings','farm_tables','lottery_pool',
    'farm_rooms','farm_room_members','farm_fields','farm_visits','farm_ws_nodes','farm_ws_commands','custom_roles',
  ]

  // ---------- 导出 ----------
  const handleExport = useCallback(async () => {
    if (!table) { notify('请选择表名', 'error'); return }
    setLoading(true)
    try {
      const res = await fetch(`/api/data/export?table=${encodeURIComponent(table)}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('farm_admin_token') || ''}` },
      })
      if (!res.ok) { notify('导出失败', 'error'); return }
      const blob = await res.blob()
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${table}_export.json`
      a.click()
      window.URL.revokeObjectURL(url)
      notify('导出成功', 'success')
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setLoading(false)
    }
  }, [table])

  // ---------- 导入 ----------
  const [importFile, setImportFile] = useState(null)
  const [importData, setImportData] = useState('')

  const handleImport = useCallback(async () => {
    if (!table) { notify('请选择表名', 'error'); return }
    if (!importData) { notify('请输入 JSON 数据', 'error'); return }
    let parsed
    try { parsed = JSON.parse(importData) } catch { notify('JSON 格式错误', 'error'); return }
    setLoading(true)
    try {
      const res = await api.post('/data/import', { table, data: parsed })
      notify(`导入成功，共 ${res.imported} 行`, 'success')
      setImportData('')
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setLoading(false)
    }
  }, [table, importData])

  // ---------- SQL 执行（2 重确认） ----------
  const handleSql = useCallback(async () => {
    if (!sql.trim()) { notify('请输入 SQL', 'error'); return }
    if (sqlConfirm !== 'SUPER_SQL_CONFIRM') { notify('请输入双重确认标记：SUPER_SQL_CONFIRM', 'error'); return }
    if (!window.confirm('确定要执行这条 SQL 吗？此操作不可撤销。')) return
    setLoading(true)
    try {
      const res = await api.post('/data/sql', { sql, confirmToken: 'SUPER_SQL_CONFIRM' })
      notify(`SQL 执行成功，影响 ${res.affectedRows} 行`, 'success')
      setSql('')
      setSqlConfirm('')
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setLoading(false)
    }
  }, [sql, sqlConfirm])

  // ---------- 玩家批量修改 ----------
  const handleBatch = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.post('/data/players/batch', { updates })
      notify(`批量修改成功，共 ${res.modified} 个玩家`, 'success')
      setUpdates([{ id: '', diamond: '', coin: '', heart: '', banned: '' }])
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setLoading(false)
    }
  }, [updates])

  // ---------- 清理过期数据 ----------
  const handleCleanup = useCallback(async () => {
    if (!window.confirm(`确定要清理 ${cleanup.type} 表中 ${cleanup.olderThanDays} 天前的数据吗？`)) return
    setLoading(true)
    try {
      const res = await api.post('/data/cleanup', { type: cleanup.type, olderThanDays: parseInt(cleanup.olderThanDays, 10) })
      notify(`清理成功，共删除 ${res.deleted} 行`, 'success')
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setLoading(false)
    }
  }, [cleanup])

  return (
    <>
      <PageHeader
        title="数据管理"
        description="数据导出/导入、SQL 执行、玩家批量修改、清理过期数据（仅超级管理员可见）"
      />
      {loading ? <Loading /> : error ? <ErrorState message={error} onRetry={() => {}} /> : (
        <>
          {/* 导出 */}
          <Card title="全量数据导出">
            <div className="inline-fields" style={{ marginBottom: 16 }}>
              <Field label="表名">
                <select className="select" value={table} onChange={(e) => setTable(e.target.value)}>
                  <option value="">选择表</option>
                  {tables.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </Field>
              <button className="btn btn-primary" onClick={handleExport} disabled={!table || loading}>导出 JSON</button>
            </div>
          </Card>

          {/* 导入 */}
          <Card title="全量数据导入">
            <div className="inline-fields" style={{ marginBottom: 16 }}>
              <Field label="表名">
                <select className="select" value={table} onChange={(e) => setTable(e.target.value)}>
                  <option value="">选择表</option>
                  {tables.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </Field>
            </div>
            <Field label="JSON 数据">
              <textarea className="textarea" value={importData} onChange={(e) => setImportData(e.target.value)} rows={6} placeholder='[{"id":1,"name":"示例"}]' />
            </Field>
            <button className="btn btn-primary" onClick={handleImport} disabled={!table || !importData || loading}>导入数据</button>
          </Card>

          {/* SQL 执行 */}
          <Card title="直接执行 SQL（双重确认）">
            <Field label="SQL 语句">
              <textarea className="textarea" value={sql} onChange={(e) => setSql(e.target.value)} rows={4} placeholder="SELECT * FROM farm_users LIMIT 10;" />
            </Field>
            <Field label="确认标记">
              <input className="input" value={sqlConfirm} onChange={(e) => setSqlConfirm(e.target.value)} placeholder="SUPER_SQL_CONFIRM" />
              <span style={{ fontSize: 12, color: '#666' }}>必须填写 SUPER_SQL_CONFIRM 才能执行</span>
            </Field>
            <div style={{ marginTop: 12 }}>
              <button className="btn btn-danger" onClick={handleSql} disabled={!sql.trim() || sqlConfirm !== 'SUPER_SQL_CONFIRM' || loading}>执行 SQL</button>
              <span style={{ fontSize: 12, color: '#666', marginLeft: 12 }}>禁止：DROP / TRUNCATE / ALTER / DELETE 整表</span>
            </div>
          </Card>

          {/* 玩家批量修改 */}
          <Card title="玩家属性批量修改">
            <div style={{ marginBottom: 12 }}>
              {updates.map((u, i) => (
                <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                  <input className="input" style={{ width: 100 }} placeholder="玩家 ID" value={u.id} onChange={(e) => {
                    const nu = [...updates]; nu[i] = { ...nu[i], id: e.target.value }; setUpdates(nu)
                  }} />
                  <input className="input" style={{ width: 80 }} placeholder="钻石" value={u.diamond} onChange={(e) => {
                    const nu = [...updates]; nu[i] = { ...nu[i], diamond: e.target.value }; setUpdates(nu)
                  }} />
                  <input className="input" style={{ width: 80 }} placeholder="金币" value={u.coin} onChange={(e) => {
                    const nu = [...updates]; nu[i] = { ...nu[i], coin: e.target.value }; setUpdates(nu)
                  }} />
                  <input className="input" style={{ width: 80 }} placeholder="爱心" value={u.heart} onChange={(e) => {
                    const nu = [...updates]; nu[i] = { ...nu[i], heart: e.target.value }; setUpdates(nu)
                  }} />
                  <select className="select" style={{ width: 80 }} value={u.banned} onChange={(e) => {
                    const nu = [...updates]; nu[i] = { ...nu[i], banned: e.target.value }; setUpdates(nu)
                  }}>
                    <option value="">—</option><option value="0">正常</option><option value="1">封禁</option>
                  </select>
                  <button className="btn btn-sm btn-danger" onClick={() => {
                    const nu = [...updates]; nu.splice(i, 1); setUpdates(nu)
                  }}>移除</button>
                </div>
              ))}
              <button className="btn btn-sm" onClick={() => setUpdates([...updates, { id: '', diamond: '', coin: '', heart: '', banned: '' }])}>+ 添加行</button>
            </div>
            <button className="btn btn-primary" onClick={handleBatch} disabled={loading}>批量修改</button>
          </Card>

          {/* 清理过期数据 */}
          <Card title="清理过期数据">
            <div className="inline-fields" style={{ marginBottom: 16 }}>
              <Field label="表类型">
                <select className="select" value={cleanup.type} onChange={(e) => setCleanup({ ...cleanup, type: e.target.value })}>
                  <option value="audit">审计日志 (audit)</option>
                  <option value="errors">错误日志 (errors)</option>
                  <option value="crashes">崩溃日志 (crashes)</option>
                  <option value="saves">存档记录 (saves)</option>
                </select>
              </Field>
              <Field label="保留天数（更早的将被删除）">
                <input className="input" type="number" value={cleanup.olderThanDays} onChange={(e) => setCleanup({ ...cleanup, olderThanDays: e.target.value })} />
              </Field>
              <button className="btn btn-danger" onClick={handleCleanup}>执行清理</button>
            </div>
          </Card>
        </>
      )}
    </>
  )
}
