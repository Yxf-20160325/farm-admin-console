import React, { useCallback, useEffect, useState } from 'react'
import api from '../api.js'
import { Card, Empty, ErrorState, Field, Modal, PageHeader, Pagination, Table, Tabs, formatDate, statusTag } from './ui.jsx'

const LIMIT = 20
const ROLES = ['admin', 'planner', 'support', 'ops', 'superadmin']

function UsersTab({ notify, currentUser }) {
  const [list, setList] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState({ username: '', password: '', role: 'support', disabled: false })
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await api.get('/users')
      setList(Array.isArray(data) ? data : (data?.items || []))
    } catch (err) {
      setError(err.message)
      setList(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const renderUsername = (row) => {
    if (row.role === 'superadmin' && currentUser?.role !== 'superadmin') return <span className="tag tag-purple">超级管理员</span>
    if (currentUser?.role === 'admin' || currentUser?.role === 'superadmin') return <button className="btn btn-sm btn-ghost" onClick={() => openEdit(row)}>{row.username}</button>
    return row.username
  }

  const renderActions = (row) => {
    if (!(currentUser?.role === 'admin' || currentUser?.role === 'superadmin')) return '—'
    if (row.role === 'superadmin' && currentUser?.role !== 'superadmin') return '—'
    return (
      <div className="cell-actions">
        <button className="btn btn-sm" onClick={() => openEdit(row)}>编辑</button>
        <button className="btn btn-sm btn-danger" disabled={busy} onClick={() => remove(row)}>删除</button>
      </div>
    )
  }

  const columns = [
    { key: 'username', title: '用户名', render: renderUsername },
    { key: 'role', title: '角色', render: (row) => <span className="tag tag-blue">{row.role}</span> },
    { key: 'disabled', title: '状态', render: (row) => statusTag(row.disabled ? 'disabled' : 'active') },
    { key: 'createdAt', title: '创建时间', render: (row) => formatDate(row.createdAt) },
    { key: 'actions', title: '操作', render: renderActions },
  ]

  function openEdit(row) {
    setEditing(row ? row.id : 0)
    setForm({ username: row?.username || '', password: '', role: row?.role || 'support', disabled: !!row?.disabled })
  }

  async function save() {
    if (!form.username.trim()) { notify('请输入用户名', 'error'); return }
    if (!editing && !form.password) { notify('请输入密码', 'error'); return }
    setBusy(true)
    try {
      const payload = { username: form.username.trim(), role: form.role, disabled: !!form.disabled }
      if (form.password) payload.password = form.password
      if (editing) await api.put(`/users/${encodeURIComponent(editing)}`, payload)
      else await api.post('/users', payload)
      notify(editing ? '用户已更新' : '用户已创建')
      setEditing(null)
      await load()
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function remove(row) {
    if (row.id === currentUser?.id) { notify('不能删除当前登录账号', 'error'); return }
    if (!window.confirm(`确认删除用户「${row.username}"？`)) return
    setBusy(true)
    try {
      await api.del(`/users/${encodeURIComponent(row.id)}`)
      notify('用户已删除')
      await load()
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title="用户管理" extra={(currentUser?.role === 'admin' || currentUser?.role === 'superadmin') && <button className="btn btn-sm btn-primary" onClick={() => openEdit(null)}>+ 新建用户</button>}>
      {error ? <ErrorState message={error} onRetry={load} /> : (
        <Table
          columns={columns}
          rows={list || []}
          loading={loading}
          emptyText="暂无用户"
          rowKey={(row) => row.id}
        />
      )}
      {editing !== null && (
        <Modal title={editing ? '编辑用户' : '新建用户'} onClose={() => setEditing(null)} footer={<>
          <button className="btn" onClick={() => setEditing(null)}>取消</button>
          <button className="btn btn-primary" disabled={busy} onClick={save}>保存</button>
        </>}
        >
          <Field label="用户名"><input className="input" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></Field>
          <Field label={editing ? '新密码（留空不改）' : '密码'}><input className="input" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
          <Field label="角色">
            <select className="select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              {ROLES.filter(r => currentUser?.role === 'superadmin' || r !== 'superadmin').map((role) => <option key={role} value={role}>{role === 'superadmin' ? '超级管理员' : role}</option>)}
            </select>
          </Field>
          <label className="check-label"><input type="checkbox" checked={form.disabled} onChange={(e) => setForm({ ...form, disabled: e.target.checked })} />禁用账号</label>
        </Modal>
      )}
    </Card>
  )
}

function AuditTab({ notify }) {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await api.get(`/api/audit?q=${encodeURIComponent(query)}&page=${page}&limit=${LIMIT}`)
      setData(result || { items: [], total: 0 })
    } catch (err) {
      setError(err.message)
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [query, page])

  useEffect(() => { load() }, [query, page])

  return (
    <Card>
      <div className="inline-fields" style={{ marginBottom: 16 }}>
        <Field label="搜索操作日志"><input className="input" value={query} onChange={(e) => { setQuery(e.target.value); setPage(1) }} placeholder="操作人 / 动作 / 对象" /></Field>
        <button className="btn btn-primary" onClick={() => setPage(1)}>搜索</button>
        <button className="btn" onClick={load}>刷新</button>
      </div>
      {error ? <ErrorState message={error} onRetry={load} /> : (
        <>
          <Table
            columns={[
              { key: 'id', title: 'ID' },
              { key: 'actor', title: '操作人' },
              { key: 'action', title: '动作' },
              { key: 'target', title: '对象' },
              { key: 'detail', title: '详情', render: (row) => <code>{typeof row.detail === 'string' ? row.detail : JSON.stringify(row.detail)}</code> },
              { key: 'createdAt', title: '时间', render: (row) => formatDate(row.createdAt) },
            ]}
            rows={data?.items || []}
            loading={loading}
            emptyText="暂无审计日志"
            rowKey={(row) => row.id}
          />
          <Pagination page={page} limit={LIMIT} total={data?.total || 0} onChange={setPage} />
        </>
      )}
    </Card>
  )
}

function ApprovalsTab({ notify }) {
  const [list, setList] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [rejecting, setRejecting] = useState(null)
  const [reason, setReason] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await api.get('/approvals')
      setList(Array.isArray(data) ? data : (data?.items || []))
    } catch (err) {
      setError(err.message)
      setList(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  async function decide(id, action) {
    setBusy(true)
    try {
      if (action === 'approve') await api.post(`/approvals/${encodeURIComponent(id)}/approve`)
      else await api.post(`/approvals/${encodeURIComponent(id)}/reject`, { reason })
      notify(action === 'approve' ? '审批通过' : '已驳回')
      setRejecting(null)
      setReason('')
      await load()
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      {error ? <ErrorState message={error} onRetry={load} /> : (
        <Table
          columns={[
            { key: 'id', title: 'ID' },
            { key: 'type', title: '类型' },
            { key: 'target', title: '对象' },
            { key: 'submitter', title: '提交人' },
            { key: 'status', title: '状态', render: (row) => statusTag(row.status) },
            { key: 'createdAt', title: '提交时间', render: (row) => formatDate(row.createdAt) },
            { key: 'actions', title: '操作', render: (row) => (
              row.status === 'pending' ? (
                <div className="cell-actions">
                  <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => decide(row.id, 'approve')}>通过</button>
                  <button className="btn btn-sm btn-danger" disabled={busy} onClick={() => setRejecting(row)}>驳回</button>
                </div>
              ) : '—'
            )}
          ]}
          rows={list || []}
          loading={loading}
          emptyText="暂无审批单"
          rowKey={(row) => row.id}
        />
      )}
      {rejecting && (
        <Modal title="驳回审批" onClose={() => setRejecting(null)} footer={<>
          <button className="btn" onClick={() => setRejecting(null)}>取消</button>
          <button className="btn btn-primary" disabled={busy} onClick={() => decide(rejecting.id, 'reject')}>确认驳回</button>
        </>}
        >
          <Field label="驳回原因"><textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </Modal>
      )}
    </Card>
  )
}

export default function Access({ notify, user }) {
  const [tab, setTab] = useState('users')
  return (
    <>
      <PageHeader title="权限审计" description="用户与角色、操作审计、发布审批" />
      <Tabs tabs={[{ id: 'users', label: '用户管理' }, { id: 'audit', label: '审计日志' }, { id: 'approvals', label: '审批单' }]} value={tab} onChange={setTab} />
      {tab === 'users' && <UsersTab notify={notify} currentUser={user} />}
      {tab === 'audit' && <AuditTab notify={notify} />}
      {tab === 'approvals' && <ApprovalsTab notify={notify} />}
    </>
  )
}
