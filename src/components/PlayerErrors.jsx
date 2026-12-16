import React, { useCallback, useEffect, useState } from 'react'
import api from '../api.js'
import { Card, Empty, ErrorState, Loading, Modal, PageHeader, StatCard, Table, formatDate } from './ui.jsx'

const PLATFORM_LABELS = { editor: 'Unity编辑器', ios: 'iOS', android: 'Android' }

export default function PlayerErrors() {
  const [groups, setGroups] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState(null)
  const [stackView, setStackView] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await api.get('/analytics/player-errors')
      setGroups(Array.isArray(data) ? data : [])
    } catch (err) {
      setError(err.message)
      setGroups(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const totalErrors = (groups || []).reduce((s, g) => s + (g.total || 0), 0)
  const totalPlayers = (groups || []).length

  return (
    <>
      <PageHeader
        title="玩家报错"
        description="按玩家分组查看游戏内上报的错误，便于定位具体问题玩家"
        actions={<button className="btn" onClick={load}>刷新</button>}
      />

      {loading ? <Loading /> : error ? <ErrorState message={error} onRetry={load} /> : (
        <>
          <div className="stat-grid" style={{ marginBottom: 16 }}>
            <StatCard label="报错玩家数" value={totalPlayers} tone="orange" />
            <StatCard label="报错总次数" value={totalErrors} tone="red" />
          </div>

          {!groups || groups.length === 0 ? <Card><Empty text="暂无玩家报错数据" /></Card> : (
            <div className="player-error-groups">
              {groups.map((g) => (
                <Card key={g.playerId} title={
                  <span>
                    玩家 #{g.playerId}
                    <span className="tag tag-blue" style={{ marginLeft: 8 }}>{PLATFORM_LABELS[g.platform] || g.platform || '未知平台'}</span>
                    <span className="tag tag-orange" style={{ marginLeft: 6 }}>{g.total} 次</span>
                  </span>
                }>
                  <div className="detail-grid" style={{ marginBottom: 12 }}>
                    <div className="detail-kv"><label>设备号</label><span>{g.deviceId || '—'}</span></div>
                    <div className="detail-kv"><label>版本</label><span>{g.appVersion || '—'}</span></div>
                    <div className="detail-kv"><label>关卡</label><span>{g.mission ?? '—'}</span></div>
                    <div className="detail-kv"><label>错误条数</label><span>{g.errors?.length || 0}</span></div>
                  </div>
                  <button className="btn btn-sm" onClick={() => setExpanded(expanded === g.playerId ? null : g.playerId)}>
                    {expanded === g.playerId ? '收起错误' : `查看 ${g.errors?.length || 0} 条错误`}
                  </button>
                  {expanded === g.playerId && (
                    <div style={{ marginTop: 12 }}>
                      <Table
                        columns={[
                          { key: 'message', title: '错误信息', render: (r) => <span title={r.message}>{r.message}</span> },
                          { key: 'count', title: '次数' },
                          { key: 'lastSeen', title: '最近出现', render: (r) => formatDate(r.lastSeen) },
                          { key: 'actions', title: '操作', render: (r) => r.stack ? (
                            <button className="btn btn-sm btn-ghost" onClick={() => setStackView(r)}>堆栈</button>
                          ) : '—' },
                        ]}
                        rows={g.errors || []}
                        emptyText="暂无错误"
                        rowKey={(_, i) => i}
                      />
                    </div>
                  )}
                </Card>
              ))}
            </div>
          )}
        </>
      )}

      {stackView && (
        <Modal title="错误堆栈" onClose={() => setStackView(null)} footer={
          <button className="btn btn-primary" onClick={() => setStackView(null)}>关闭</button>
        }>
          <div className="detail-kv" style={{ marginBottom: 10 }}><label>错误信息</label><span>{stackView.message}</span></div>
          <pre className="xml-editor" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{stackView.stack || '无堆栈'}</pre>
        </Modal>
      )}
    </>
  )
}
