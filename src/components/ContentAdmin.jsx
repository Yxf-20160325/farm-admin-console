import React, { useCallback, useEffect, useState } from 'react'
import api from '../api.js'
import { Card, Empty, ErrorState, Field, Modal, PageHeader, Table, Tabs, formatDate, statusTag } from './ui.jsx'

const EMPTY_EVENT = { title: '', type: 'activity', config: '{}', startAt: '', endAt: '', enabled: true }
const EMPTY_ANNOUNCEMENT = { title: '', content: '', bannerUrl: '', startAt: '', endAt: '', enabled: true }

function toLocalInput(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  const offset = date.getTimezoneOffset() * 60000
  return new Date(date.getTime() - offset).toISOString().slice(0, 16)
}

function ResourceEditor({ resource, title, columns, emptyForm, toPayload, onSaved, notify }) {
  const [list, setList] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(emptyForm)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await api.get(`/${resource}`)
      setList(Array.isArray(data) ? data : (data?.items || []))
    } catch (err) {
      setError(err.message)
      setList(null)
    } finally {
      setLoading(false)
    }
  }, [resource])

  useEffect(() => { load() }, [load])

  function openEdit(row) {
    setEditing(row ? row.id : 0)
    const next = { ...emptyForm }
    if (row) {
      Object.keys(next).forEach((key) => {
        const value = row[key]
        if (key === 'config' && value && typeof value !== 'string') next[key] = JSON.stringify(value, null, 2)
        else if (key === 'startAt' || key === 'endAt') next[key] = toLocalInput(value)
        else if (key in row) next[key] = value
      })
    }
    setForm(next)
  }

  async function save() {
    if (!form.title?.trim()) { notify('请填写标题', 'error'); return }
    setBusy(true)
    try {
      const payload = toPayload(form)
      if (editing) await api.put(`/${resource}/${encodeURIComponent(editing)}`, payload)
      else await api.post(`/${resource}`, payload)
      notify(editing ? '更新成功' : '创建成功')
      setEditing(null)
      await Promise.all([load(), onSaved?.()])
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function remove(row) {
    if (!window.confirm(`确认删除「${row.title}」？`)) return
    setBusy(true)
    try {
      await api.del(`/${resource}/${encodeURIComponent(row.id)}`)
      notify('删除成功')
      await Promise.all([load(), onSaved?.()])
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title={title} extra={<button className="btn btn-sm btn-primary" onClick={() => openEdit(null)}>+ 新建</button>}>
      {error ? <ErrorState message={error} onRetry={load} /> : (
        <Table
          columns={[
            ...columns,
            { key: 'enabled', title: '状态', render: (row) => statusTag(row.enabled ? 'enabled' : 'disabled') },
            { key: 'startAt', title: '开始', render: (row) => formatDate(row.startAt) },
            { key: 'endAt', title: '结束', render: (row) => formatDate(row.endAt) },
            {
              key: 'actions', title: '操作', render: (row) => (
                <div className="cell-actions">
                  <button className="btn btn-sm" onClick={() => openEdit(row)}>编辑</button>
                  <button className="btn btn-sm btn-danger" disabled={busy} onClick={() => remove(row)}>删除</button>
                </div>
              ),
            },
          ]}
          rows={list || []}
          loading={loading}
          emptyText={`暂无${title}`}
        />
      )}

      {editing !== null && (
        <Modal
          title={`${editing ? '编辑' : '新建'}${title}`}
          onClose={() => setEditing(null)}
          footer={<>
            <button className="btn" onClick={() => setEditing(null)}>取消</button>
            <button className="btn btn-primary" disabled={busy} onClick={save}>保存</button>
          </>}
        >
          <Field label="标题"><input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
          {resource === 'events' ? (
            <>
              <Field label="类型"><input className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} placeholder="如 activity / double" /></Field>
              <Field label="配置 JSON"><textarea className="textarea" value={form.config} onChange={(e) => setForm({ ...form, config: e.target.value })} /></Field>
            </>
          ) : (
            <>
              <Field label="内容"><textarea className="textarea" value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} /></Field>
              <Field label="横幅图片 URL"><input className="input" value={form.bannerUrl} onChange={(e) => setForm({ ...form, bannerUrl: e.target.value })} /></Field>
            </>
          )}
          <div className="form-grid">
            <Field label="开始时间"><input className="input" type="datetime-local" value={form.startAt} onChange={(e) => setForm({ ...form, startAt: e.target.value })} /></Field>
            <Field label="结束时间"><input className="input" type="datetime-local" value={form.endAt} onChange={(e) => setForm({ ...form, endAt: e.target.value })} /></Field>
          </div>
          <label className="check-label"><input type="checkbox" checked={!!form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />启用</label>
        </Modal>
      )}
    </Card>
  )
}

export default function ContentAdmin({ notify }) {
  const [tab, setTab] = useState('events')
  return (
    <>
      <PageHeader title="活动公告" description="配置游戏内活动与公告展示" />
      <Tabs
        tabs={[{ id: 'events', label: '活动' }, { id: 'announcements', label: '公告' }]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'events' ? (
        <ResourceEditor
          resource="events"
          title="活动列表"
          emptyForm={EMPTY_EVENT}
          columns={[
            { key: 'title', title: '标题' },
            { key: 'type', title: '类型' },
          ]}
          toPayload={(form) => {
            let config = {}
            try { config = form.config?.trim() ? JSON.parse(form.config) : {} } catch { throw new Error('配置 JSON 格式错误') }
            return {
              title: form.title, type: form.type, config,
              startAt: form.startAt || null, endAt: form.endAt || null, enabled: !!form.enabled,
            }
          }}
          notify={notify}
        />
      ) : (
        <ResourceEditor
          resource="announcements"
          title="公告列表"
          emptyForm={EMPTY_ANNOUNCEMENT}
          columns={[{ key: 'title', title: '标题' }, { key: 'content', title: '内容', render: (row) => <span title={row.content}>{row.content?.slice(0, 60)}</span> }]}
          toPayload={(form) => ({
            title: form.title, content: form.content, bannerUrl: form.bannerUrl,
            startAt: form.startAt || null, endAt: form.endAt || null, enabled: !!form.enabled,
          })}
          notify={notify}
        />
      )}
    </>
  )
}
