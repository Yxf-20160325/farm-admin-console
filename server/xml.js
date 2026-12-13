// 轻量 XML DOM 解析 / 序列化，零依赖。
// 设计目标：解析 DataMission*.xml 成 {tag, attrs, children, text} 树，
// 表单只修改它展示的字段，其余未知节点/属性在序列化时原样保留。

// ---------- 解析 ----------
export function parseXML(source) {
  let s = String(source).replace(/^\uFEFF/, '');
  let i = 0;
  const root = { tag: '#document', attrs: {}, children: [], text: '' };
  const stack = [root];

  const skipWS = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  const readName = () => {
    let n = '';
    while (i < s.length && !/[\s/>=]/.test(s[i])) n += s[i++];
    return n;
  };
  const readQuoted = () => {
    const q = s[i++];
    let v = '';
    while (i < s.length && s[i] !== q) v += s[i++];
    i++; // closing quote
    return decodeEntities(v);
  };

  while (i < s.length) {
    if (s[i] !== '<') {
      // text node
      let t = '';
      while (i < s.length && s[i] !== '<') t += s[i++];
      const parent = stack[stack.length - 1];
      if (t.trim()) parent.text += t;
      else if (t) parent.text += t;
      continue;
    }
    if (s.startsWith('<!--', i)) {
      const end = s.indexOf('-->', i + 4);
      i = end < 0 ? s.length : end + 3;
      continue;
    }
    if (s.startsWith('<?', i)) {
      const end = s.indexOf('?>', i + 2);
      i = end < 0 ? s.length : end + 2;
      continue;
    }
    if (s.startsWith('<![CDATA[', i)) {
      const end = s.indexOf(']]>', i + 9);
      const content = s.slice(i + 9, end < 0 ? s.length : end);
      stack[stack.length - 1].text += content;
      i = end < 0 ? s.length : end + 3;
      continue;
    }
    if (s.startsWith('</', i)) {
      i += 2;
      readName();
      const gt = s.indexOf('>', i);
      i = gt < 0 ? s.length : gt + 1;
      if (stack.length > 1) stack.pop();
      continue;
    }
    // opening tag
    i++; // <
    const tag = readName();
    const node = { tag, attrs: {}, children: [], text: '' };
    skipWS();
    while (i < s.length && s[i] !== '>' && s[i] !== '/') {
      const name = readName();
      skipWS();
      if (s[i] === '=') {
        i++;
        skipWS();
        if (s[i] === '"' || s[i] === "'") node.attrs[name] = readQuoted();
      } else {
        node.attrs[name] = '';
      }
      skipWS();
    }
    // 先挂到父节点，再决定是否压栈（顺序不能反，否则会挂到自己身上）
    stack[stack.length - 1].children.push(node);
    if (s[i] === '/') { i++; if (s[i] === '>') i++; }
    else if (s[i] === '>') { i++; stack.push(node); }
  }
  return root.children.find(n => n.tag === 'Missions') || root.children[0] || null;
}

function decodeEntities(v) {
  return String(v)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
    .replace(/&amp;/g, '&');
}
function encodeEntities(v) {
  return String(v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

// ---------- 序列化 ----------
export function serializeXML(node, indent = 0) {
  if (!node) return '';
  if (node.tag === '#text') return encodeEntities(node.text);
  const pad = '  '.repeat(indent);
  const attrs = Object.entries(node.attrs || {})
    .map(([k, v]) => ` ${k}="${encodeEntities(v)}"`).join('');
  const kids = (node.children || []).filter(c => c && c.tag);
  const text = (node.text || '').trim();
  if (!kids.length && !text) return `${pad}<${node.tag}${attrs}/>`;
  if (!kids.length && text) return `${pad}<${node.tag}${attrs}>${encodeEntities(text)}</${node.tag}>`;
  const inner = kids.map(c => serializeXML(c, indent + 1)).join('\n');
  return `${pad}<${node.tag}${attrs}>${text ? encodeEntities(text) : ''}\n${inner}\n${pad}</${node.tag}>`;
}

// ---------- 辅助 ----------
function child(root, tag) { return (root?.children || []).find(n => n.tag === tag); }
function children(root, tag) { return (root?.children || []).filter(n => n.tag === tag); }
function num(node, name, def = 0) {
  if (!node) return def;
  const v = node.attrs?.[name];
  if (v == null || v === '') return def;
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}
function bool(node, name, def = false) {
  if (!node) return def;
  const v = node.attrs?.[name];
  if (v == null) return def;
  return v === 'true' || v === '1';
}
function setAttr(node, name, value, def = null) {
  if (!node) return;
  if (value == null || value === '' || value === def) delete node.attrs[name];
  else node.attrs[name] = String(value);
}
function ensureChild(root, tag) {
  let n = child(root, tag);
  if (!n) { n = { tag, attrs: {}, children: [], text: '' }; root.children.push(n); }
  return n;
}
function arr(v) { return Array.isArray(v) ? v : []; }

// ---------- XML -> form ----------
export function xmlToForm(xml) {
  const root = parseXML(xml);
  if (!root) throw new Error('无法解析 XML：未找到 Missions 根节点');
  const target = child(root, 'Target');
  const star = child(root, 'Star');
  const tip = child(root, 'Tip');
  const farm = child(root, 'Farm');
  const factory = child(root, 'Factory');
  const shop = child(root, 'Shop');
  const city = child(root, 'City');

  const rewardRaw = star?.attrs?.reward || '';
  const reward = rewardRaw.split('-').map(x => parseInt(x, 10) || 0);
  while (reward.length < 3) reward.push(0);

  return {
    level: num(root, 'level', 0),
    target: {
      startMoney: num(target, 'startMoney'),
      targetMoney: num(target, 'targetMoney'),
      maxTime: num(target, 'timeMission'),
      maxCustomer: num(target, 'maxCustomer', 100),
      targetCustomerRate: num(target, 'targetCustomerRate'),
      startScene: num(target, 'startScreen', 1),
    },
    star: {
      twoStar: num(star, 'twoStar'),
      threeStar: num(star, 'threeStar'),
      reward: reward.slice(0, 3),
    },
    tip: {
      vi: tip?.attrs?.text || '',
      en: tip?.attrs?.text1 || '',
      cn: tip?.attrs?.text1 || '',
    },
    farm: {
      isCanSick: bool(farm, 'fail', true),
      fields: children(farm, 'Field').map(n => ({
        id: num(n, 'id'), startNumber: num(n, 'startNumber'), currentNumber: num(n, 'currentNumber'),
        maxLevel: num(n, 'maxLevel'), startLevel: num(n, 'startLevel'), currentLevel: num(n, 'currentLevel'),
        targetNumber: num(n, 'targetNumber'), targetLevel: num(n, 'targetLevel'),
        targetHarvest: num(n, 'targethaverst'),
      })),
      breeds: children(farm, 'Seed').map(n => ({
        id: num(n, 'id'), targetPlant: num(n, 'targetPlant'), targetNumber: num(n, 'targetNumber'),
      })),
    },
    factory: {
      countPosition: num(factory, 'countPosition'),
      isCanBreak: bool(factory, 'fail', true),
      machines: children(factory, 'Machine').map(n => ({
        id: num(n, 'id'), startNumber: num(n, 'startNumber'), maxLevel: num(n, 'maxLevel'),
        startLevel: num(n, 'startLevel'), currentLevel: num(n, 'currentLevel'),
        targetNumber: num(n, 'targetNumber'), targetLevel: num(n, 'targetLevel'),
      })),
      positionUnlock: {
        positionUnLockBegin: num(factory, 'targetPosition'),
        currentNumber: num(factory, 'targetPosition'),
        targetPositionUnlock: num(factory, 'targetPosition'),
      },
    },
    shop: {
      targetSells: num(shop, 'targetSells'),
      targetItem: num(shop, 'targetItem'),
      products: children(shop, 'Product').map(n => ({
        id: num(n, 'id'), startNumber: num(n, 'startNumber'),
        currentNumber: num(n, 'numberRequest'),
        targetSell: num(n, 'targetSell'), targetProduction: num(n, 'targetProduction'),
      })),
    },
    city: {
      buildingsOpen: children(city, 'Building').map(n => num(n, 'id')),
      targetNumberLoterry: num(city, 'targetItem'),
      isCanSick: bool(city, 'fail', true),
      training: {
        targetNumber: num(city, 'targetNumber'),
        targetLevel: num(city, 'targetLevel'),
      },
    },
  };
}

// ---------- form -> XML（保留式写回） ----------
export function formToXml(xml, form) {
  const root = parseXML(xml);
  if (!root) throw new Error('无法解析 XML');
  const f = form || {};

  // Target
  const t = ensureChild(root, 'Target');
  const tf = f.target || {};
  setAttr(t, 'startMoney', tf.startMoney);
  setAttr(t, 'targetMoney', tf.targetMoney);
  setAttr(t, 'timeMission', tf.maxTime);
  setAttr(t, 'maxCustomer', tf.maxCustomer, 100);
  setAttr(t, 'targetCustomerRate', tf.targetCustomerRate);
  setAttr(t, 'startScreen', tf.startScene, 1);

  // Star
  const st = ensureChild(root, 'Star');
  const sf = f.star || {};
  setAttr(st, 'twoStar', sf.twoStar);
  setAttr(st, 'threeStar', sf.threeStar);
  if (Array.isArray(sf.reward)) setAttr(st, 'reward', sf.reward.join('-'));

  // Tip
  if (f.tip && (f.tip.vi || f.tip.en || f.tip.cn)) {
    const tp = ensureChild(root, 'Tip');
    setAttr(tp, 'text', f.tip.vi);
    setAttr(tp, 'text1', f.tip.en || f.tip.cn);
  }

  // Farm
  const farm = child(root, 'Farm');
  const ff = f.farm || {};
  if (farm) {
    setAttr(farm, 'fail', ff.isCanSick ? 'true' : 'false');
    const fields = children(farm, 'Field');
    arr(ff.fields).forEach((v, idx) => {
      const n = fields[idx]; if (!n) return;
      setAttr(n, 'startNumber', v.startNumber); setAttr(n, 'currentNumber', v.currentNumber);
      setAttr(n, 'maxLevel', v.maxLevel); setAttr(n, 'startLevel', v.startLevel);
      setAttr(n, 'currentLevel', v.currentLevel); setAttr(n, 'targetNumber', v.targetNumber);
      setAttr(n, 'targetLevel', v.targetLevel); setAttr(n, 'targethaverst', v.targetHarvest);
    });
    const breeds = children(farm, 'Seed');
    arr(ff.breeds).forEach((v, idx) => {
      const n = breeds[idx]; if (!n) return;
      setAttr(n, 'targetPlant', v.targetPlant); setAttr(n, 'targetNumber', v.targetNumber);
    });
  }

  // Factory
  const fac = child(root, 'Factory');
  const fact = f.factory || {};
  if (fac) {
    setAttr(fac, 'countPosition', fact.countPosition);
    setAttr(fac, 'fail', fact.isCanBreak ? 'true' : 'false');
    arr(fact.machines).forEach((v, idx) => {
      const n = children(fac, 'Machine')[idx]; if (!n) return;
      setAttr(n, 'startNumber', v.startNumber); setAttr(n, 'maxLevel', v.maxLevel);
      setAttr(n, 'startLevel', v.startLevel); setAttr(n, 'currentLevel', v.currentLevel);
      setAttr(n, 'targetNumber', v.targetNumber); setAttr(n, 'targetLevel', v.targetLevel);
    });
    if (fact.positionUnlock) {
      setAttr(fac, 'targetPosition', fact.positionUnlock.positionUnLockBegin);
    }
  }

  // Shop
  const sh = child(root, 'Shop');
  const shf = f.shop || {};
  if (sh) {
    setAttr(sh, 'targetSells', shf.targetSells);
    setAttr(sh, 'targetItem', shf.targetItem);
    arr(shf.products).forEach((v, idx) => {
      const n = children(sh, 'Product')[idx]; if (!n) return;
      setAttr(n, 'startNumber', v.startNumber); setAttr(n, 'numberRequest', v.currentNumber);
      setAttr(n, 'targetSell', v.targetSell); setAttr(n, 'targetProduction', v.targetProduction);
    });
  }

  // City
  const city = child(root, 'City');
  const cf = f.city || {};
  if (city) {
    setAttr(city, 'fail', cf.isCanSick ? 'true' : 'false');
    setAttr(city, 'targetItem', cf.targetNumberLoterry);
    setAttr(city, 'targetNumber', cf.training?.targetNumber);
    setAttr(city, 'targetLevel', cf.training?.targetLevel);
  }

  return '<?xml version="1.0" encoding="UTF-8"?>\n' + serializeXML(root) + '\n';
}

// ---------- 校验 ----------
export function validateXML(xml) {
  const errors = [];
  let root;
  try { root = parseXML(xml); } catch (e) { return { ok: false, errors: ['XML 解析失败：' + e.message] }; }
  if (!root) errors.push('缺少 Missions 根节点');
  if (!child(root, 'Target')) errors.push('缺少 Target 节点');
  const t = child(root, 'Target');
  if (t && !t.attrs.startMoney) errors.push('Target 缺少 startMoney 属性');
  const st = child(root, 'Star');
  if (st && (!st.attrs.twoStar || !st.attrs.threeStar)) errors.push('Star 需要 twoStar/threeStar');
  return { ok: errors.length === 0, errors };
}
