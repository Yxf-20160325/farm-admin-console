import React, { useCallback, useEffect, useState } from 'react'
import api from '../api.js'
import { Card, Empty, ErrorState, Field, Loading, PageHeader, Table, formatDate, statusTag } from './ui.jsx'

export default function PlayerAccount({ notify }) {
  const [playerId, setPlayerId] = useState(localStorage.getItem('farm_player_id') || '')
  const [profile, setProfile] = useState(null)
  const [saves, setSaves] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [feedback, setFeedback] = useState({ type: '', content: '', contact: '' })
  const [feedbackSending, setFeedbackSending] = useState(false)

  const load = useCallback(async () => {
    if (!playerId) return
    setLoading(true)
    setError('')
    try {
      const [p, s] = await Promise.all([api.player.profile(playerId), api.player.saves(playerId)])
      setProfile(p)
      setSaves(Array.isArray(s) ? s : (s?.items || []))
    } catch (err) {
      setError(err.message || '加载失败')
      notify(err.message || '加载失败', 'error')
    } finally {
      setLoading(false)
    }
  }, [playerId, notify])

  useEffect(() => { load() }, [load, notify])

  const handleRestore = useCallback(async (saveId) => {
    setRestoring(saveId)
    try {
      const res = await api.player.restore(playerId, saveId)
      notify(`存档已恢复：关卡${res.mission}，钻石${res.diamond}，心${res.heart}，金币${res.coin}`, 'success')
      await load()
    } catch (err) {
      notify(err.message || '恢复失败', 'error')
    } finally {
      setRestoring(null)
    }
  }, [playerId, notify, load])

  const [restoring, setRestoring] = useState(null)

  const handleDelete = useCallback(async () => {
    if (!window.confirm('确定要申请注销账号吗？注销后账号将被封禁，数据将在保留期后清理，此操作不可撤销。')) return
    setDeleting(true)
    try {
      await api.player.del(playerId, '用户申请注销')
      notify('账号注销申请已提交', 'success')
      localStorage.removeItem('farm_player_id')
      window.location.href = '/player/login'
    } catch (err) {
      notify(err.message || '注销失败', 'error')
    } finally {
      setDeleting(false)
    }
  }, [playerId, notify])

  const handleExport = useCallback(async () => {
    setExporting(true)
    try {
      await api.player.export(playerId)
      notify('个人数据已导出，请查看浏览器下载', 'success')
    } catch (err) {
      notify(err.message || '导出失败', 'error')
    } finally {
      setExporting(false)
    }
  }, [playerId, notify])

  const handleFeedback = useCallback(async () => {
    if (!feedback.content.trim()) { notify('请填写反馈内容', 'error'); return }
    setFeedbackSending(true)
    try {
      await api.player.feedback(playerId, feedback.type, feedback.content, feedback.contact)
      notify('反馈已提交', 'success')
      setFeedback({ type: '', content: '', contact: '' })
    } catch (err) {
      notify(err.message || '提交失败', 'error')
    } finally {
      setFeedbackSending(false)
    }
  }, [playerId, feedback, notify])

  if (!profile) return null

  return (
    <>
      <PageHeader
        title="玩家账号管理"
        description={`玩家ID：${profile.playerId} • 查看存档、修改进度、申请注销、导出数据`}
        actions={
          <button className="btn btn-ghost" onClick={() => { localStorage.removeItem('farm_player_id'); window.location.href = '/player/login' }}>退出登录</button>
        }
      />
      {loading ? <Loading /> : error ? <ErrorState message={error} onRetry={load} /> : (
        <>
          {/* 四：游戏进度与存档 */}
          <Card title="游戏进度与存档（四）">
            <div className="inline-fields" style={{ marginBottom: 16 }}>
              <Field label="玩家ID">{profile.playerId}</Field>
              <Field label="设备ID">{profile.deviceId}</Field>
              <Field label="平台">{profile.platform}</Field>
              <Field label="应用版本">{profile.appVersion}</Field>
              <Field label="当前关卡">{profile.mission}</Field>
              <Field label="钻石">{profile.diamond}</Field>
              <Field label="爱心">{profile.heart}</Field>
              <Field label="金币">{profile.coin}</Field>
              <Field label="状态">{profile.banned ? <span className="tag tag-red">已封禁</span> : <span className="tag tag-green">正常</span>}</Field>
              {profile.banReason && <Field label="封禁原因">{profile.banReason}</Field>}
              <Field label="创建时间">{formatDate(profile.createdAt)}</Field>
              <Field label="最后活跃">{formatDate(profile.lastSeen)}</Field>
            </div>
          </Card>

          <Card title="云端存档（四）">
            <div style={{ marginBottom: 12 }}>
              {saves.length === 0 ? (
                <div style={{ fontSize: 13, color: '#666' }}>暂无云端存档</div>
              ) : (
                <Table
                  columns={[
                    { key: 'saveId', title: '存档ID', render: (row) => row.saveId },
                    { key: 'mission', title: '关卡', render: (row) => row.mission },
                    { key: 'diamond', title: '钻石', render: (row) => row.diamond },
                    { key: 'heart', title: '爱心', render: (row) => row.heart },
                    { key: 'coin', title: '金币', render: (row) => row.coin },
                    { key: 'createdAt', title: '存档时间', render: (row) => formatDate(row.createdAt) },
                    { key: 'actions', title: '操作', render: (row) => (
                      <button className="btn btn-sm" disabled={restoring === row.saveId} onClick={() => handleRestore(row.saveId)}>
                        {restoring === row.saveId ? '恢复中…' : '恢复此存档'}
                      </button>
                    )},
                  ]}
                  rows={saves}
                  emptyText="暂无云端存档"
                />
              )}
            </div>
          </Card>

          {/* 六：账号注销与隐私 */}
          <Card title="账号注销与隐私（六）">
            <div style={{ marginBottom: 16 }}>
              <Field label="当前账号状态">
                {profile.banned ? (
                  <span className="tag tag-red">已封禁：{profile.banReason || '未知'}</span>
                ) : (
                  <span className="tag tag-green">正常使用中</span>
                )}
              </Field>
              <button
                className="btn btn-danger"
                disabled={deleting || profile.banned}
                onClick={handleDelete}
              >
                {deleting ? '注销中…' : '申请注销账号'}
              </button>
              <span style={{ fontSize: 12, color: '#666', marginLeft: 12 }}>
                注销后账号将被封禁，数据将在保留期后清理，此操作不可撤销。
              </span>
            </div>
          </Card>

          <Card title="导出个人数据（六）">
            <div style={{ marginBottom: 12 }}>
              <p style={{ fontSize: 13, color: '#666', marginBottom: 8 }}>
                导出包含：玩家资料、存档记录、事件记录、错误日志、崩溃记录、快照记录、兑换记录。
              </p>
              <button className="btn btn-primary" disabled={exporting} onClick={handleExport}>
                {exporting ? '导出中…' : '下载个人数据JSON'}
              </button>
            </div>
          </Card>

          <Card title="提交反馈（六）">
            <div className="inline-fields" style={{ marginBottom: 12 }}>
              <Field label="反馈类型">
                <select className="select" value={feedback.type} onChange={(e) => setFeedback({ ...feedback, type: e.target.value })}>
                  <option value="">选择类型</option>
                  <option value="bug">Bug 反馈</option>
                  <option value="suggest">功能建议</option>
                  <option value="other">其他</option>
                </select>
              </Field>
            </div>
            <Field label="反馈内容">
              <textarea className="textarea" value={feedback.content} onChange={(e) => setFeedback({ ...feedback, content: e.target.value })} rows={4} placeholder="请描述您的问题或建议..." />
            </Field>
            <Field label="联系方式（可选）">
              <input className="input" value={feedback.contact} onChange={(e) => setFeedback({ ...feedback, contact: e.target.value })} placeholder="邮箱或联系方式" />
            </Field>
            <button className="btn btn-primary" disabled={feedbackSending || !feedback.content.trim() || !feedback.type} onClick={handleFeedback}>
              {feedbackSending ? '提交中…' : '提交反馈'}
            </button>
          </Card>
        </>
      )}
    </>
  )
}
