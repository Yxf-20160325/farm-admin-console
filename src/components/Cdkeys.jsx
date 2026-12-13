import React, { useCallback, useEffect, useState } from 'react'
import api from '../api.js'
import { Card, Empty, ErrorState, Field, Loading, Modal, PageHeader, Pagination, StatCard, Table, formatDate, statusTag } from './ui.jsx'

const LIMIT = 20
const STAT_LABELS = { generated: '已生成', redeemed: '已核销', unused: '未使用', revoked: '已撤销' }

export default function Cdkeys({ notify }) {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const [result, setResult] = useState(null)
  const [stats, setStats] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [generateOpen, setGenerateOpen] = useState(false)
  const [form, setForm] = useState({ count: 10, batch: '', 'reward.diamond': 0, 'reward.coin': 0, 'reward.heart': 0, expiresAt: '', note: '' })
  const [detail, setDetail] = useState(null)
  const [generated, setGenerated] = useState([])
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams({ q: query, page: String(page), limit: String(LIMIT) })
      if (status) params.set('status', status)
      const [data, statData] = await Promise.all([
        api.get(`/cdkeys?${params}`),
        api.get('/cdkeys/stats'),
      ])
      setResult(data || { items: [], total: 0 })
      setStats(statData)
    } catch (err) {
      setError(err.message)
      setResult(null)
    } finally {
      setLoading(false)
    }
  }, [query, status, page])

  useEffect(() => { load() }, [load])

  async function generate() {
    const count = Number(form.count)
    if (!count || count <= 0) { notify('数量必须大于 0', 'error'); return }
    setBusy(true)
    try {
      const created = await api.post('/cdkeys/generate', {
        count,
        batch: form.batch,
        reward: {
          diamond: Number(form['reward.diamond']) || 0,
          coin: Number(form['reward.coin']) || 0,
          heart: Number(form['reward.heart']) || 0,
        },
        expiresAt: form.expiresAt || null,
        note: form.note,
      })
      const codes = Array.isArray(created) ? created : (created?.codes || [])
      notify(`成功生成 ${codes.length || created?.count || count} 个 CDKEY`)
      setGenerated(codes)
      setGenerateOpen(false)
      await load()
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function revoke(code) {
    setBusy(true)
    try {
      await api.post(`/cdkeys/${encodeURIComponent(code)}/revoke`)
      notify('撤销成功')
      await Promise.all([load(), detail && loadDetail(code)])
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const loadDetail = useCallback(async (code) => {
    setBusy(true)
    try {
      setDetail(await api.get(`/cdkeys/${encodeURIComponent(code)}`))
    } catch (err) {
      notify(err.message, 'error')
      setDetail(null)
    } finally {
      setBusy(false)
    }
  }, [notify])

  return (
    <>
      <PageHeader
        title="CDKEY 管理"
        description="生成、查询和撤销兑换码"
        actions={<>
          <button className="btn" onClick={() => api.download('/cdkeys/export.csv', 'cdkeys.csv', { method: 'POST', body: {} }).catch((err) => notify(err.message, 'error'))}>导出 CSV</button>
          <button className="btn btn-primary" onClick={() => setGenerateOpen(true)}>生成 CDKEY</button>
        </>}
      />
      <div className="stat-grid">
        {Object.entries(STAT_LABELS).map(([key, label]) => (
          <StatCard key={key} label={label} value={stats?.[key]} tone={key === 'revoked' ? 'red' : key === 'redeemed' ? 'green' : 'blue'} />
        ))}
      </div>
      <Card>
        <div className="inline-fields" style={{ marginBottom: 16 }}>
          <Field label="搜索兑换码 / 批次"><input className="input" value={query} onChange={(e) => { setQuery(e.target.value); setPage(1) }} placeholder="输入关键词" /></Field>
          <Field label="状态">
            <select className="select" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }}>
              <option value="">全部</option><option value="unused">未使用</option><option value="redeemed">已核销</option><option value="revoked">已撤销</option>
            </select>
          </Field>
          <button className="btn btn-primary" onClick={() => setPage(1)}>筛选</button>
        </div>
        {error ? <ErrorState message={error} onRetry={load} /> : (
          <>
            <Table
              columns={[
                { key: 'code', title: '兑换码', render: (row) => <button className="btn btn-sm btn-ghost" onClick={() => loadDetail(row.code)}>{row.code}</button> },
                { key: 'batch', title: '批次' },
                { key: 'reward', title: '奖励', render: (row) => <code>{typeof row.reward === 'string' ? row.reward : JSON.stringify(row.reward)}</code> },
                { key: 'status', title: '状态', render: (row) => statusTag(row.status) },
                { key: 'expiresAt', title: '过期时间', render: (row) => formatDate(row.expiresAt) },
                { key: 'note', title: '备注' },
                {
                  key: 'actions', title: '操作', render: (row) => (
                    <button className="btn btn-sm btn-danger" disabled={busy || row.status === 'revoked'} onClick={() => revoke(row.code)}>撤销</button>
                  ),
                },
              ]}
              rows={result?.items || []}
              loading={loading}
              emptyText="暂无 CDKEY"
              rowKey={(row) => row.code}
            />
            <Pagination page={page} limit={LIMIT} total={result?.total || 0} onChange={setPage} />
          </>
        )}
      </Card>

      {generateOpen && (
        <Modal
          title="生成 CDKEY"
          onClose={() => setGenerateOpen(false)}
          footer={<>
            <button className="btn" onClick={() => setGenerateOpen(false)}>取消</button>
            <button className="btn btn-primary" disabled={busy} onClick={generate}>生成</button>
          </>}
        >
          <div className="form-grid">
            <Field label="生成数量"><input className="input" type="number" min="1" value={form.count} onChange={(e) => setForm({ ...form, count: e.target.value })} /></Field>
            <Field label="批次"><input className="input" value={form.batch} onChange={(e) => setForm({ ...form, batch: e.target.value })} placeholder="如 act2024" /></Field>
            <Field label="钻石"><input className="input" type="number" value={form['reward.diamond']} onChange={(e) => setForm({ ...form, 'reward.diamond': e.target.value })} /></Field>
            <Field label="金币"><input className="input" type="number" value={form['reward.coin']} onChange={(e) => setForm({ ...form, 'reward.coin': e.target.value })} /></Field>
            <Field label="爱心"><input className="input" type="number" value={form['reward.heart']} onChange={(e) => setForm({ ...form, 'reward.heart': e.target.value })} /></Field>
            <Field label="过期时间"><input className="input" type="datetime-local" value={form.expiresAt} onChange={(e) => setForm({ ...form, expiresAt: e.target.value })} /></Field>
          </div>
          <Field label="备注"><input className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
        </Modal>
      )}

      {detail && (
        <Modal title={`CDKEY 详情 · ${detail.code || detail.cdkey?.code || ''}`} width={720} onClose={() => setDetail(null)}>
          {busy ? <Loading /> : (
            <>
              <div className="detail-grid">
                {[
                  ['批次', detail.batch], ['状态', statusTag(detail.status)],
                  ['奖励', JSON.stringify(detail.reward || {})], ['备注', detail.note],
                  ['过期时间', formatDate(detail.expiresAt)], ['核销时间', formatDate(detail.redeemedAt)],
                ].map(([label, value]) => (
                  <div className="detail-kv" key={label}><label>{label}</label><span>{value ?? '—'}</span></div>
                ))}
              </div>
              <h4 style={{ marginBottom: 8 }}>核销记录</h4>
              {(detail.history || detail.redemptions || []).length ? (
                <Table
                  columns={[
                    { key: 'playerId', title: '玩家 ID' },
                    { key: 'createdAt', title: '时间', render: (r) => formatDate(r.createdAt) },
                  ]}
                  rows={detail.history || detail.redemptions || []}
                />
              ) : <Empty text="暂无核销记录" />}
            </>
          )}
        </Modal>
      )}
      {generated.length > 0 && (
        <Modal
          title={`已生成 ${generated.length} 个 CDKEY`}
          width={720}
          onClose={() => setGenerated([])}
          footer={<button className="btn btn-primary" onClick={() => setGenerated([])}>完成</button>}
        >
          <div className="code-block">{generated.join('\n')}</div>
        </Modal>
      )}
    </>
  )
}
