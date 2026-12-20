import React, { useCallback, useEffect, useState } from 'react'
import api from '../api.js'
import { Card, Empty, ErrorState, Field, Loading, Modal, PageHeader, Table, formatDate, statusTag } from './ui.jsx'

export default function RoleManager({ notify }) {
  const [roles, setRoles] = useState(null)
  const [builtin, setBuiltin] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(null) // { id, name, permissions, description } 或 null
  const [form, setForm] = useState({ name: '', permissions: [], description: '' })
  const [busy, setBusy] = useState(false)
  const [deletingId, setDeletingId] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [r, b] = await Promise.all([api.get('/roles'), api.get('/roles/builtin')])
      setRoles(Array.isArray(r) ? r : (r?.items || []))
      setBuiltin(Array.isArray(b) ? b : (b?.items || []))
    } catch (err) {
      setError(err.message)
      setRoles(null)
      setBuiltin([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  function startAdd() {
    setForm({ name: '', permissions: [], description: '' })
    setEditing(null)
    setOpen(true)
  }

  function startEdit(role) {
    setEditing({ id: role.id, name: role.name, permissions: role.permissions || [], description: role.description || '' })
    setForm({ name: role.name, permissions: role.permissions || [], description: role.description || '' })
    setOpen(true)
  }

  async function save() {
    if (!form.name.trim()) { notify('请输入角色名称', 'error'); return }
    setBusy(true)
    try {
      if (editing) {
        await api.put(`/roles/${editing.id}`, { name: form.name.trim(), permissions: form.permissions, description: form.description })
        notify('角色已更新', 'success')
      } else {
        await api.post('/roles', { name: form.name.trim(), permissions: form.permissions, description: form.description })
        notify('角色已创建', 'success')
      }
      setOpen(false)
      await load()
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function del(id, name) {
    if (!window.confirm(`确定删除角色「${name}"吗？`)) return
    setDeletingId(id)
    try {
      await api.del(`/roles/${id}`)
      notify('角色已删除', 'success')
      await load()
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setDeletingId(null)
    }
  }

  const permOptions = builtin.map(b => b.name)

  const columns = [
    { key: 'name', title: '角色名称', render: (row) => row.builtin ? <span className="tag tag-blue">{row.name}（内置）</span> : row.name },
    { key: 'permissions', title: '权限', render: (row) => (row.permissions || []).join(', ') || '无' },
    { key: 'description', title: '描述', render: (row) => row.description || '—' },
    { key: 'createdAt', title: '创建时间', render: (row) => formatDate(row.createdAt) },
    { key: 'actions', title: '操作', render: (row) => (
      row.builtin ? (
        <span className="tag tag-gray">不可删除</span>
      ) : (
        <div className="cell-actions">
          <button className="btn btn-sm" onClick={() => startEdit(row)}>编辑</button>
          <button className="btn btn-sm btn-danger" disabled={deletingId === row.id} onClick={() => del(row.id, row.name)}>删除</button>
        </div>
      )
    ) },
  ]

  const renderModal = () => {
    if (!open) return null;
    return (
      <Modal
        title={editing ? '编辑角色' : '新建角色'}
        onClose={() => setOpen(false)}
        width={600}
        footer={
          <>
            <button className="btn" onClick={() => setOpen(false)}>取消</button>
            <button className="btn btn-primary" disabled={busy} onClick={save}>保存</button>
          </>
        }
      >
        <Field label="角色名称">
          <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="权限（多选）">
          <select className="select" multiple value={form.permissions} onChange={(e) => {
            const vals = Array.from(e.target.selectedOptions, o => o.value)
            setForm({ ...form, permissions: vals })
          }}> 
            {permOptions.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </Field>
        <Field label="描述">
          <input className="input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
      </Modal>
    );
  };
  return (
    <>
      <PageHeader
        title="自定义角色"
        description="创建、编辑、删除自定义角色及其权限（仅超级管理员可见）"
        actions={
          <button className="btn btn-primary" onClick={startAdd}>+ 新建角色</button>
        }
      />
      {loading ? <Loading /> : error ? <ErrorState message={error} onRetry={load} /> : (
        <>
          <Table
            columns={columns}
            rows={roles || []}
            emptyText="暂无自定义角色"
            rowKey={(row) => row.id}
          />
        </>
      )}
{renderModal()}
    </>
  )
}
