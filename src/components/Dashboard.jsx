import React, { useCallback, useEffect, useState } from 'react'
import api from '../api.js'
import { Card, Empty, ErrorState, Loading, PageHeader, Table, StatCard } from './ui.jsx'

const OVERVIEW_CARDS = [
  { key: 'dau', label: '日活跃玩家', tone: 'blue' },
  { key: 'newPlayers', label: '今日新增', tone: 'green' },
  { key: 'totalPlayers', label: '玩家总数', tone: 'purple' },
  { key: 'totalEvents', label: '事件总量', tone: 'blue' },
  { key: 'errorsToday', label: '今日错误', tone: 'red' },
  { key: 'cdkeyRedeemed', label: 'CDKEY 已核销', tone: 'orange' },
]

function FunnelChart({ rows }) {
  if (!rows || rows.length === 0) return <Empty text="暂无漏斗数据" />
  const max = Math.max(...rows.map((row) => Number(row.entered) || 0), 1)
  return (
    <div className="bar-chart">
      {rows.map((row, index) => (
        <div className="funnel-row" key={row.level ?? index}>
          <span>关卡 {row.level ?? '—'}</span>
          <div className="funnel-track">
            <div
              className="funnel-fill"
              style={{ width: `${Math.max(2, ((Number(row.entered) || 0) / max) * 100)}%` }}
            >
              {row.entered ?? 0}
            </div>
          </div>
          <span style={{ color: '#6b7280', fontSize: 12 }}>
            通过 {row.passed ?? 0} · {row.rate != null ? `${row.rate}%` : '—'}
          </span>
        </div>
      ))}
    </div>
  )
}

export default function Dashboard() {
  const [overview, setOverview] = useState(null)
  const [funnel, setFunnel] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [overviewData, funnelData] = await Promise.all([
        api.get('/analytics/overview'),
        api.get('/analytics/funnel'),
      ])
      setOverview(overviewData)
      setFunnel(funnelData)
    } catch (err) {
      setError(err.message)
      setOverview(null)
      setFunnel(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const funnelRows = Array.isArray(funnel) ? funnel : []

  return (
    <>
      <PageHeader title="概览" description="关键运营指标与关卡转化情况" actions={<button className="btn" onClick={load}>刷新</button>} />
      {loading ? <Loading /> : error ? <ErrorState message={error} onRetry={load} /> : (
        <>
          <div className="stat-grid">
            {OVERVIEW_CARDS.map((item) => (
              <StatCard key={item.key} label={item.label} value={overview?.[item.key]} tone={item.tone} />
            ))}
          </div>
          <Card title="关卡漏斗">
            <FunnelChart rows={funnelRows} />
          </Card>
          <Card title="关卡转化明细">
            <Table
              columns={[
                { key: 'level', title: '关卡' },
                { key: 'entered', title: '进入人数' },
                { key: 'passed', title: '通过人数' },
                { key: 'rate', title: '通过率', render: (row) => row.rate != null ? `${row.rate}%` : '—' },
                { key: 'dropRate', title: '流失率', render: (row) => row.dropRate != null ? `${row.dropRate}%` : '—' },
              ]}
              rows={funnelRows}
              emptyText="暂无关卡数据"
            />
          </Card>
        </>
      )}
    </>
  )
}
