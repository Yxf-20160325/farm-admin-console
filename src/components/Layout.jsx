import React from 'react'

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
    { id: 'system', label: '系统运维', icon: '⌘', roles: ['superadmin'] },
    { id: 'roles', label: '自定义角色', icon: '♙', roles: ['superadmin'] },
    { id: 'super-sessions', label: '会话强制下线', icon: '⌘', roles: ['superadmin'] },
    { id: 'data', label: '数据管理', icon: '☰', roles: ['superadmin'] },
    { id: 'ops-super', label: '超级运营', icon: '✦', roles: ['superadmin'] },
    { id: 'security', label: '安全审计', icon: '⚠', roles: ['superadmin'] },
    { id: 'client-update', label: '客户端热更新', icon: '📦', roles: ['superadmin'] },
]

const TITLES = Object.fromEntries(MENU.map((item) => [item.id, item.label]))

export function visibleMenus(role) {
  // 超级管理员可见全部菜单
  if (role === 'superadmin') return MENU
  return MENU.filter((item) => item.roles.includes(role))
}

export default function Layout({ user, page, onNavigate, onLogout, onOpenProfile, children }) {
  const role = user?.role || ''
  const menus = visibleMenus(role)
  const title = TITLES[page] || '概览'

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
          {menus.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${page === item.id ? 'active' : ''}`}
              onClick={() => onNavigate(item.id)}
            >
              <span className="nav-icon">{item.icon}</span>
              <span>{item.label}</span>
            </button>
          ))}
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
              <span className="avatar">{(user?.username || '?').slice(0, 1).toUpperCase()}</span>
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
