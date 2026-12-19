import React, { useCallback, useEffect, useState } from 'react'
import api from '../api.js'
import { Card, Empty, ErrorState, Field, Loading, Modal, PageHeader, Table, formatDate } from './ui.jsx'

const LIMIT = 200

export default function Tables({ notify }) {
  const [rows, setRows] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [typeFilter, setTypeFilter] = useState('')
  const [editing, setEditing] = useState(null) // {type, key} 或 null
  const [form, setForm] = useState({ type: '', key: '', value: '{}' })
  const [addOpen, setAddOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const qs = typeFilter ? `?type=${encodeURIComponent(typeFilter)}` : ''
      const data = await api.get(`/tables${qs}`)
      const arr = Array.isArray(data) ? data : (data?.items || [])
      setRows(arr)
    } catch (err) {
      setError(err.message)
      setRows(null)
    } finally {
      setLoading(false)
    }
  }, [typeFilter])

  useEffect(() => { load() }, [load])

  function startAdd() {
    setForm({ type: '', key: '', value: '{}' })
    setAddOpen(true)
  }

  function startEdit(row) {
    setEditing({ type: row.type, key: row.key })
    setForm({ type: row.type, key: row.key, value: typeof row.value === 'string' ? row.value : JSON.stringify(row.value, null, 2) })
  }

  async function save() {
    if (!form.type.trim() || !form.key.trim()) { notify('请填写 type 和 key', 'error'); return }
    let parsed
    try { parsed = JSON.parse(form.value) } catch { notify('value 不是合法 JSON', 'error'); return }
    setBusy(true)
    try {
      await api.post('/tables', { type: form.type.trim(), key: form.key.trim(), value: parsed })
      notify('已保存')
      setEditing(null)
      setAddOpen(false)
      await load()
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function del(type, key) {
    if (!window.confirm(`确认删除数值表项 ${type}:${key}？`)) return
    setBusy(true)
    try {
      await api.del(`/tables/${encodeURIComponent(type)}/${encodeURIComponent(key)}`)
      notify('已删除')
      await load()
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const filtered = (rows || []).filter(r => !typeFilter || r.type === typeFilter)
  const types = Array.from(new Set((rows || []).map(r => r.type))).sort()

  const columns = [
    { key: 'type', title: '表类型' },
    { key: 'key', title: '键名' },
    { key: 'value', title: '数值 (JSON)', render: (row) => typeof row.value === 'string' ? row.value : JSON.stringify(row.value) },
    { key: 'updatedAt', title: '更新时间', render: (row) => formatDate(row.updatedAt) },
    { key: 'actions', title: '操作', render: (row) => (
      <div className="cell-actions">
        <button className="btn btn-sm" onClick={() => startEdit(row)}>编辑</button>
        <button className="btn btn-sm btn-danger" onClick={() => del(row.type, row.key)}>删除</button>
      </div>
    ) },
  ]

  return (
    <>
      <PageHeader
        title="数值表管理"
        description="农场游戏运营数值表（farm_tables），下发至客户端 /api/client/config 的 tables 节点"
        actions={
          <>
            <select className="select" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option value="">全部类型</option>
              {types.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
            <button className="btn btn-primary" onClick={startAdd}>新增表项</button>
          </>
        }
      />
      {loading ? <Loading /> : error ? <ErrorState message={error} onRetry={load} /> : (
        <>
          <Table
            columns={columns}
            rows={filtered}
            emptyText="暂无数值表数据"
            rowKey={(row) => `${row.type}:${row.key}`}
          />
        </>
      )}
      {editing && (
        <Modal
          title={`编辑 ${editing.type}:${editing.key}`}
          width={700}
          onClose={() => setEditing(null)}
          footer={<>
            <button className="btn" onClick={() => setEditing(null)}>取消</button>
            <button className="btn btn-primary" disabled={busy} onClick={save}>保存</button>
          </>}
        >
          <Field label="类型 (type)"><input className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} /></Field>
          <Field label="键名 (key)"><input className="input" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} /></Field>
          <Field label="数值 (JSON)"><textarea className="textarea xml-editor" style={{ minHeight: 200, marginTop: 8 }} value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} /></Field>
        </Modal>
      )}
      {addOpen && (
        <Modal
          title="新增表项"
          width={700}
          onClose={() => setAddOpen(false)}
          footer={<>
            <button className="btn" onClick={() => setAddOpen(false)}>取消</button>
            <button className="btn btn-primary" disabled={busy} onClick={save}>保存</button>
          </>}
        >
          <Field label="类型 (type)"><input className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} placeholder="如 farm_elements / farm_products" /></Field>
          <Field label="键名 (key)"><input className="input" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} placeholder="如 element_1 / product_2" /></Field>
          <Field label="数值 (JSON)"><textarea className="textarea xml-editor" style={{ minHeight: 200, marginTop: 8 }} value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} placeholder='{"id":"1","name":"小麦","price":"20"}' /></Field>
        </Modal>
      )}
    </>
  )
}
