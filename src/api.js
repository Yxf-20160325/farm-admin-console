const TOKEN_KEY = 'farm_admin_token'

let handlers = {
  onError: () => {},
  onUnauthorized: () => {},
}

export function configureApi({ onError, onUnauthorized }) {
  if (typeof onError === 'function') handlers.onError = onError
  if (typeof onUnauthorized === 'function') handlers.onUnauthorized = onUnauthorized
}

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || ''
}

export function setToken(token) {
  localStorage.setItem(TOKEN_KEY, token || '')
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY)
}

function authHeaders(extra = {}) {
  const token = getToken()
  return {
    Accept: 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  }
}

function notifyError(message) {
  if (message) handlers.onError(message)
}

function handleUnauthorized() {
  clearToken()
  handlers.onUnauthorized()
}

function parseBody(text) {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

async function perform(path, options = {}, { raw = false, blob = false } = {}) {
  const { body, headers, ...rest } = options
  const isForm = body instanceof FormData
  const init = {
    ...rest,
    headers: authHeaders({
      ...(body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}),
      ...(headers || {}),
    }),
  }
  if (body !== undefined) {
    init.body = isForm || typeof body === 'string' ? body : JSON.stringify(body)
  }

  let response
  try {
    response = await fetch(`/api${path}`, init)
  } catch (err) {
    const message = '网络请求失败，请检查服务是否已启动'
    notifyError(message)
    throw new Error(message)
  }

  if (response.status === 401) {
    handleUnauthorized()
    const message = '登录已过期，请重新登录'
    notifyError(message)
    throw new Error(message)
  }

  const contentType = response.headers.get('content-type') || ''
  const text = await response.text()

  if (!response.ok) {
    const payload = parseBody(text)
    const message = (payload && typeof payload === 'object' && payload.error) || `请求失败（${response.status}）`
    notifyError(message)
    throw new Error(message)
  }

  if (blob) {
    return response.blob()
  }

  const payload = parseBody(text)
  if (payload && typeof payload === 'object' && Object.prototype.hasOwnProperty.call(payload, 'ok')) {
    if (!payload.ok && !raw) {
      const message = payload.error || '操作失败'
      notifyError(message)
      throw new Error(message)
    }
    return raw ? payload : payload.data
  }

  return payload
}

export const api = {
  request: (path, options) => perform(path, options),
  get: (path, options = {}) => perform(path, { ...options, method: 'GET' }),
  post: (path, body, options = {}) => perform(path, { ...options, method: 'POST', body }),
  put: (path, body, options = {}) => perform(path, { ...options, method: 'PUT', body }),
  del: (path, options = {}) => perform(path, { ...options, method: 'DELETE' }),
  postRaw: (path, body, options = {}) => perform(path, { ...options, method: 'POST', body }, { raw: true }),

  async download(path, filename, { method = 'GET', body } = {}) {
    const headers = authHeaders()
    const isForm = body instanceof FormData
    const init = {
      method,
      headers: {
        ...headers,
        ...(body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}),
      },
    }
    if (body !== undefined) {
      init.body = isForm || typeof body === 'string' ? body : JSON.stringify(body)
    }
    const response = await fetch(`/api${path}`, init)
    if (response.status === 401) {
      handleUnauthorized()
      const message = '登录已过期，请重新登录'
      notifyError(message)
      throw new Error(message)
    }
    if (!response.ok) {
      const payload = parseBody(await response.text())
      const message = (payload && typeof payload === 'object' && payload.error) || `导出失败（${response.status}）`
      notifyError(message)
      throw new Error(message)
    }
    const result = await response.blob()
    let finalName = filename
    const disposition = response.headers.get('content-disposition') || ''
    if (disposition) {
      const match = disposition.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i)
      if (match) finalName = decodeURIComponent(match[1])
    }
    const url = URL.createObjectURL(result)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = finalName || 'download'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  },

  auth: {
    login: ({ username, password }) => api.post('/auth/login', { username, password }),
    me: () => api.get('/auth/me'),
    changePassword: (oldPassword, newPassword) =>
      api.post('/auth/change-password', { oldPassword, newPassword }),
    logout: () => api.post('/auth/logout'),
  },

  multiplayer: {
    status: () => api.get('/multiplayer/status'),
    rooms: (q = '') => api.get(`/multiplayer/rooms?q=${encodeURIComponent(q)}`),
    room: (id) => api.get(`/multiplayer/rooms/${encodeURIComponent(id)}`),
    onlinePlayers: () => api.get('/multiplayer/online-players'),
    kick: (roomId, playerId, reason) => api.post('/multiplayer/kick', { roomId, playerId, reason }),
    dissolve: (roomId) => api.post('/multiplayer/dissolve', { roomId }),
    tables: {
      list: (type) => api.get(`/tables${type ? '?type=' + encodeURIComponent(type) : ''}`),
      upsert: ({ type, key, value }) => api.post('/tables', { type, key, value }),
      del: (type, key) => api.del(`/tables/${encodeURIComponent(type)}/${encodeURIComponent(key)}`),
    },
    lottery: {
      pool: () => api.get('/lottery/pool'),
      upsert: (body) => api.post('/lottery/pool', body),
      del: (itemId, itemType) => api.del(`/lottery/pool/${itemId}/${itemType}`),
    },
    sessions: {
      list: () => api.get('/sessions'),
      kick: (token) => api.del(`/sessions/${encodeURIComponent(token)}`),
      kickByUser: (userId) => api.del(`/sessions/user/${encodeURIComponent(userId)}`),
    },
  },
}

export default api
