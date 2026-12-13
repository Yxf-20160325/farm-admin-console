import crypto from 'node:crypto';

// ---------- 响应包装 ----------
export function ok(res, data, status = 200) {
  return res.status(status).json({ ok: true, data });
}
export function fail(res, error, status = 400) {
  return res.status(status).json({ ok: false, error: String(error) });
}

// ---------- 密码哈希（scrypt + 随机盐） ----------
export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
export function verifyPassword(password, stored) {
  try {
    const [salt, hash] = String(stored).split(':');
    const calc = crypto.scryptSync(String(password), salt, 64).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(calc, 'hex'), Buffer.from(hash, 'hex'));
  } catch {
    return false;
  }
}

// ---------- token ----------
export function newToken() {
  return crypto.randomBytes(32).toString('hex');
}

// ---------- 时间 ----------
export function now() {
  return new Date().toISOString();
}
export function today() {
  return now().slice(0, 10);
}

// ---------- JSON 安全解析 ----------
export function jsonParse(str, fallback = null) {
  try { return JSON.parse(str); } catch { return fallback; }
}
export function jsonStringify(obj) {
  return JSON.stringify(obj == null ? null : obj);
}

// ---------- CSV ----------
export function toCSV(rows, columns) {
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [];
  if (columns) lines.push(columns.map(c => esc(c.label ?? c.key)).join(','));
  for (const r of rows) {
    if (columns) lines.push(columns.map(c => esc(r[c.key])).join(','));
    else lines.push(Object.values(r).map(esc).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

// ---------- 随机码 ----------
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function randomCode(len = 12) {
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

// ---------- 分页 ----------
export function paginate(query) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(500, Math.max(1, parseInt(query.limit, 10) || 20));
  return { page, limit, offset: (page - 1) * limit };
}
