const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000'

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

export function readSessionCache(key, maxAgeMs = 5 * 60 * 1000) {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || !parsed.ts) return null
    if (Date.now() - parsed.ts > maxAgeMs) return null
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

function qs(params) {
  const search = new URLSearchParams()
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, String(value))
    }
  })
  const str = search.toString()
  return str ? `?${str}` : ''
}

export const api = {
  getHealth: () => request('/api/health'),

  // POS
  getProducts: (params = {}) => request(`/api/pos/products${qs(params)}`),
  getPosMeta: (params = {}) => request(`/api/pos/meta${qs(params)}`),
  submitBill: (payload) =>
    request('/api/pos/bill', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Real-Time Stream Analytics
  getStreamDashboard: () => request('/api/stream/dashboard'),
  getStreamBills: (params = {}) => request(`/api/stream/bills${qs(params)}`),
  getStreamBillDetail: (billId) => request(`/api/stream/bills/${encodeURIComponent(billId)}`),

  // Batch Warehouse Analytics
  getBatchDashboard: (params = {}) => request(`/api/batch/dashboard${qs(params)}`),
  getInventory: (params = {}) => request(`/api/batch/inventory${qs(params)}`),
  getSalesHistory: (params = {}) => request(`/api/batch/sales-history${qs(params)}`),

  // Pipeline Control (Step Functions)
  getPipelineStatus: (params = {}) => request(`/api/pipeline/status${qs(params)}`),
  startPipeline: (note) =>
    request('/api/pipeline/start', {
      method: 'POST',
      body: JSON.stringify({ note: note || 'Manual run from NovaMart Store Console' }),
    }),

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
