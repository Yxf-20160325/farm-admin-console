import React, { useCallback, useEffect, useState } from 'react'
import api from '../api.js'
import { Card, Empty, ErrorState, Loading, Modal, PageHeader, StatCard, Table, Tabs, formatDate } from './ui.jsx'

const POLL_MS = 15000

function Dot({ online }) {
  return <span className={`ws-dot ${online ? 'dot-online' : 'dot-offline'}`}>{online ? '●' : '○'}</span>
}

export default function Multiplayer({ notify }) {
  const [tab, setTab] = useState('status')
  const [status, setStatus] = useState(null)
  const [rooms, setRooms] = useState([])
  const [players, setPlayers] = useState([])
  const [roomQuery, setRoomQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [lastUpdate, setLastUpdate] = useState(null)

  const [detail, setDetail] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [kickTarget, setKickTarget] = useState(null)
  const [kickReason, setKickReason] = useState('')
  const [dissolveTarget, setDissolveTarget] = useState(null)
  const [busy, setBusy] = useState(false)


  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [statusData, roomsData, playersData] = await Promise.all([
        api.multiplayer.status(),
        api.multiplayer.rooms(roomQuery),
        api.multiplayer.onlinePlayers(),
      ])
      setStatus(statusData)
      setRooms(Array.isArray(roomsData) ? roomsData : [])
      setPlayers(Array.isArray(playersData) ? playersData : [])
      setLastUpdate(new Date())
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [roomQuery])

  useEffect(() => {
    load()
    const timer = setInterval(() => load(), POLL_MS)
    return () => clearInterval(timer)
  }, [load])

  function onRoomQuery(value) {
    setRoomQuery(value)
  }

  const loadDetail = useCallback(async (id) => {
    setDetailLoading(true)
    try {
      const data = await api.multiplayer.room(id)
      setDetail(data)
    } catch (err) {
      notify(err.message, 'error')
      setDetail(null)
    } finally {
      setDetailLoading(false)
    }
  }, [notify])

  async function doKick() {
    if (!kickTarget) return
    setBusy(true)
    try {
      await api.multiplayer.kick(kickTarget.roomId, kickTarget.playerId, kickReason)
      notify('已踢出玩家')
      setKickTarget(null)
      setKickReason('')
      if (detail) await loadDetail(detail.room.id)
      await load()
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function doDissolve() {
    if (!dissolveTarget) return
    setBusy(true)
    try {
      await api.multiplayer.dissolve(dissolveTarget.id)
      notify('已解散房间')
      setDissolveTarget(null)
      setDetail(null)
      await load()
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const summary = status?.summary || {}
  const nodes = status?.nodes || []

  const nodeColumns = [
    { key: 'nodeId', title: '节点', render: (r) => <code>{r.nodeId}</code> },
    { key: 'status', title: '状态', render: (r) => <span className={`tag ${r.status === 'online' ? 'tag-green' : 'tag-gray'}`}><Dot online={r.status === 'online'} /> {r.status === 'online' ? '在线' : '离线'}</span> },
    { key: 'endpoint', title: '地址', render: (r) => `${r.host}:${r.port}` },
    { key: 'connections', title: '连接数' },
    { key: 'rooms', title: '房间数' },
    { key: 'players', title: '玩家数' },
    { key: 'latencyMs', title: '延迟', render: (r) => `${r.latencyMs} ms` },
    { key: 'lastHeartbeat', title: '最后心跳', render: (r) => formatDate(r.lastHeartbeat) },
  ]

  const roomColumns = [
    { key: 'id', title: 'ID' },
    { key: 'name', title: '房间名' },
    { key: 'code', title: '邀请码', render: (r) => <code>{r.code}</code> },
    { key: 'ownerId', title: '房主ID' },
    { key: 'memberCount', title: '成员', render: (r) => `${r.memberCount}/${r.maxPlayers}` },
    { key: 'fieldCount', title: '地块' },
    { key: 'status', title: '状态', render: (r) => <span className={`tag ${r.status === 'open' ? 'tag-green' : 'tag-gray'}`}>{r.status === 'open' ? '开放' : r.status}</span> },
    { key: 'createdAt', title: '创建时间', render: (r) => formatDate(r.createdAt) },
    { key: 'actions', title: '操作', render: (r) => <button className="btn btn-sm" onClick={() => { setDetail(null); loadDetail(r.id) }}>详情</button> },
  ]

  const playerColumns = [
    { key: 'playerId', title: '玩家ID' },
    { key: 'roomName', title: '房间', render: (r) => r.roomName ? `${r.roomName} (${r.roomCode})` : '—' },
    { key: 'isHost', title: '房主', render: (r) => r.isHost ? '是' : '否' },
    { key: 'platform', title: '平台' },
    { key: 'mission', title: '关卡' },
    { key: 'coin', title: '金币' },
    { key: 'diamond', title: '钻石' },
    { key: 'joinedAt', title: '加入时间', render: (r) => formatDate(r.joinedAt) },
    { key: 'actions', title: '操作', render: (r) => <button className="btn btn-sm btn-danger" disabled={busy} onClick={() => setKickTarget(r)}>踢出</button> },
  ]

  const tabs = [
    { id: 'status', label: '服务器状态' },
    { id: 'rooms', label: '房间管理' },
    { id: 'players', label: '在线玩家' },
  ]

  return (
    <>
      <PageHeader
        title="多人联机管理"
        description="联机服务器状态、房间与在线玩家监控（15 秒自动刷新）"
        actions={
          <span style={{ fontSize: 12, color: '#9ca3af' }}>
            {lastUpdate ? `更新于 ${lastUpdate.toLocaleTimeString('zh-CN', { hour12: false })}` : '尚未更新'}
            <button className="btn btn-sm" style={{ marginLeft: 10 }} onClick={load}>刷新</button>
          </span>
        }
      />

      {error ? <ErrorState message={error} onRetry={load} /> : (
        <>
          <div className="stat-grid">
            <StatCard label="联机节点" value={`${summary.onlineCount ?? 0}/${summary.nodeCount ?? 0}`} tone="green" hint="在线 / 总数" />
            <StatCard label="实时连接" value={summary.totalConnections ?? 0} tone="blue" />
            <StatCard label="活跃房间" value={summary.totalRooms ?? 0} tone="purple" />
            <StatCard label="在线玩家" value={summary.totalPlayers ?? 0} tone="orange" />
            <StatCard label="平均延迟" value={`${summary.avgLatency ?? 0} ms`} tone="blue" />
          </div>

          <Card>
            <Tabs tabs={tabs} value={tab} onChange={setTab} />
            {loading && !status ? <Loading /> : (
              <>
                {tab === 'status' && (
                  <div style={{ marginTop: 12 }}>
                    <Table columns={nodeColumns} rows={nodes} rowKey={(r) => r.nodeId} emptyText="暂无联机节点，请确认联机服务器已启动" />
                  </div>
                )}
                {tab === 'rooms' && (
                  <div style={{ marginTop: 12 }}>
                    <div style={{ marginBottom: 12, display: 'flex', gap: 8 }}>
                      <input
                        className="input"
                        placeholder="搜索房间名 / 邀请码 / ID"
                        value={roomQuery}
                        onChange={(e) => onRoomQuery(e.target.value)}
                      />
                    </div>
                    <Table columns={roomColumns} rows={rooms} rowKey={(r) => r.id} emptyText="暂无房间" />
                  </div>
                )}
                {tab === 'players' && (
                  <div style={{ marginTop: 12 }}>
                    <Table columns={playerColumns} rows={players} rowKey={(r) => `${r.roomId}-${r.playerId}`} emptyText="暂无在线玩家" />
                  </div>
                )}
              </>
            )}
          </Card>
        </>
      )}

      {/* 房间详情弹窗 */}
      {detail && (
        <Modal
          title={`房间详情 #${detail.room.id} — ${detail.room.name}`}
          onClose={() => setDetail(null)}
          width={780}
          footer={
            <>
              <button className="btn btn-danger" disabled={busy} onClick={() => setDissolveTarget(detail.room)}>解散房间</button>
              <button className="btn" onClick={() => setDetail(null)}>关闭</button>
            </>
          }
        >
          {detailLoading ? <Loading /> : (
            <>
              <p style={{ fontSize: 13, color: '#6b7280' }}>
                邀请码 <code>{detail.room.code}</code> · 房主ID {detail.room.ownerId} · 成员 {detail.members.length}/{detail.room.maxPlayers}
              </p>
              <h4 style={{ margin: '12px 0 8px' }}>成员</h4>
              <Table
                columns={[
                  { key: 'playerId', title: '玩家ID' },
                  { key: 'platform', title: '平台' },
                  { key: 'isHost', title: '房主', render: (r) => r.isHost ? '是' : '否' },
                  { key: 'coin', title: '金币' },
                  { key: 'joinedAt', title: '加入时间', render: (r) => formatDate(r.joinedAt) },
                  { key: 'actions', title: '操作', render: (r) => <button className="btn btn-sm btn-danger" disabled={busy} onClick={() => setKickTarget({ roomId: detail.room.id, playerId: r.playerId })}>踢出</button> },
                ]}
                rows={detail.members}
                rowKey={(r) => r.playerId}
                emptyText="无成员"
              />
              <h4 style={{ margin: '16px 0 8px' }}>地块（前 24 条）</h4>
              <Table
                columns={[
                  { key: 'playerId', title: '玩家ID' },
                  { key: 'fieldId', title: '地块' },
                  { key: 'cropType', title: '作物' },
                  { key: 'status', title: '状态' },
                  { key: 'growth', title: '成长' },
                ]}
                rows={detail.fields.slice(0, 24)}
                rowKey={(r, i) => `${r.playerId}-${r.fieldId}-${i}`}
                emptyText="无地块"
              />
            </>
          )}
        </Modal>
      )}

      {/* 踢人确认弹窗 */}
      {kickTarget && (
        <Modal
          title="踢出玩家"
          onClose={() => setKickTarget(null)}
          footer={
            <>
              <button className="btn" onClick={() => setKickTarget(null)}>取消</button>
              <button className="btn btn-danger" disabled={busy} onClick={doKick}>确认踢出</button>
            </>
          }
        >
          <p>确定将玩家 <code>{kickTarget.playerId}</code> 从房间 <code>{kickTarget.roomId}</code> 踢出吗？该玩家将被强制断开联机连接。</p>
          <div style={{ marginTop: 12 }}>
            <input className="input" placeholder="原因（可选）" value={kickReason} onChange={(e) => setKickReason(e.target.value)} />
          </div>
        </Modal>
      )}

      {/* 解散房间确认弹窗 */}
      {dissolveTarget && (
        <Modal
          title="解散房间"
          onClose={() => setDissolveTarget(null)}
          footer={
            <>
              <button className="btn" onClick={() => setDissolveTarget(null)}>取消</button>
              <button className="btn btn-danger" disabled={busy} onClick={doDissolve}>确认解散</button>
            </>
          }
        >
          <p>确定解散房间 <code>#{dissolveTarget.id} {dissolveTarget.name}</code> 吗？所有成员将被断开，房间数据会被删除，此操作不可撤销。</p>
        </Modal>
      )}
    </>
  )
}
