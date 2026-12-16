import React from 'react'

export function PageHeader({ title, description, actions }) {
  return (
    <div className="page-header">
      <div>
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  )
}

export function Card({ title, extra, children, className = '' }) {
  return (
    <section className={`card ${className}`}>
      {(title || extra) && (
        <div className="card-head">
          <h3>{title}</h3>
          {extra}
        </div>
      )}
      <div className="card-body">{children}</div>
    </section>
  )
}

export function StatCard({ label, value, hint, tone = 'blue' }) {
  return (
    <div className={`stat-card stat-${tone}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value ?? '—'}</div>
      {hint && <div className="stat-hint">{hint}</div>}
    </div>
  )
}

export function Loading({ text = '加载中…' }) {
  return (
    <div className="state-block">
      <span className="spinner" />
      <span>{text}</span>
    </div>
  )
}

export function Empty({ text = '暂无数据' }) {
  return <div className="state-block empty">{text}</div>
}

export function ErrorState({ message, onRetry }) {
  return (
    <div className="state-block error">
      <span>{message || '加载失败'}</span>
      {onRetry && <button className="btn btn-sm" onClick={onRetry}>重试</button>}
    </div>
  )
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          className={`tab ${value === tab.id ? 'active' : ''}`}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  )
}

export function Table({ columns, rows, loading, emptyText, rowKey = (_, index) => index }) {
  if (loading) return <Loading />
  if (!rows || rows.length === 0) return <Empty text={emptyText} />
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>{columns.map((col) => <th key={col.key}>{col.title}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={rowKey(row, index)}>
              {columns.map((col) => (
                <td key={col.key}>
                  {col.render ? col.render(row, index) : (row[col.key] ?? '—')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function Pagination({ page, limit, total, onChange }) {
  const pages = Math.max(1, Math.ceil((total || 0) / (limit || 20)))
  return (
    <div className="pagination">
      <span>共 {total ?? 0} 条 · 第 {page}/{pages} 页</span>
      <div className="pagination-btns">
        <button className="btn btn-sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>上一页</button>
        <button className="btn btn-sm" disabled={page >= pages} onClick={() => onChange(page + 1)}>下一页</button>
      </div>
    </div>
  )
}

export function Modal({ title, children, onClose, footer, width = 620 }) {
  return (
    <div className="modal-mask" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="modal" style={{ maxWidth: width }}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  )
}

export function Field({ label, children, hint }) {
  return (
    <label className="form-field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  )
}

export function formatDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleString('zh-CN', { hour12: false })
}

// 状态标签映射（草稿=未发布的关卡）
export function statusTag(value) {
  const map = {
    active: ['green', '启用'], enabled: ['green', '启用'], published: ['green', '已发布'], draft: ['gray', '草稿'],
    approved: ['green', '已通过'], unused: ['blue', '未使用'], pending: ['orange', '待审批'],
    disabled: ['gray', '禁用'], banned: ['red', '已封禁'], revoked: ['red', '已撤销'],
    redeemed: ['gray', '已核销'], rejected: ['red', '已驳回'],
  }
  const [tone, label] = map[value] || ['gray', value ?? '—']
  return <span className={`tag tag-${tone}`}>{label}</span>
}
