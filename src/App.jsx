import React, { useCallback, useEffect, useMemo, useState } from 'react'
import api, { configureApi, clearToken, getToken, setToken } from './api.js'
import Layout, { visibleMenus } from './components/Layout.jsx'
import Login from './components/Login.jsx'
import ToastHost, { useToasts } from './components/Toast.jsx'
import { Field, Modal } from './components/ui.jsx'
import Dashboard from './components/Dashboard.jsx'
import Missions from './components/Missions.jsx'
import Players from './components/Players.jsx'
import Multiplayer from './components/Multiplayer.jsx'
import PlayerErrors from './components/PlayerErrors.jsx'
import Analytics from './components/Analytics.jsx'
import Cdkeys from './components/Cdkeys.jsx'
import ContentAdmin from './components/ContentAdmin.jsx'
import Access from './components/Access.jsx'
import Settings from './components/Settings.jsx'
import Tables from './components/Tables.jsx'
import LotteryPool from './components/LotteryPool.jsx'
import System from './components/System.jsx'
import RoleManager from './components/RoleManager.jsx'
import SuperSessions from './components/SuperSessions.jsx'
import DataManager from './components/DataManager.jsx'
import Operations from './components/Operations.jsx'
import Security from './components/Security.jsx'
import ClientUpdate from './components/ClientUpdate.jsx'

export default function App() {
  const { toasts, push, dismiss } = useToasts()
  const [user, setUser] = useState(null)
  const [booting, setBooting] = useState(true)
  const [page, setPage] = useState('dashboard')
  const [mustChange, setMustChange] = useState(false)
  const [changeForm, setChangeForm] = useState({ oldPassword: '', newPassword: '', confirmPassword: '' })
  const [changing, setChanging] = useState(false)

  const notify = useCallback((message, type = 'success') => push(message, type), [push])

  useEffect(() => {
    configureApi({
      onError: (message) => push(message, 'error'),
      onUnauthorized: () => { setUser(null); setMustChange(false) },
    })
  }, [push])

  const loadMe = useCallback(async () => {
    try {
      return await api.auth.me()
    } catch (err) {
      push(err.message, 'error')
      return null
    }
  }, [push])

  useEffect(() => {
    let cancelled = false
    async function boot() {
      if (!getToken()) {
        setBooting(false)
        return
      }
      const me = await loadMe()
      if (!cancelled) {
        if (me) setUser(me)
        else clearToken()
        setBooting(false)
      }
    }
    boot()
    return () => { cancelled = true }
  }, [loadMe])

  async function handleLogin(result) {
    if (result?.token) setToken(result.token)
    const me = await loadMe()
    if (!me) return
    setUser(me)
    if (result?.mustChangePassword) setMustChange(true)
    const menus = visibleMenus(me.role)
    if (!menus.some((item) => item.id === page)) setPage('dashboard')
  }

  async function handleLogout() {
    try { await api.auth.logout() } catch { /* 忽略退出请求错误 */ }
    clearToken()
    setUser(null)
    setMustChange(false)
    setPage('dashboard')
  }

  async function submitPassword() {
    if (!changeForm.oldPassword || !changeForm.newPassword) {
      notify('请填写旧密码和新密码', 'error')
      return
    }
    if (changeForm.newPassword !== changeForm.confirmPassword) {
      notify('两次输入的新密码不一致', 'error')
      return
    }
    setChanging(true)
    try {
      await api.auth.changePassword(changeForm.oldPassword, changeForm.newPassword)
      notify('密码修改成功')
      setMustChange(false)
      setChangeForm({ oldPassword: '', newPassword: '', confirmPassword: '' })
      await loadMe()
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setChanging(false)
    }
  }

  const pages = useMemo(() => ({
    dashboard: <Dashboard />,
    missions: <Missions notify={notify} />,
    players: <Players notify={notify} />,
    multiplayer: <Multiplayer notify={notify} />,
    'player-errors': <PlayerErrors />,
    analytics: <Analytics />,
    cdkeys: <Cdkeys notify={notify} />,
    content: <ContentAdmin notify={notify} />,
    access: <Access notify={notify} user={user} />,
    settings: <Settings notify={notify} />,
    tables: <Tables notify={notify} />,
    lottery: <LotteryPool notify={notify} />,
    system: <System notify={notify} />,
    roles: <RoleManager notify={notify} />,
    'super-sessions': <SuperSessions notify={notify} />,
    data: <DataManager notify={notify} />,
    'ops-super': <Operations notify={notify} />,
    security: <Security notify={notify} />,
    'client-update': <ClientUpdate notify={notify} />,
  }), [notify, user])

  if (booting) {
    return <div className="state-block" style={{ minHeight: '100vh' }}><span className="spinner" /><span>正在加载…</span></div>
  }

  if (!user) return <Login onLogin={handleLogin} />

  return (
    <>
      <Layout
        user={user}
        page={page}
        onNavigate={setPage}
        onLogout={handleLogout}
        onOpenProfile={() => setMustChange(true)}
      >
        {pages[page] || <Dashboard />}
      </Layout>
      {mustChange && (
        <Modal
          title="修改密码"
          onClose={() => setMustChange(false)}
          footer={<>
            <button className="btn" onClick={() => setMustChange(false)}>稍后再说</button>
            <button className="btn btn-primary" disabled={changing} onClick={submitPassword}>确认修改</button>
          </>}
        >
          <Field label="旧密码"><input className="input" type="password" value={changeForm.oldPassword} onChange={(e) => setChangeForm({ ...changeForm, oldPassword: e.target.value })} /></Field>
          <Field label="新密码"><input className="input" type="password" value={changeForm.newPassword} onChange={(e) => setChangeForm({ ...changeForm, newPassword: e.target.value })} /></Field>
          <Field label="确认新密码"><input className="input" type="password" value={changeForm.confirmPassword} onChange={(e) => setChangeForm({ ...changeForm, confirmPassword: e.target.value })} /></Field>
        </Modal>
      )}
      <ToastHost toasts={toasts} dismiss={dismiss} />
    </>
  )
}
