import React, { useState } from 'react'

const MENU = [
  { id: 'dashboard', label: '概览', icon: '▦', roles: ['admin', 'planner', 'support', 'ops'] },
  { id: 'missions', label: '关卡配置', icon: '⚙', roles: ['admin', 'planner'] },
  { id: 'players', label: '玩家管理', icon: '☺', roles: ['admin', 'support'] },
  { id: 'multiplayer', label: '多人联机', icon: '◈', roles: ['admin', 'ops'] },
  { id: 'player-errors', label: '玩家报错', icon: '⚠', roles: ['admin', 'support', 'ops'] },
  { id: 'analytics', label: '数据看板', icon: '▤', roles: ['admin', 'planner', 'support', 'ops'] },
  { id: 'cdkeys', label: 'CDKEY', icon: '◇', roles: ['admin', 'support', 'ops'] },
  { id: 'content', label: '活动公告', icon: '✦', roles: ['admin', 'ops'] },
  { id: 'access', label: '权限审计', icon: '♙', roles: ['admin', 'ops'] },
  { id: 'settings', label: '系统设置', icon: '⚑', roles: ['admin', 'ops'] },
  { id: 'tables', label: '数值表', icon: '☰', roles: ['admin', 'ops'] },
  { id: 'lottery', label: '幸运转盘', icon: '☄', roles: ['admin', 'ops'] },
  {
    id: 'superadmin',
    label: '超级管理',
    icon: '👑',
    roles: ['superadmin'],
    children: [
      { id: 'system', label: '系统运维', icon: '⌘', roles: ['superadmin'] },
      { id: 'roles', label: '自定义角色', icon: '♙', roles: ['superadmin'] },
      { id: 'super-sessions', label: '会话强制下线', icon: '⌘', roles: ['superadmin'] },
      { id: 'security', label: '安全审计', icon: '⚠', roles: ['superadmin'] },
    ],
  },
  {
    id: 'superdata',
    label: '数据与运营',
    icon: '📊',
    roles: ['superadmin'],
    children: [
      { id: 'data', label: '数据管理', icon: '☰', roles: ['superadmin'] },
      { id: 'ops-super', label: '超级运营', icon: '✦', roles: ['superadmin'] },
    ],
  },
  {
    id: 'superclient',
    label: '客户端管理',
    icon: '📦',
    roles: ['superadmin'],
    children: [
      { id: 'client-update', label: '客户端热更新', icon: '📦', roles: ['superadmin'] },
    ],
  },
]

const TITLES = {}
function collectTitles(items) {
  items.forEach((item) => {
    if (item.label) TITLES[item.id] = item.label
    if (item.children) collectTitles(item.children)
  })
}
collectTitles(MENU)

export function visibleMenus(role) {
  function filter(items) {
    return items
      .filter((item) => item.roles.includes(role))
      .map((item) => {
        if (item.children) {
          const filteredChildren = filter(item.children)
          if (filteredChildren.length === 0) return null
          return { ...item, children: filteredChildren }
        }
        return item
      })
      .filter(Boolean)
  }
  return filter(MENU)
}

export default function Layout({ user, page, onNavigate, onLogout, onOpenProfile, children }) {
  const role = user?.role || ''
  const menus = visibleMenus(role)
  const [expanded, setExpanded] = useState(new Set())
  const title = TITLES[page] || '概览'

  const isExpanded = (id) => expanded.has(id)
  const toggleExpand = (id) => {
    const next = new Set(expanded)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setExpanded(next)
  }
  const isActive = (item) => {
    if (item.id === page) return true
    if (item.children) return item.children.some((c) => c.id === page)
    return false
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <span className="brand-mark">F</span>
          <div>
            <strong>Farm Admin</strong>
            <small>管理控制台</small>
          </div>
        </div>
        <nav className="sidebar-nav">
          <div className="nav-group-title">工作台</div>
          {menus.map((item) =>
            item.children ? (
              <div key={item.id} className="nav-group">
                <button
                  className={`nav-item nav-parent ${isExpanded(item.id) ? 'expanded' : ''} ${isActive(item) ? ' active' : ''}`}
                  onClick={() => toggleExpand(item.id)}
                >
                  <span className="nav-icon">{item.icon}</span>
                  <span>{item.label}</span>
                  <span className="nav-arrow">{isExpanded(item.id) ? '▲' : '▼'}</span>
                </button>
                {isExpanded(item.id) && (
                  <div className="nav-submenu">
                    {item.children.map((child) => (
                      <button
                        key={child.id}
                        className={`nav-item nav-child ${page === child.id ? 'active' : ''}`}
                        onClick={() => onNavigate(child.id)}
                      >
                        <span className="nav-icon">{child.icon}</span>
                        <span>{child.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <button
                key={item.id}
                className={`nav-item ${page === item.id ? 'active' : ''}`}
                onClick={() => onNavigate(item.id)}
              >
                <span className="nav-icon">{item.icon}</span>
                <span>{item.label}</span>
              </button>
            )
          )}
        </nav>
        <div className="sidebar-foot">v1.0 · 内部系统</div>
      </aside>
      <div className="main-column">
        <header className="topbar">
          <div className="topbar-left">
            <span className="crumb-root">Farm</span>
            <span className="crumb-sep">/</span>
            <strong>{title}</strong>
          </div>
          <div className="topbar-right">
            <button className="user-chip" onClick={onOpenProfile}>
              <span className="avatar">{user?.username || '?'.slice(0, 1).toUpperCase()}</span>
              <span className="user-name">{user?.username || '未登录'}</span>
              <span className="role-tag">{role}</span>
            </button>
            <button className="btn btn-ghost btn-sm" onClick={onLogout}>退出登录</button>
          </div>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  )
}
