import React, { useState } from 'react'
import api from '../api.js'

export default function Login({ onLogin }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function submit(event) {
    event.preventDefault()
    if (!username.trim() || !password) {
      setError('请输入用户名和密码')
      return
    }
    setLoading(true)
    setError('')
    try {
      const result = await api.auth.login({ username: username.trim(), password })
      await onLogin(result)
    } catch (err) {
      setError(err.message || '登录失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="login-page">
      <div className="login-panel">
        <div className="login-brand">
          <div className="login-logo">F</div>
          <div>
            <h1>Farm 管理后台</h1>
            <p>农场游戏运营与配置中心</p>
          </div>
        </div>
        <form onSubmit={submit}>
          <label className="field-label">用户名</label>
          <input
            className="input"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="请输入用户名"
            autoComplete="username"
            autoFocus
          />
          <label className="field-label">密码</label>
          <input
            className="input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="请输入密码"
            autoComplete="current-password"
          />
          {error && <div className="form-error">{error}</div>}
          <button className="btn btn-primary btn-block" disabled={loading}>
            {loading ? '登录中…' : '登录'}
          </button>
        </form>
        <p className="login-foot">Farm Admin Console · v1</p>
      </div>
    </div>
  )
}
