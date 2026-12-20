import React, { useCallback, useState } from 'react'
import api from '../api.js'
import { Card, ErrorState, Field, Loading, PageHeader } from './ui.jsx'

export default function PlayerLogin({ notify }) {
  const [playerId, setPlayerId] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const handleLogin = useCallback(async () => {
    if (!playerId.trim()) { notify('请输入玩家ID', 'error'); return }
    setLoading(true)
    setError('')
    try {
      await api.player.profile(playerId.trim())
      localStorage.setItem('farm_player_id', playerId.trim())
      window.location.href = '/player/account'
    } catch (err) {
      setError(err.message || '登录失败，请检查玩家ID')
      notify(err.message || '登录失败', 'error')
    } finally {
      setLoading(false)
    }
  }, [playerId, notify])

  return (
    <>
      <PageHeader title="玩家账号登录" description="输入玩家ID登录，管理您的账号信息与存档" />
      {loading ? <Loading /> : error ? <ErrorState message={error} onRetry={() => {}} /> : (
        <Card title="玩家登录">
          <div className="inline-fields" style={{ marginBottom: 16 }}>
            <Field label="玩家ID (Player ID)">
              <input className="input" value={playerId} onChange={(e) => setPlayerId(e.target.value)} placeholder="例如：10086" />
            </Field>
            <button className="btn btn-primary" onClick={handleLogin} disabled={!playerId.trim() || loading}>登录</button>
          </div>
          <div style={{ fontSize: 13, color: '#666', marginTop: 8 }}>
            <p>• 玩家ID即游戏内设备ID，首次启动游戏时自动生成</p>
            <p>• 登录后可查看存档、修改进度、申请账号注销、导出个人数据</p>
          </div>
        </Card>
      )}
    </>
  )
}
