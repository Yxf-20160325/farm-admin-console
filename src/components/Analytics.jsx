import React, { useCallback, useEffect, useState } from 'react'
import api from '../api.js'
import { Card, Empty, ErrorState, Loading, PageHeader, StatCard, Table, Tabs, formatDate } from './ui.jsx'

const SECTIONS = [
  { id: 'overview', label: '总览', endpoint: '/analytics/overview' },
  { id: 'funnel', label: '漏斗', endpoint: '/analytics/funnel' },
  { id: 'economy', label: '经济', endpoint: '/analytics/economy' },
  { id: 'retention', label: '留存', endpoint: '/analytics/retention' },
  { id: 'errors', label: '错误', endpoint: '/analytics/errors' },
  { id: 'crashes', label: '崩溃', endpoint: '/analytics/crashes' },
]

const OVERVIEW_LABELS = {
  dau: '日活跃', newPlayers: '新增玩家', totalPlayers: '玩家总数', totalEvents: '事件总量',
  errorsToday: '今日错误', cdkeyRedeemed: 'CDKEY 核销',
}

function BarChart({ rows, series }) {
  const values = rows.flatMap((row) => series.map((s) => Number(row[s.key]) || 0))
  const max = Math.max(...values, 1)
  return (
    <div className="bar-chart">
      {rows.map((row, index) => (
        <div className="bar-row" key={row.date ?? row.day ?? row.level ?? index}>
          <span className="bar-label">{row.date ?? row.day ?? (row.level != null ? `关卡 ${row.level}` : index + 1)}</span>
          <div style={{ display: 'flex', gap: 3 }}>
            {series.map((s) => (
              <div
                key={s.key}
                className="bar-fill"
                title={`${s.label}: ${row[s.key] ?? 0}`}
                style={{ width: `${Math.max(1, ((Number(row[s.key]) || 0) / max) * 100)}%`, background: s.color }}
              />
            ))}
          </div>
          <span className="bar-value">{series.map((s) => row[s.key] ?? 0).join(' / ')}</span>
        </div>
      ))}
    </div>
  )
}

export default function Analytics() {
  const [tab, setTab] = useState('overview')
  const [data, setData] = useState({})
  const [loading, setLoading] = useState(false)
  const [errors, setErrors] = useState({})
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let cancelled = false
    const section = SECTIONS.find((item) => item.id === tab)
    setLoading(true)
    api.get(section.endpoint)
      .then((result) => { if (!cancelled) setData((prev) => ({ ...prev, [tab]: result })) })
      .catch((err) => { if (!cancelled) setErrors((prev) => ({ ...prev, [tab]: err.message })) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [tab, version])

  const current = data[tab]
  const error = errors[tab]
  const retry = () => {
    setErrors((prev) => ({ ...prev, [tab]: '' }))
    setVersion((v) => v + 1)
  }

  function renderOverview() {
    if (!current || typeof current !== 'object') return null
    return (
      <>
        <div className="stat-grid">
          {Object.entries(current).map(([key, value]) => (
            <StatCard key={key} label={OVERVIEW_LABELS[key] || key} value={value} />
          ))}
        </div>
      </>
    )
  }

  function renderFunnel() {
    const rows = Array.isArray(current) ? current : []
    return (
      <Card title="关卡转化">
        <Table
          columns={[
            { key: 'level', title: '关卡' },
            { key: 'entered', title: '进入' },
            { key: 'passed', title: '通过' },
            { key: 'rate', title: '通过率', render: (r) => r.rate != null ? `${r.rate}%` : '—' },
            { key: 'dropRate', title: '流失率', render: (r) => r.dropRate != null ? `${r.dropRate}%` : '—' },
          ]}
          rows={rows}
          emptyText="暂无漏斗数据"
        />
      </Card>
    )
  }

  function renderEconomy() {
    const rows = Array.isArray(current) ? current : []
    return (
      <Card title="货币流向">
        <div style={{ marginBottom: 16 }}>
          <BarChart
            rows={rows}
            series={[
              { key: 'coinIn', label: '金币流入', color: '#6366f1' },
              { key: 'coinOut', label: '金币流出', color: '#38bdf8' },
              { key: 'diamondIn', label: '钻石流入', color: '#10b981' },
              { key: 'diamondOut', label: '钻石流出', color: '#f59e0b' },
            ]}
          />
        </div>
        <Table
          columns={[
            { key: 'date', title: '日期' },
            { key: 'coinIn', title: '金币流入' },
            { key: 'coinOut', title: '金币流出' },
            { key: 'diamondIn', title: '钻石流入' },
            { key: 'diamondOut', title: '钻石流出' },
          ]}
          rows={rows}
          emptyText="暂无经济数据"
        />
      </Card>
    )
  }

  function renderRetention() {
    const rows = Array.isArray(current) ? current : []
    const max = Math.max(...rows.flatMap((r) => [Number(r.d1) || 0, Number(r.d7) || 0]), 1)
    return (
      <Card title="留存趋势">
        <div className="bar-chart" style={{ marginBottom: 16 }}>
          {rows.map((row, index) => (
            <div className="bar-row" key={index}>
              <span className="bar-label">{row.day}</span>
              <div style={{ display: 'flex', gap: 3 }}>
                <div className="bar-fill" style={{ width: `${((Number(row.d1) || 0) / max) * 100}%`, background: '#6366f1' }} />
                <div className="bar-fill" style={{ width: `${((Number(row.d7) || 0) / max) * 100}%`, background: '#34d399' }} />
              </div>
              <span className="bar-value">{row.d1}% / {row.d7}%</span>
            </div>
          ))}
        </div>
        <Table
          columns={[
            { key: 'day', title: '注册日', render: (r) => r.day },
            { key: 'd1', title: '次日留存', render: (r) => `${r.d1 ?? 0}%` },
            { key: 'd7', title: '7 日留存', render: (r) => `${r.d7 ?? 0}%` },
          ]}
          rows={rows}
          emptyText="暂无留存数据"
        />
      </Card>
    )
  }

  function renderErrors() {
    const rows = Array.isArray(current) ? current : []
    return (
      <Card title="错误聚合">
        <Table
          columns={[
            { key: 'message', title: '错误信息', render: (r) => <span title={r.stack}>{r.message}</span> },
            { key: 'count', title: '次数' },
            { key: 'lastSeen', title: '最近出现', render: (r) => formatDate(r.lastSeen) },
          ]}
          rows={rows}
          emptyText="暂无错误数据"
        />
      </Card>
    )
  }

  function renderCrashes() {
    const rows = Array.isArray(current) ? current : []
    return (
      <Card title="崩溃记录">
        <Table
          columns={[
            { key: 'summary', title: '摘要' },
            { key: 'hash', title: 'Hash', render: (r) => <code>{r.hash}</code> },
            { key: 'count', title: '次数' },
            { key: 'createdAt', title: '时间', render: (r) => formatDate(r.createdAt) },
          ]}
          rows={rows}
          emptyText="暂无崩溃数据"
        />
      </Card>
    )
  }

  const renderer = {
    overview: renderOverview, funnel: renderFunnel, economy: renderEconomy,
    retention: renderRetention, errors: renderErrors, crashes: renderCrashes,
  }[tab]

  return (
    <>
      <PageHeader title="数据看板" description="多维度运营数据分析" actions={<button className="btn" onClick={retry}>刷新当前</button>} />
      <Tabs tabs={SECTIONS} value={tab} onChange={setTab} />
      {loading ? <Loading /> : error ? <ErrorState message={error} onRetry={retry} /> : renderer()}
    </>
  )
}
