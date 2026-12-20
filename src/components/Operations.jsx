import React, { useCallback, useEffect, useState } from 'react'
import api from '../api.js'
import { Card, Empty, ErrorState, Field, Loading, PageHeader, Table, formatDate } from './ui.jsx'

export default function Operations({ notify }) {
  const [announceForm, setAnnounceForm] = useState({ title: '', content: '', banner_url: '', start_at: '', end_at: '', enabled: 1 })
  const [orders, setOrders] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [publishLevel, setPublishLevel] = useState('')
  const [events, setEvents] = useState([])
  const [tableItems, setTableItems] = useState([{ type: '', key: '', value: '' }])

  // ---------- 全服公告 ----------
  const loadAnnounce = useCallback(async () => {
    // 公告列表在 settings/announcements 中，这里只做发布
  }, [])

  const handleAnnounce = useCallback(async () => {
    if (!announceForm.title.trim()) { notify('请填写标题', 'error'); return }
    setLoading(true)
    try {
      await api.post('/ops-super/announce', announceForm)
      notify('全服公告已下发', 'success')
      setAnnounceForm({ title: '', content: '', banner_url: '', start_at: '', end_at: '', enabled: 1 })
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setLoading(false)
    }
  }, [announceForm])

  // ---------- 订单 ----------
  const loadOrders = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.get('/ops-super/orders')
      setOrders(res.data || [])
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { loadOrders() }, [loadOrders])

  // ---------- 关卡强制发布 ----------
  const handlePublish = useCallback(async () => {
    const level = parseInt(publishLevel, 10)
    if (!level) { notify('请输入关卡等级', 'error'); return }
    setLoading(true)
    try {
      const res = await api.post(`/ops-super/missions/${level}/publish`, {})
      notify(`关卡 ${level} 已强制发布 v${res.published}`, 'success')
      setPublishLevel('')
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setLoading(false)
    }
  }, [publishLevel])

  // ---------- 活动全局控制 ----------
  const loadEvents = useCallback(async () => {
    try {
      const res = await api.get('/client/config')
      setEvents(res.events || [])
    } catch (err) {
      // 忽略，事件列表可能为空
    }
  }, [])

  useEffect(() => { loadEvents() }, [loadEvents])

  const handleEventToggle = useCallback(async (id, enabled) => {
    setLoading(true)
    try {
      await api.post(`/ops-super/events/${id}/toggle`, { enabled })
      notify(`活动 ${id} 已${enabled ? '启用' : '禁用'}`, 'success')
      loadEvents()
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setLoading(false)
    }
  }, [loadEvents])

  // ---------- 数值表全局覆盖 ----------
  const handleOverwrite = useCallback(async () => {
    const valid = tableItems.filter(it => it.type.trim() && it.key.trim())
    if (valid.length === 0) { notify('请填写 type 和 key', 'error'); return }
    setLoading(true)
    try {
      const res = await api.post('/ops-super/tables/overwrite', { items: valid })
      notify(`数值表已覆盖 ${res.upserted} 项`, 'success')
      setTableItems([{ type: '', key: '', value: '' }])
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setLoading(false)
    }
  }, [tableItems])

  return (
    <>
      <PageHeader
        title="超级运营"
        description="全服公告、订单查询、关卡强制发布、活动控制、数值表覆盖（仅超级管理员可见）"
      />
      {loading ? <Loading /> : error ? <ErrorState message={error} onRetry={() => {}} /> : (
        <>
          {/* 全服公告 */}
          <Card title="全服公告">
            <div className="inline-fields" style={{ marginBottom: 16 }}>
              <Field label="标题">
                <input className="input" value={announceForm.title} onChange={(e) => setAnnounceForm({ ...announceForm, title: e.target.value })} />
              </Field>
              <Field label="内容">
                <input className="input" value={announceForm.content} onChange={(e) => setAnnounceForm({ ...announceForm, content: e.target.value })} />
              </Field>
            </div>
            <button className="btn btn-primary" onClick={handleAnnounce} disabled={loading}>下发公告</button>
          </Card>

          {/* 订单查询 */}
          <Card title="充值/订单查询（grant_log 参考）">
            <Table
              columns={[
                { key: 'id', title: 'ID' },
                { key: 'playerId', title: '玩家 ID' },
                { key: 'kind', title: '类型' },
                { key: 'amount', title: '金额' },
                { key: 'reason', title: '原因' },
                { key: 'actor', title: '操作人' },
                { key: 'createdAt', title: '时间', render: (row) => formatDate(row.createdAt) },
              ]}
              rows={orders || []}
              emptyText="暂无订单数据"
            />
          </Card>

          {/* 关卡强制发布 */}
          <Card title="关卡强制发布（绕过审批）">
            <div className="inline-fields" style={{ marginBottom: 16 }}>
              <Field label="关卡等级">
                <input className="input" type="number" value={publishLevel} onChange={(e) => setPublishLevel(e.target.value)} />
              </Field>
              <button className="btn btn-danger" onClick={handlePublish} disabled={loading || !publishLevel}>强制发布</button>
              <span style={{ fontSize: 12, color: '#666', marginLeft: 12 }}>绕过审批流程，直接发布最新版本</span>
            </div>
          </Card>

          {/* 活动全局控制 */}
          <Card title="活动全局控制">
            <Table
              columns={[
                { key: 'id', title: 'ID' },
                { key: 'title', title: '标题' },
                { key: 'type', title: '类型' },
                { key: 'enabled', title: '状态', render: (row) => row.enabled ? <span className="tag tag-green">启用</span> : <span className="tag tag-red">禁用</span> },
                { key: 'actions', title: '操作', render: (row) => (
                  <button className="btn btn-sm" onClick={() => handleEventToggle(row.id, !row.enabled)}>
                    {row.enabled ? '禁用' : '启用'}
                  </button>
                ) },
              ]}
              rows={events || []}
              emptyText="暂无活动数据"
            />
          </Card>

          {/* 数值表全局覆盖 */}
          <Card title="数值表全局覆盖">
            <div style={{ marginBottom: 12 }}>
              {tableItems.map((it, i) => (
                <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                  <input className="input" style={{ width: 140 }} placeholder="type（如 farm_elements）" value={it.type} onChange={(e) => {
                    const ni = [...tableItems]; ni[i] = { ...ni[i], type: e.target.value }; setTableItems(ni)
                  }} />
                  <input className="input" style={{ width: 140 }} placeholder="key（如 element_1）" value={it.key} onChange={(e) => {
                    const ni = [...tableItems]; ni[i] = { ...ni[i], key: e.target.value }; setTableItems(ni)
                  }} />
                  <input className="input" style={{ width: 200 }} placeholder="value JSON" value={it.value} onChange={(e) => {
                    const ni = [...tableItems]; ni[i] = { ...ni[i], value: e.target.value }; setTableItems(ni)
                  }} />
                  <button className="btn btn-sm btn-danger" onClick={() => {
                    const ni = [...tableItems]; ni.splice(i, 1); setTableItems(ni)
                  }}>移除</button>
                </div>
              ))}
              <button className="btn btn-sm" onClick={() => setTableItems([...tableItems, { type: '', key: '', value: '' }])}>+ 添加行</button>
            </div>
            <button className="btn btn-primary" onClick={handleOverwrite} disabled={loading}>批量覆盖</button>
          </Card>
        </>
      )}
    </>
  )
}
