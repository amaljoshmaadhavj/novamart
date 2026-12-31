const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000'
const CACHE_PREFIX = 'novamart_api_cache:'
const DEFAULT_SESSION_TTL_MS = 24 * 60 * 60 * 1000

// In-flight GET request deduplication so React StrictMode double-mounts never send duplicate Redshift queries.
const inflightGetRequests = new Map()

async function request(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase()
  const url = `${API_BASE}${path}`

  if (method === 'GET' && !options.signal) {
    const existing = inflightGetRequests.get(url)
    if (existing) {
      return existing
    }
  }

  const exec = (async () => {
    const res = await fetch(url, {
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      ...options,
    })

    let data = null
    const text = await res.text()
    if (text) {
      try {
        data = JSON.parse(text)
      } catch {
        data = { detail: text }
      }
    }

    if (!res.ok) {
      const message = data?.detail || data?.message || `Request failed (${res.status})`
      const err = new Error(message)
      err.status = res.status
      err.service = data?.service
      err.code = data?.code
      throw err
    }
    return data
  })()

  if (method === 'GET' && !options.signal) {
    inflightGetRequests.set(url, exec)
    exec.finally(() => {
      inflightGetRequests.delete(url)
    })
  }

  return exec
}

export function readSessionCache(key, maxAgeMs = DEFAULT_SESSION_TTL_MS) {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || !parsed.ts) return null
    if (maxAgeMs > 0 && Date.now() - parsed.ts > maxAgeMs) return null
    return parsed.data ?? null
  } catch {
    return null
  }
}

export function writeSessionCache(key, data) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ ts: Date.now(), data }))
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function clearSessionCacheByPrefix(pathPrefix = '') {
  try {
    const fullPrefix = `${CACHE_PREFIX}${pathPrefix}`
    const keysToRemove = []
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const key = sessionStorage.key(i)
      if (key && key.startsWith(fullPrefix)) {
        keysToRemove.push(key)
      }
    }
    keysToRemove.forEach((k) => sessionStorage.removeItem(k))
  } catch {
    // Ignore storage errors
  }
}

function qs(params) {
  const search = new URLSearchParams()
  const entries = Object.entries(params || {})
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .sort(([a], [b]) => a.localeCompare(b))
  entries.forEach(([key, value]) => {
    search.set(key, String(value))
  })
  const str = search.toString()
  return str ? `?${str}` : ''
}

function buildCacheKey(basePath, params = {}) {
  const clean = { ...(params || {}) }
  delete clean.refresh
  return `${CACHE_PREFIX}${basePath}${qs(clean)}`
}

export function peekCachedGet(basePath, params = {}) {
  return readSessionCache(buildCacheKey(basePath, params), DEFAULT_SESSION_TTL_MS)
}

async function cachedGet(basePath, params = {}) {
  const cleanParams = { ...(params || {}) }
  const isRefresh = cleanParams.refresh === true || cleanParams.refresh === 'true'
  delete cleanParams.refresh

  const cacheKey = `${CACHE_PREFIX}${basePath}${qs(cleanParams)}`
  if (!isRefresh) {
    const cached = readSessionCache(cacheKey, DEFAULT_SESSION_TTL_MS)
    if (cached !== null) {
      return cached
    }
  }

  const reqParams = isRefresh ? { ...cleanParams, refresh: 'true' } : cleanParams
  const data = await request(`${basePath}${qs(reqParams)}`)
  writeSessionCache(cacheKey, data)
  return data
}

export const api = {
  getHealth: () => request('/api/health'),

  // POS
  peekProducts: (params = {}) => peekCachedGet('/api/pos/products', params),
  getProducts: (params = {}) => cachedGet('/api/pos/products', params),
  peekPosMeta: (params = {}) => peekCachedGet('/api/pos/meta', params),
  getPosMeta: (params = {}) => cachedGet('/api/pos/meta', params),
  submitBill: (payload) =>
    request('/api/pos/bill', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Real-Time Stream Analytics
  peekStreamDashboard: () => peekCachedGet('/api/stream/dashboard'),
  getStreamDashboard: (params = {}) => cachedGet('/api/stream/dashboard', params),
  peekStreamBills: (params = {}) => peekCachedGet('/api/stream/bills', params),
  getStreamBills: (params = {}) => cachedGet('/api/stream/bills', params),
  getStreamBillDetail: (billId) =>
    cachedGet(`/api/stream/bills/${encodeURIComponent(billId)}`),

  // Batch Warehouse Analytics
  peekBatchDashboard: () => peekCachedGet('/api/batch/dashboard'),
  getBatchDashboard: (params = {}) => cachedGet('/api/batch/dashboard', params),
  peekInventory: (params = {}) => peekCachedGet('/api/batch/inventory', params),
  getInventory: (params = {}) => cachedGet('/api/batch/inventory', params),
  peekSalesHistory: (params = {}) => peekCachedGet('/api/batch/sales-history', params),
  getSalesHistory: (params = {}) => cachedGet('/api/batch/sales-history', params),

  // Pipeline Control (Step Functions)
  peekPipelineStatus: (params = {}) => peekCachedGet('/api/pipeline/status', params),
  getPipelineStatus: (params = {}) => cachedGet('/api/pipeline/status', params),
  startPipeline: async (note) => {
    const res = await request('/api/pipeline/start', {
      method: 'POST',
      body: JSON.stringify({ note: note || 'Manual run from NovaMart Store Console' }),
    })
    clearSessionCacheByPrefix('/api/pipeline/status')
    return res
  },
  stopPipeline: async (executionArn) => {
    const res = await request('/api/pipeline/stop', {
      method: 'POST',
      body: JSON.stringify({ execution_arn: executionArn }),
    })
    clearSessionCacheByPrefix('/api/pipeline/status')
    return res
  },

  // AI Analytics Chat
  sendChat: (question, mode = 'all') =>
    request('/api/chat', {
      method: 'POST',
      body: JSON.stringify({ question, mode }),
    }),
}

export function formatINR(value, decimals = 2) {
  const num = Number(value ?? 0)
  if (Number.isNaN(num)) return '₹0.00'
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(num)
}

export function formatNumber(value) {
  const num = Number(value ?? 0)
  if (Number.isNaN(num)) return '0'
  return new Intl.NumberFormat('en-IN').format(num)
}

export function formatDateTime(value) {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function formatShortTime(value) {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function exportToCSV(filename, rows, columns) {
  if (!rows || rows.length === 0) return
  const cols = columns && columns.length ? columns : Object.keys(rows[0])
  const escapeCell = (val) => {
    const str = val === null || val === undefined ? '' : String(val)
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`
    }
    return str
  }
  const header = cols.map(escapeCell).join(',')
  const body = rows.map((row) => cols.map((c) => escapeCell(row[c])).join(',')).join('\n')
  const blob = new Blob([`${header}\n${body}`], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.setAttribute('download', filename)
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}
