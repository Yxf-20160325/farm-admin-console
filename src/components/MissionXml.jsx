const FORM_FIELDS = {
  target: ['startMoney', 'targetMoney', 'maxTime', 'maxCustomer', 'targetCustomerRate', 'startScene'],
  star: ['twoStar', 'threeStar'],
  tip: ['vi', 'en', 'cn'],
  farm: ['isCanSick'],
  factory: ['countPosition'],
  city: ['targetNumberLoterry', 'isCanSick'],
}

const ARRAY_FIELDS = {
  'star.reward': 'value',
  'farm.fields': 'field',
  'farm.breeds': 'breed',
  'factory.machines': 'machine',
  'shop.products': 'product',
  'city.buildingsOpen': 'building',
}

const FIELD_NAMES = {
  startMoney: '起始金币', targetMoney: '目标金币', maxTime: '最大时长',
  maxCustomer: '最大顾客数', targetCustomerRate: '目标顾客率', startScene: '起始场景',
  twoStar: '二星条件', threeStar: '三星条件',
  vi: '越南语提示', en: '英文提示', cn: '中文提示',
  fields: '农田', breeds: '养殖', isCanSick: '可生病',
  countPosition: '工位数', machines: '机器',
  positionUnLockBegin: '起始解锁位置', currentNumber: '当前数量', targetPositionUnlock: '目标解锁位置', isCanBreak: '可损坏',
  products: '商品', startNumber: '起始数量', currentLevel: '当前等级', targetSell: '目标售出', targetProduction: '目标产量',
  buildingsOpen: '开放建筑', targetNumberLoterry: '彩票目标数', training: '训练', targetNumber: '目标数量', targetLevel: '目标等级',
  id: 'ID', idBreed: '品种 ID', maxLevel: '最大等级', startLevel: '起始等级', value: '数值',
}

const PLACEHOLDER_FORM = {
  target: { startMoney: 0, targetMoney: 0, maxTime: 0, maxCustomer: 0, targetCustomerRate: 0, startScene: 0 },
  star: { twoStar: 0, threeStar: 0, reward: [] },
  tip: { vi: '', en: '', cn: '' },
  farm: { fields: [], breeds: [], isCanSick: false },
  factory: {
    countPosition: 0, machines: [],
    positionUnlock: { positionUnLockBegin: 0, currentNumber: 0, targetPositionUnlock: 0, isCanBreak: false },
  },
  shop: { products: [] },
  city: { buildingsOpen: [], targetNumberLoterry: 0, isCanSick: false, training: { targetNumber: 0, targetLevel: 0 } },
}

export const EMPTY_FORM = PLACEHOLDER_FORM
export function fieldLabel(key) {
  return FIELD_NAMES[key] || key
}

function isNumeric(value) {
  return value !== '' && value !== null && value !== undefined && !Number.isNaN(Number(value))
}

function coerceNumeric(value, original) {
  if (original === true || original === false) return value === 'true'
  if (typeof original === 'number' || isNumeric(value)) return Number(value)
  return value
}

function nodeValue(node, original) {
  const text = node?.textContent?.trim() ?? ''
  const attrs = node?.attributes || []
  if (attrs.length) {
    const result = {}
    attrs.forEach((attr) => { result[attr.name] = coerceNumeric(attr.value) })
    if (text) result.value = coerceNumeric(text)
    return result
  }
  return coerceNumeric(text, original)
}

function childByName(parent, name) {
  return Array.from(parent?.children || []).find((child) => child.tagName === name)
}

export function xmlToForm(xml) {
  if (!xml || typeof xml !== 'string') return structuredClone(PLACEHOLDER_FORM)
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.querySelector('parsererror')) throw new Error('XML 解析失败，请检查语法')
  const root = doc.documentElement
  const form = structuredClone(PLACEHOLDER_FORM)
  const source = root.tagName === 'form' ? root : childByName(root, 'form') || root

  for (const [section, keys] of Object.entries(FORM_FIELDS)) {
    const sectionNode = childByName(source, section)
    if (!sectionNode) continue
    for (const key of keys) {
      const node = childByName(sectionNode, key)
      if (node) form[section][key] = nodeValue(node, form[section][key])
    }
  }

  const factory = childByName(source, 'factory')
  if (factory) {
    const unlock = childByName(factory, 'positionUnlock')
    if (unlock) {
      for (const key of Object.keys(form.factory.positionUnlock)) {
        const node = childByName(unlock, key)
        if (node) form.factory.positionUnlock[key] = nodeValue(node, form.factory.positionUnlock[key])
      }
    }
  }
  const city = childByName(source, 'city')
  if (city) {
    const training = childByName(city, 'training')
    if (training) {
      for (const key of Object.keys(form.city.training)) {
        const node = childByName(training, key)
        if (node) form.city.training[key] = nodeValue(node, form.city.training[key])
      }
    }
  }

  for (const [path, tag] of Object.entries(ARRAY_FIELDS)) {
    const [section, key] = path.split('.')
    const parent = childByName(source, section)
    if (!parent) continue
    const nodes = Array.from(parent.children).filter((child) => child.tagName === tag)
    if (!nodes.length) continue
    const sample = form[section]?.[key]
    form[section][key] = nodes.map((node) => {
      const base = Array.isArray(sample) && sample[0] && typeof sample[0] === 'object'
        ? structuredClone(sample[0])
        : {}
      const value = nodeValue(node, base)
      return typeof value === 'object' && !Array.isArray(value) ? { ...base, ...value } : value
    })
  }

  return form
}

function scalarTag(tag, value) {
  if (value === true || value === false) return `<${tag}>${value}</${tag}>`
  return `<${tag}>${escapeXml(value ?? '')}</${tag}>`
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

function renderObject(obj, indent) {
  const pad = '  '.repeat(indent)
  return Object.entries(obj || {}).map(([key, value]) => {
    if (Array.isArray(value)) {
      const tag = ARRAY_FIELDS[key] || 'item'
      return value.map((item) => {
        if (item && typeof item === 'object') {
          return `${pad}<${tag}>\n${renderObject(item, indent + 1)}${'  '.repeat(indent)}</${tag}>`
        }
        return `${pad}<${tag}>${escapeXml(item)}</${tag}>`
      }).join('\n')
    }
    if (value && typeof value === 'object') {
      return `${pad}<${key}>\n${renderObject(value, indent + 1)}${pad}</${key}>`
    }
    return scalarTag(key, value)
  }).join('\n')
}

export function formToXml(form) {
  const clean = form && typeof form === 'object' ? form : PLACEHOLDER_FORM
  return `<?xml version="1.0" encoding="UTF-8"?>\n<form>\n${renderObject(clean, 1)}\n</form>`
}
