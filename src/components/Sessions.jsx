import React, { useCallback, useEffect, useState } from 'react'
import api from '../api.js'
import { Card, Empty, ErrorState, Field, Loading, Modal, PageHeader, Table, formatDate } from './ui.jsx'

export default function Sessions({ notify }) {
  const [groups, setGroups] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [kicking, setKicking] = useState(false)
  const [confirmTarget, setConfirmTarget] = useState(null) // { type: 'token'|'user', id, username }

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await api.sessions.list()
      const arr = Array.isArray(data) ? data : (data?.items || [])
      setGroups(arr)
    } catch (err) {
      setError(err.message)
      setGroups(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  async function kickToken(token, username) {
    setConfirmTarget({ type: 'token', id: token, username })
  }

  async function kickUserAll(userId, username) {
    setConfirmTarget({ type: 'user', id: userId, username })
  }

  async function confirm() {
    if (!confirmTarget) return
    setKicking(true)
    try {
      if (confirmTarget.type === 'token') {
        await api.sessions.kick(confirmTarget.id)
        notify(`已踢出会话（${confirmTarget.username}）`)
      } else {
        const result = await api.sessions.kickByUser(confirmTarget.id)
        notify(`已踢出 ${confirmTarget.username} 的 ${result.kicked || 0} 个会话`)
      }
      setConfirmTarget(null)
      await load()
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setKicking(false)
    }
  }

  const columns = [
    { key: 'username', title: '账号', render: (row) => row.username },
    { key: 'role', title: '角色', render: (row) => row.role },
    { key: 'disabled', title: '状态', render: (row) => row.disabled ? '已禁用' : '正常' },
    { key: 'sessionCount', title: '会话数', render: (row) => row.sessions.length },
    { key: 'actions', title: '操作', render: (row) => (
      <div className="cell-actions">
        <button className="btn btn-sm" onClick={() => kickUserAll(row.userId, row.username)}>踢出全部会话</button>
      </div>
    ) },
  ]

  const sessionColumns = [
    { key: 'token', title: 'Token', render: (row) => `${row.token.slice(0, 8)}...${row.token.slice(-8)}` },
    { key: 'createdAt', title: '创建时间', render: (row) => formatDate(row.createdAt) },
    { key: 'expiresAt', title: '过期时间', render: (row) => formatDate(row.expiresAt) },
    { key: 'actions', title: '操作', render: (row, group) => (
      <button className="btn btn-sm btn-danger" onClick={() => kickToken(row.token, group.username)}>踢出</button>
    ) },
  ]

  return (
    <>
      <PageHeader
        title="会话管理"
        description="查看并踢出所有账号的活跃会话（仅超级管理员可用）"
      />
      {loading ? <Loading /> : error ? <ErrorState message={error} onRetry={load} /> : (
        <>
          {groups && groups.length === 0 && <Empty text="暂无活跃会话" />}
          {groups && groups.length > 0 && (
            <>
              <Table
                columns={columns}
                rows={groups}
                emptyText="暂无活跃会话"
                rowKey={(row) => row.userId}
              />
              {groups.map((group) => (
                <Card key={group.userId} title={`${group.username}（${group.role}）的会话`}>
                  <Table
                    columns={sessionColumns}
                    rows={group.sessions}
                    emptyText="暂无会话"
                    rowKey={(row) => row.token}
                  />
                </Card>
              ))}
            </>
          )}
        </>
      )}
      {confirmTarget && (
        <Modal
          title={confirmTarget.type === 'token' ? '确认踢出会话' : '确认踢出全部会话'}
          onClose={() => setConfirmTarget(null)}
          footer={<>
            <button className="btn" onClick={() => setConfirmTarget(null)}>取消</button>
            <button className="btn btn-primary" disabled={kicking} onClick={confirm}>确认</button>
          </>}
        >
          {confirmTarget.type === 'token'
            ? `确定要踢出「${confirmTarget.username}」的这个会话吗？`
            : `确定要踢出「${confirmTarget.username}」的全部活跃会话吗？该账号下的所有设备将被强制下线。`}
        </Modal>
      )}
    </>
  )
}
