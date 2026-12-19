import React, { useCallback, useEffect, useState } from 'react'
import api from '../api.js'
import { Card, Empty, ErrorState, Field, Loading, Modal, PageHeader, Table, formatDate } from './ui.jsx'

export default function LotteryPool({ notify }) {
  const [rows, setRows] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState({
    itemId: '', itemType: 'product', weight: 1, rewardKind: 'product',
    rewardAmount: 0, minLevel: 1, isFreeSpin: 0, enabled: 1,
  })
  const [addOpen, setAddOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await api.get('/lottery/pool')
      const arr = Array.isArray(data) ? data : (data?.items || [])
      setRows(arr)
    } catch (err) {
      setError(err.message)
      setRows(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  function startAdd() {
    setForm({
      itemId: '', itemType: 'product', weight: 1, rewardKind: 'product',
      rewardAmount: 0, minLevel: 1, isFreeSpin: 0, enabled: 1,
    })
    setEditing(null)
    setAddOpen(true)
  }

  function startEdit(row) {
    setEditing(row.id)
    setForm({
      itemId: String(row.itemId), itemType: row.itemType, weight: row.weight,
      rewardKind: row.rewardKind, rewardAmount: row.rewardAmount, minLevel: row.minLevel,
      isFreeSpin: row.isFreeSpin ? 1 : 0, enabled: row.enabled ? 1 : 0,
    })
    setAddOpen(true)
  }

  async function save() {
    const itemId = parseInt(form.itemId, 10)
    if (!itemId) { notify('请填写物品 ID', 'error'); return }
    setBusy(true)
    try {
      await api.post('/lottery/pool', {
        itemId, itemType: form.itemType, weight: parseInt(form.weight, 10) || 1,
        rewardKind: form.rewardKind, rewardAmount: parseInt(form.rewardAmount, 10) || 0,
        minLevel: parseInt(form.minLevel, 10) || 1,
        isFreeSpin: parseInt(form.isFreeSpin, 10) || 0, enabled: parseInt(form.enabled, 10) || 1,
      })
      notify('奖池项已保存')
      setEditing(null)
      setAddOpen(false)
      await load()
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function del(id) {
    if (!window.confirm('确认删除该奖池项？')) return
    setBusy(true)
    try {
      await api.del(`/lottery/pool/${id}/${form.itemType || 'product'}`)
      notify('已删除')
      await load()
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const columns = [
    { key: 'itemId', title: '物品 ID' },
    { key: 'itemType', title: '物品类型' },
    { key: 'weight', title: '权重' },
    { key: 'rewardKind', title: '奖励类型' },
    { key: 'rewardAmount', title: '奖励数量' },
    { key: 'minLevel', title: '最小等级' },
    { key: 'isFreeSpin', title: '免费转', render: (r) => r.isFreeSpin ? '是' : '否' },
    { key: 'enabled', title: '启用', render: (r) => r.enabled ? '是' : '否' },
    { key: 'actions', title: '操作', render: (row) => (
      <div className="cell-actions">
        <button className="btn btn-sm" onClick={() => startEdit(row)}>编辑</button>
        <button className="btn btn-sm btn-danger" onClick={() => del(row.id)}>删除</button>
      </div>
    ) },
  ]

  return (
    <>
      <PageHeader
        title="幸运转盘奖池"
        description="配置转盘奖品权重与奖励，下发至客户端 /api/lottery/pool"
        actions={<button className="btn btn-primary" onClick={startAdd}>新增奖池项</button>}
      />
      {loading ? <Loading /> : error ? <ErrorState message={error} onRetry={load} /> : (
        <>
          <Table
            columns={columns}
            rows={rows || []}
            emptyText="暂无奖池数据"
            rowKey={(row) => row.id}
          />
        </>
      )}
      {addOpen && (
        <Modal
          title={editing ? '编辑奖池项' : '新增奖池项'}
          width={700}
          onClose={() => setAddOpen(false)}
          footer={<>
            <button className="btn" onClick={() => setAddOpen(false)}>取消</button>
            <button className="btn btn-primary" disabled={busy} onClick={save}>保存</button>
          </>}
        >
          <Field label="物品 ID (itemId)"><input className="input" type="number" value={form.itemId} onChange={(e) => setForm({ ...form, itemId: e.target.value })} /></Field>
          <Field label="物品类型 (itemType)"><input className="input" value={form.itemType} onChange={(e) => setForm({ ...form, itemType: e.target.value })} placeholder="product" /></Field>
          <Field label="权重 (weight)"><input className="input" type="number" value={form.weight} onChange={(e) => setForm({ ...form, weight: e.target.value })} /></Field>
          <Field label="奖励类型 (rewardKind)"><input className="input" value={form.rewardKind} onChange={(e) => setForm({ ...form, rewardKind: e.target.value })} placeholder="product/diamond/coin/heart" /></Field>
          <Field label="奖励数量 (rewardAmount)"><input className="input" type="number" value={form.rewardAmount} onChange={(e) => setForm({ ...form, rewardAmount: e.target.value })} /></Field>
          <Field label="最小等级 (minLevel)"><input className="input" type="number" value={form.minLevel} onChange={(e) => setForm({ ...form, minLevel: e.target.value })} /></Field>
          <Field label="免费转 (isFreeSpin)"><select className="select" value={String(form.isFreeSpin)} onChange={(e) => setForm({ ...form, isFreeSpin: parseInt(e.target.value, 10) })}>
            <option value="0">否</option><option value="1">是</option>
          </select></Field>
          <Field label="启用 (enabled)"><select className="select" value={String(form.enabled)} onChange={(e) => setForm({ ...form, enabled: parseInt(e.target.value, 10) })}>
            <option value="1">是</option><option value="0">否</option>
          </select></Field>
        </Modal>
      )}
    </>
  )
}
