import React, { useCallback, useEffect, useState } from 'react'
import api from '../api.js'
import { Card, Empty, ErrorState, Loading, Modal, PageHeader, Tabs, Table, Field, formatDate, statusTag } from './ui.jsx'
import { EMPTY_FORM, fieldLabel, formToXml, xmlToForm } from './MissionXml.jsx'

const SECTION_LABELS = {
  target: '基础目标', star: '星级与奖励', tip: '多语言提示', farm: '农场',
  factory: '工厂', shop: '商店', city: '城市',
}

function clone(value) {
  return structuredClone(value)
}

function ScalarInput({ value, onChange }) {
  if (typeof value === 'boolean') {
    return (
      <label className="check-label">
        <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
        是
      </label>
    )
  }
  if (typeof value === 'number') {
    return <input className="input" type="number" value={value} onChange={(e) => onChange(Number(e.target.value))} />
  }
  return <input className="input" value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
}

function ObjectFields({ object, onChange, fields }) {
  return (
    <div className="form-grid">
      {(fields || Object.keys(object || {})).filter((key) => {
        const value = object?.[key]
        return value === null || !['object'].includes(typeof value)
      }).map((key) => (
        <Field key={key} label={fieldLabel(key)}>
          <ScalarInput value={object[key]} onChange={(value) => onChange(key, value)} />
        </Field>
      ))}
    </div>
  )
}

function ArrayEditor({ label, items, onChange, template }) {
  const safe = Array.isArray(items) ? items : []
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
        <strong style={{ fontSize: 13 }}>{label}</strong>
        <button className="btn btn-sm" onClick={() => onChange([...safe, clone(template)])}>+ 添加</button>
      </div>
      {safe.length === 0 && <div className="field-hint">暂无条目</div>}
      {safe.map((item, index) => (
        <div className="array-item" key={index}>
          <div className="array-item-head">
            <span>第 {index + 1} 项</span>
            <button
              className="btn btn-sm btn-danger"
              onClick={() => onChange(safe.filter((_, i) => i !== index))}
            >删除</button>
          </div>
          {item && typeof item === 'object' ? (
            <ObjectFields object={item} onChange={(key, value) => {
              onChange(safe.map((row, i) => i === index ? { ...row, [key]: value } : row))
            }} />
          ) : (
            <ScalarInput value={item} onChange={(value) => onChange(safe.map((row, i) => i === index ? value : row))} />
          )}
        </div>
      ))}
    </div>
  )
}

function FormEditor({ form, onChange }) {
  const patch = (section, key, value) => onChange({ ...form, [section]: { ...form[section], [key]: value } })
  const renderSection = (section) => {
    const value = form[section] || {}
    return (
      <div className="form-section" key={section}>
        <h4>{SECTION_LABELS[section] || section}</h4>
        <ObjectFields
          object={value}
          onChange={(key, next) => patch(section, key, next)}
          fields={Object.keys(value).filter((key) => !Array.isArray(value[key]) && typeof value[key] !== 'object')}
        />
        {Object.keys(value).filter((key) => Array.isArray(value[key]) || (value[key] && typeof value[key] === 'object')).map((key) => {
          if (Array.isArray(value[key])) {
            const template = key === 'reward' || key === 'buildingsOpen' ? 0 : {}
            return <ArrayEditor key={key} label={fieldLabel(key)} items={value[key]} template={template} onChange={(next) => patch(section, key, next)} />
          }
          return (
            <div className="form-section" key={key} style={{ marginBottom: 8 }}>
              <h4>{fieldLabel(key)}</h4>
              <ObjectFields object={value[key]} onChange={(field, next) => patch(section, key, { ...value[key], [field]: next })} />
            </div>
          )
        })}
      </div>
    )
  }
  return <>{Object.keys(SECTION_LABELS).map(renderSection)}</>
}

export default function Missions({ notify }) {
  const [list, setList] = useState(null)
  const [listError, setListError] = useState('')
  const [selected, setSelected] = useState(null)
  const [detail, setDetail] = useState(null)
  const [loading, setLoading] = useState(false)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [tab, setTab] = useState('form')
  const [form, setForm] = useState(null)
  const [xml, setXml] = useState('')
  const [note, setNote] = useState('')
  const [validation, setValidation] = useState(null)
  const [busy, setBusy] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [importData, setImportData] = useState({ level: '', xml: '', note: '' })
  const [versions, setVersions] = useState([])

  const loadList = useCallback(async () => {
    setLoading(true)
    setListError('')
    try {
      const data = await api.get('/missions')
      setList(Array.isArray(data) ? data : [])
    } catch (err) {
      setListError(err.message)
      setList(null)
    } finally {
      setLoading(false)
    }
  }, [])

  const loadDetail = useCallback(async (level) => {
    setDetailLoading(true)
    setDetailError('')
    try {
      const data = await api.get(`/missions/${encodeURIComponent(level)}`)
      setDetail(data)
      setForm(data?.form ? clone(data.form) : clone(EMPTY_FORM))
      setXml(data?.xml || '')
      setVersions(Array.isArray(data?.versions) ? data.versions : [])
      setValidation(null)
    } catch (err) {
      setDetailError(err.message)
      setDetail(null)
    } finally {
      setDetailLoading(false)
    }
  }, [])

  useEffect(() => { loadList() }, [loadList])

  function chooseLevel(level) {
    setSelected(level)
    setTab('form')
    loadDetail(level)
  }

  function switchTab(next) {
    if (next === tab) return
    if (next === 'form') {
      try {
        setForm(xmlToForm(xml))
        setTab('form')
      } catch (err) {
        notify(err.message, 'error')
      }
    } else {
      setXml(formToXml(form))
      setTab('xml')
    }
  }

  async function save() {
    const payload = { xml: tab === 'xml' ? xml : formToXml(form), form, note }
    setBusy(true)
    try {
      await api.put(`/missions/${encodeURIComponent(selected)}`, payload)
      notify('保存成功，已生成新版本')
      setNote('')
      await Promise.all([loadDetail(selected), loadList()])
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function validate() {
    setBusy(true)
    setValidation(null)
    try {
      const result = await api.post(`/missions/${encodeURIComponent(selected)}/validate`, {
        xml: tab === 'xml' ? xml : formToXml(form),
      })
      setValidation(result || { ok: true, errors: [] })
      notify('校验完成')
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function versionAction(action, body) {
    setBusy(true)
    try {
      await api.post(`/missions/${encodeURIComponent(selected)}/${action}`, body)
      notify(action === 'rollback' ? '回滚成功' : action === 'publish' ? '已提交发布审批' : '操作成功')
      await Promise.all([loadDetail(selected), loadList()])
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function importMission() {
    if (!importData.level || !importData.xml) {
      notify('请填写关卡号和 XML', 'error')
      return
    }
    setBusy(true)
    try {
      await api.post('/missions/import', importData)
      notify('导入成功')
      setImportOpen(false)
      setImportData({ level: '', xml: '', note: '' })
      await loadList()
      chooseLevel(importData.level)
    } catch (err) {
      notify(err.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const versionColumns = [
    { key: 'id', title: '版本 ID', render: (row) => <code>{row.id}</code> },
    { key: 'author', title: '作者' },
    { key: 'note', title: '备注' },
    { key: 'createdAt', title: '时间', render: (row) => formatDate(row.createdAt) },
    { key: 'published', title: '状态', render: (row) => statusTag(row.published ? 'published' : 'pending') },
    {
      key: 'actions', title: '操作', render: (row) => (
        <div className="cell-actions">
          <button className="btn btn-sm" disabled={busy} onClick={() => versionAction('rollback', { versionId: row.id })}>回滚</button>
          <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => versionAction('publish', { versionId: row.id })}>发布</button>
        </div>
      ),
    },
  ]

  return (
    <>
      <PageHeader
        title="关卡配置"
        description="可视化编辑关卡 XML 配置、版本管理与发布"
        actions={<button className="btn btn-primary" onClick={() => setImportOpen(true)}>导入 XML</button>}
      />
      <div className="mission-layout">
        <Card title="关卡列表" className="mission-list" extra={<button className="icon-btn" onClick={loadList} title="刷新">↻</button>}>
          {loading ? <Loading /> : listError ? <ErrorState message={listError} onRetry={loadList} /> : (
            (list || []).length === 0 ? <Empty text="暂无关卡" /> : list.map((item) => (
              <button
                key={item.level}
                className={`mission-list-item ${selected === item.level ? 'active' : ''}`}
                onClick={() => chooseLevel(item.level)}
              >
                <strong>关卡 {item.level} {statusTag(item.published ? 'published' : 'pending')}</strong>
                <small>{item.fileName || '—'} · 目标 {item.targetMoney ?? '—'} · 更新 {formatDate(item.updatedAt)}</small>
              </button>
            ))
          )}
        </Card>

        <div>
          {!selected ? <Card><Empty text="请从左侧选择一个关卡" /></Card> : detailLoading ? <Card><Loading text="加载关卡配置…" /></Card> : detailError ? <Card><ErrorState message={detailError} onRetry={() => loadDetail(selected)} /></Card> : (
            <Card title={`关卡 ${selected} 配置`} extra={<span className="field-hint">{detail?.fileName}</span>}>
              <Tabs
                tabs={[{ id: 'form', label: '可视化表单' }, { id: 'xml', label: '原始 XML' }]}
                value={tab}
                onChange={switchTab}
              />
              {tab === 'form' ? (
                form ? <FormEditor form={form} onChange={setForm} /> : <Empty text="暂无表单数据" />
              ) : (
                <textarea className="textarea xml-editor" value={xml} onChange={(e) => setXml(e.target.value)} spellCheck={false} />
              )}
              {validation && (
                validation.ok || validation === true
                  ? <div className="validation-ok">✓ 校验通过</div>
                  : <div className="validation-errors">{(validation.errors || []).map((msg, i) => <div key={i}>· {msg}</div>)}</div>
              )}
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '16px 0' }}>
                <input className="input" style={{ maxWidth: 320 }} value={note} onChange={(e) => setNote(e.target.value)} placeholder="版本备注（可选）" />
                <button className="btn btn-primary" disabled={busy} onClick={save}>保存草稿</button>
                <button className="btn" disabled={busy} onClick={validate}>校验 XML</button>
              </div>
              <Card title="版本历史">
                <Table columns={versionColumns} rows={versions} loading={detailLoading} emptyText="暂无版本记录" />
              </Card>
            </Card>
          )}
        </div>
      </div>

      {importOpen && (
        <Modal
          title="导入关卡 XML"
          onClose={() => setImportOpen(false)}
          footer={<>
            <button className="btn" onClick={() => setImportOpen(false)}>取消</button>
            <button className="btn btn-primary" disabled={busy} onClick={importMission}>导入</button>
          </>}
        >
          <Field label="关卡号"><input className="input" type="number" value={importData.level} onChange={(e) => setImportData({ ...importData, level: e.target.value })} /></Field>
          <Field label="XML 内容"><textarea className="textarea xml-editor" style={{ minHeight: 260 }} value={importData.xml} onChange={(e) => setImportData({ ...importData, xml: e.target.value })} /></Field>
          <Field label="备注"><input className="input" value={importData.note} onChange={(e) => setImportData({ ...importData, note: e.target.value })} /></Field>
        </Modal>
      )}
    </>
  )
}
