import React, { useCallback, useEffect, useRef, useState } from 'react'
import api from '../api.js'
import { Card, Empty, ErrorState, Field, Loading, Modal, PageHeader, Pagination, Table, Tabs, formatDate, statusTag } from './ui.jsx'

const LIMIT = 20

export default function Players({ notify }) {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState(null)
  const [detail, setDetail] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailTab, setDetailTab] = useState('saves')
  const [snapshots, setSnapshots] = useState([])
  const [grantOpen, setGrantOpen] = useState(false)
  const [grantTarget, setGrantTarget] = useState(null)
  const [grant, setGrant] = useState({ kind: 'diamond', amount: 100, reason: '' })
  const [snapshotNote, setSnapshotNote] = useState('')
  const [busy, setBusy] = useState(false)
  const searchTimer = useRef(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await api.get(`/players?q=${encodeURIComponent(query)}&page=${page}&limit=${LIMIT}`)
      setResult(data || { items: [], total: 0 })
    } catch (err) {
      setError(err.message)
      setResult(null)
    } finally {
      setLoading(false)
    }
  }, [query, page])

  useEffect(() => { load() }, [load])

  function onSearchChange(value) {
    setQuery(value)
    clearTimeout(searchTimer.current)
    searchTimer.current = setTimeout(() => setPage(1), 300)
  }

  const loadDetail = useCallback(async (id) => {
    setDetailLoading(true)
    try {
      const [data, snaps] = await Promise.all([
        api.get(`/players/${encodeURIComponent(id)}`),
        api.get(`/players/${encodeURIComponent(id)}/snapshots`),
      ])
      setDetail(data)
      setSnapshots(Array.isArray(snaps) ? snaps : (snaps?.items || []))
    } catch (err) {
      notify(err.message, 'error')
      setDetail(null)
    } finally {
      setDetailLoading(false)
    }
  }, [notify])

  function openDetail(id) {
    setSelected(id)
    setDetailTab('saves')
    loadDetail(id)
  }
  // 列表快捷操作：发奖/封禁无需先打开详情弹窗
  function quickGrant(id) { setGrantTarget(id); setGrantOpen(true) }
  async function quickBan(row) {
    await action(`/players/${encodeURIComponent(row.id)}/${row.banned ? 'unban' : 'ban'}`,
      row.banned ? {} : { reason: '管理后台操作' }, row.banned ? '已解封' : '已封禁')
  }

  async function action(path, body, successText) {
    setBusy(true)
    try {
      await api.post(path, body)
      notify(successText)
      await load()
      if (selected) await loadDetail(selected)
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function submitGrant() {
    if (!grant.amount || Number(grant.amount) <= 0) {
      notify('请输入有效数量', 'error')
      return
    }
    await action(`/players/${encodeURIComponent(grantTarget ?? selected)}/grant`, {
      kind: grant.kind, amount: Number(grant.amount), reason: grant.reason,
    }, '发奖成功')
    setGrantOpen(false)
    setGrant({ kind: 'diamond', amount: 100, reason: '' })
  }

  const tabs = [
    { id: 'saves', label: '存档' }, { id: 'events', label: '事件' },
    { id: 'errors', label: '错误' }, { id: 'redemptions', label: '兑换记录' },
    { id: 'snapshots', label: '快照' },
  ]

  const detailRows = detailTab === 'snapshots' ? snapshots : (detail?.[detailTab] || [])
  const detailColumns = {
    saves: [
      { key: 'id', title: 'ID' }, { key: 'mission', title: '关卡' },
      { key: 'diamond', title: '钻石' }, { key: 'coin', title: '金币' }, { key: 'heart', title: '爱心' },
      { key: 'createdAt', title: '时间', render: (r) => formatDate(r.createdAt) },
    ],
    events: [
      { key: 'type', title: '类型' }, { key: 'level', title: '关卡' },
      { key: 'payload', title: '内容', render: (r) => <code>{typeof r.payload === 'string' ? r.payload : JSON.stringify(r.payload)}</code> },
      { key: 'createdAt', title: '时间', render: (r) => formatDate(r.createdAt) },
    ],
    errors: [
      { key: 'message', title: '信息' },
      { key: 'stack', title: '堆栈', render: (r) => <code>{r.stack}</code> },
      { key: 'createdAt', title: '时间', render: (r) => formatDate(r.createdAt) },
    ],
    redemptions: [
      { key: 'code', title: 'CDKEY' }, { key: 'reward', title: '奖励', render: (r) => <code>{typeof r.reward === 'string' ? r.reward : JSON.stringify(r.reward)}</code> },
      { key: 'createdAt', title: '时间', render: (r) => formatDate(r.createdAt) },
    ],
    snapshots: [
      { key: 'id', title: 'ID' }, { key: 'note', title: '备注' },
      { key: 'createdAt', title: '时间', render: (r) => formatDate(r.createdAt) },
      { key: 'actions', title: '操作', render: (r) => (
        <button className="btn btn-sm" disabled={busy} onClick={() => action(`/players/${encodeURIComponent(selected)}/snapshots/${encodeURIComponent(r.id)}/restore`, {}, '快照已恢复')}>恢复</button>
      ) },
    ],
  }[detailTab]

  const player = detail?.player

  return (
    <>
      <PageHeader
        title="玩家管理"
        description="查询玩家、管理存档与发放奖励"
        actions={
          <button className="btn" onClick={() => api.download('/players/export.csv', 'players.csv').catch((err) => notify(err.message, 'error'))}>导出 CSV</button>
        }
      />
      <Card>
        <div className="inline-fields" style={{ marginBottom: 16 }}>
          <Field label="搜索（设备号 / ID）">
            <input className="input" style={{ minWidth: 240 }} value={query} onChange={(e) => onSearchChange(e.target.value)} placeholder="输入关键词" />
          </Field>
          <button className="btn btn-primary" onClick={() => { setPage(1); load() }}>搜索</button>
          <button className="btn" onClick={load}>刷新</button>
        </div>
        {error ? <ErrorState message={error} onRetry={load} /> : (
          <>
            <Table
              columns={[
                { key: 'id', title: '玩家 ID', render: (row) => <button className="btn btn-sm btn-ghost" onClick={() => openDetail(row.id)}>{row.id}</button> },
                { key: 'deviceId', title: '设备号' },
                { key: 'platform', title: '平台', render: (row) => ({ editor: 'Unity编辑器', ios: 'iOS', android: 'Android' }[row.platform] || row.platform) },
                { key: 'appVersion', title: '版本' },
                { key: 'mission', title: '关卡' },
                { key: 'diamond', title: '钻石' }, { key: 'coin', title: '金币' }, { key: 'heart', title: '爱心' },
                { key: 'banned', title: '状态', render: (row) => statusTag(row.banned ? 'banned' : 'active') },
                { key: 'lastSeen', title: '最近活跃', render: (row) => formatDate(row.lastSeen) },
                { key: 'actions', title: '操作', render: (row) => (
                  <div className="cell-actions">
                    <button className="btn btn-sm" onClick={() => openDetail(row.id)}>详情</button>
                    <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => quickGrant(row.id)}>发奖</button>
                    <button className="btn btn-sm btn-danger" disabled={busy} onClick={() => quickBan(row)}>{row.banned ? '解封' : '封禁'}</button>
                  </div>
                ) },
              ]}
              rows={result?.items || []}
              loading={loading}
              emptyText="暂无玩家数据"
              rowKey={(row) => row.id}
            />
            <Pagination page={page} limit={LIMIT} total={result?.total || 0} onChange={setPage} />
          </>
        )}
      </Card>

      {selected && (
        <Modal
          title={`玩家详情 · ${selected}`}
          width={860}
          onClose={() => setSelected(null)}
          footer={<>
            <button className="btn" disabled={busy} onClick={() => action(`/players/${encodeURIComponent(selected)}/${player?.banned ? 'unban' : 'ban'}`, player?.banned ? {} : { reason: '管理后台操作' }, player?.banned ? '已解封' : '已封禁')}>{player?.banned ? '解封' : '封禁'}</button>
            <button className="btn btn-danger" disabled={busy} onClick={() => {
              if (window.confirm('确认删除该玩家及其所有数据？此操作不可恢复。')) {
                setBusy(true)
                api.del(`/players/${encodeURIComponent(selected)}`).then(() => {
                  notify('玩家已删除'); setSelected(null); setDetail(null); return load()
                }).catch((err) => notify(err.message, 'error')).finally(() => setBusy(false))
              }
            }}>删除玩家</button>
            <button className="btn btn-danger" disabled={busy} onClick={() => {
              if (window.confirm('确认重置该玩家存档？')) action(`/players/${encodeURIComponent(selected)}/reset-save`, {}, '存档已重置')
            }}>重置存档</button>
            <button className="btn btn-primary" disabled={busy} onClick={() => { setGrantTarget(selected); setGrantOpen(true) }}>发奖</button>
          </>}
        >
          {detailLoading ? <Loading text="加载详情…" /> : !detail ? <Empty text="详情加载失败" /> : (
            <>
              <div className="detail-grid">
                {[
                  ['设备号', player?.deviceId], ['平台', player?.platform], ['版本', player?.appVersion],
                  ['关卡', player?.mission], ['钻石', player?.diamond], ['金币', player?.coin],
                  ['爱心', player?.heart], ['注册时间', formatDate(player?.createdAt)],
                ].map(([label, value]) => (
                  <div className="detail-kv" key={label}><label>{label}</label><span>{value ?? '—'}</span></div>
                ))}
              </div>
              <div className="inline-fields" style={{ marginBottom: 14 }}>
                <input className="input" style={{ maxWidth: 280 }} value={snapshotNote} onChange={(e) => setSnapshotNote(e.target.value)} placeholder="快照备注" />
                <button className="btn" disabled={busy} onClick={() => action(`/players/${encodeURIComponent(selected)}/snapshots`, { note: snapshotNote }, '快照已创建')}>创建快照</button>
              </div>
              <Tabs tabs={tabs} value={detailTab} onChange={(id) => { setDetailTab(id); if (id === 'snapshots') loadDetail(selected) }} />
              <Table columns={detailColumns} rows={detailRows} emptyText="暂无记录" rowKey={(_, index) => index} />
            </>
          )}
        </Modal>
      )}

      {grantOpen && (
        <Modal
          title="发放奖励"
          onClose={() => setGrantOpen(false)}
          footer={<>
            <button className="btn" onClick={() => setGrantOpen(false)}>取消</button>
            <button className="btn btn-primary" disabled={busy} onClick={submitGrant}>确认发奖</button>
          </>}
        >
          <Field label="奖励类型">
            <select className="select" value={grant.kind} onChange={(e) => setGrant({ ...grant, kind: e.target.value })}>
              <option value="diamond">钻石</option><option value="coin">金币</option><option value="heart">爱心</option>
            </select>
          </Field>
          <Field label="数量"><input className="input" type="number" value={grant.amount} onChange={(e) => setGrant({ ...grant, amount: e.target.value })} /></Field>
          <Field label="原因"><input className="input" value={grant.reason} onChange={(e) => setGrant({ ...grant, reason: e.target.value })} placeholder="发奖原因" /></Field>
        </Modal>
      )}
    </>
  )
}
