import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react'
import { api, exportToCSV, formatDateTime, formatINR, formatNumber } from '../api'

const CURRENCY_COL_RE = /(total|amount|revenue|sales|gst|price|subtotal|tax|mrp|cogs|profit|discount_amount)/i
const PCT_COL_RE = /(_pct$|^discount_pct$|percent|percentage)/i
const DATE_COL_RE = /(bill_ts|created_at|updated_at|_ts$)/i
const DATE_KEY_COL_RE = /date_key$/i

function formatDateKey(val) {
  const digits = String(val ?? '').replace(/\D/g, '')
  if (digits.length !== 8) return String(val)
  const year = Number(digits.slice(0, 4))
  const month = Number(digits.slice(4, 6))
  const day = Number(digits.slice(6, 8))
  const d = new Date(year, month - 1, day)
  if (Number.isNaN(d.getTime()) || d.getMonth() !== month - 1 || d.getDate() !== day) {
    return String(val)
  }
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

function formatPercent(val) {
  const num = Number(val)
  if (Number.isNaN(num)) return String(val)
  const clean = Number.isInteger(num) ? String(num) : num.toFixed(2).replace(/\.?0+$/, '')
  return `${clean}%`
}

function isCurrencyCol(col) {
  return !PCT_COL_RE.test(col) && CURRENCY_COL_RE.test(col)
}

function formatCellValue(col, val) {
  if (val === null || val === undefined || val === '') return '—'
  if (DATE_KEY_COL_RE.test(col)) return formatDateKey(val)
  if (PCT_COL_RE.test(col)) return formatPercent(val)
  if (DATE_COL_RE.test(col)) return formatDateTime(val)
  if (isCurrencyCol(col) && !Number.isNaN(Number(val))) return formatINR(val)
  if (typeof val === 'number') return formatNumber(val)
  return String(val)
}

function PaymentModePill({ value }) {
  const raw = String(value || '').trim()
  const upper = raw.toUpperCase()
  if (!raw || upper === 'UNKNOWN' || upper === 'N/A' || upper === 'NULL') {
    return (
      <span className="inline-flex rounded-full bg-[#F3F4F6] border border-[#E5E7EB] px-2 py-0.5 text-[10px] font-semibold text-[#6B7280]">
        Other
      </span>
    )
  }
  if (upper === 'CASH') {
    return (
      <span className="inline-flex rounded-full bg-[#F0FDF4] border border-[#BBF7D0] px-2 py-0.5 text-[10px] font-bold text-[#15803D]">
        {upper}
      </span>
    )
  }
  if (upper.includes('CARD')) {
    return (
      <span className="inline-flex rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[10px] font-bold text-[#111827]">
        {upper}
      </span>
    )
  }
  return (
    <span className="inline-flex rounded-full bg-[#FFF7ED] border border-[#FED7AA] px-2 py-0.5 text-[10px] font-bold text-[#C2410C]">
      {upper}
    </span>
  )
}

export default function SalesHistory({ globalSearch = '', refreshTick, onRefreshingChange }) {
  const [source, setSource] = useState('batch')
  const [search, setSearch] = useState('')
  const [paymentMode, setPaymentMode] = useState('ALL')
  const [page, setPage] = useState(1)
  const pageSize = 25

  const effectiveSearch = search || globalSearch || ''
  const initialData = api.peekSalesHistory({
    source,
    search: effectiveSearch || undefined,
    payment_mode: paymentMode !== 'ALL' ? paymentMode : undefined,
    page: 1,
    page_size: pageSize,
  })

  const [data, setData] = useState(initialData)
  const [loading, setLoading] = useState(() => !initialData)
  const [error, setError] = useState('')

  const loadHistory = useCallback(
    async (forceRefresh = false) => {
      const params = {
        source,
        search: effectiveSearch || undefined,
        payment_mode: paymentMode !== 'ALL' ? paymentMode : undefined,
        page,
        page_size: pageSize,
      }
      const cached = api.peekSalesHistory(params)
      if (!forceRefresh && cached) {
        setData(cached)
        setLoading(false)
        setError('')
        return
      }
      if (!cached) setLoading(true)
      setError('')
      onRefreshingChange?.(true)
      try {
        const res = await api.getSalesHistory({
          ...params,
          ...(forceRefresh ? { refresh: 'true' } : {}),
        })
        setData(res)
      } catch (err) {
        setError(err.message || 'Failed to load order history.')
      } finally {
        setLoading(false)
        onRefreshingChange?.(false)
      }
    },
    [source, effectiveSearch, paymentMode, page, onRefreshingChange],
  )

  const lastRefreshTickRef = useRef(refreshTick)
  useEffect(() => {
    const isManualRefresh = refreshTick !== lastRefreshTickRef.current
    lastRefreshTickRef.current = refreshTick
    loadHistory(isManualRefresh)
  }, [loadHistory, refreshTick])

  useEffect(() => {
    setPage(1)
  }, [source, effectiveSearch, paymentMode])

  const columns = data?.columns || []
  const rows = data?.rows || []
  const total = data?.total || 0
  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-[#E5E7EB] bg-white shadow-card overflow-hidden">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[#E5E7EB]">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            {/* Source Toggle */}
            <div className="inline-flex rounded-xl border border-[#E5E7EB] bg-[#F5F6F8] p-0.5">
              <button
                type="button"
                onClick={() => setSource('batch')}
                className={`rounded-lg px-3 py-1.5 text-[12px] font-semibold transition-all ${
                  source === 'batch'
                    ? 'bg-white text-[#111827] shadow-sm'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                Historical Orders
              </button>
              <button
                type="button"
                onClick={() => setSource('stream')}
                className={`rounded-lg px-3 py-1.5 text-[12px] font-semibold transition-all ${
                  source === 'stream'
                    ? 'bg-[#F97316] text-white shadow-sm'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                Live Orders
              </button>
            </div>

            <div className="relative min-w-[200px] flex-1 max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search ID, date, mode..."
                className="w-full h-9 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] pl-9 pr-3 text-[12px] focus:outline-none focus:border-[#F97316] focus:bg-white"
              />
            </div>

            <select
              value={paymentMode}
              onChange={(e) => setPaymentMode(e.target.value)}
              className="h-9 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-3 text-[12px] font-medium text-[#111827] focus:outline-none focus:border-[#F97316]"
            >
              <option value="ALL">All Payments</option>
              <option value="UPI">UPI</option>
              <option value="CARD">Card</option>
              <option value="CASH">Cash</option>
            </select>

            {data?.table_used && (
              <span className="hidden xl:inline-flex rounded-full border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 py-1 font-mono text-[10px] text-[#6B7280]">
                novamart.{data.table_used}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => loadHistory(true)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-3 py-2 text-[12px] font-semibold text-[#111827] hover:bg-[#F5F6F8] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-[#F97316] ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              disabled={rows.length === 0}
              onClick={() => exportToCSV(`novamart_sales_${source}.csv`, rows, columns)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#111827] px-3 py-2 text-[12px] font-semibold text-white hover:bg-[#1F2937] disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        {error ? (
          <div className="p-8 text-center">
            <AlertCircle className="mx-auto h-9 w-9 text-[#EF4444]" />
            <p className="mt-2 text-xs font-semibold text-[#111827]">Could not load sales history</p>
            <p className="mt-1 text-xs text-[#6B7280]">{error}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px] divide-y divide-[#E5E7EB]">
              <thead className="bg-[#F9FAFB]">
                <tr>
                  {columns.length > 0 ? (
                    columns.map((col) => (
                      <th
                        key={col}
                        className={`px-4 py-2.5 font-semibold text-[#374151] whitespace-nowrap ${
                          isCurrencyCol(col) || PCT_COL_RE.test(col) ? 'text-right' : 'text-left'
                        }`}
                      >
                        {col.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase())}
                      </th>
                    ))
                  ) : (
                    <th className="px-4 py-2.5 text-left font-semibold text-[#374151]">Records</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F3F4F6]">
                {loading ? (
                  <tr>
                    <td
                      colSpan={Math.max(1, columns.length)}
                      className="px-4 py-12 text-center text-[#6B7280]"
                    >
                      <Loader2 className="mx-auto h-5 w-5 animate-spin text-[#F97316] mb-2" />
                      Querying Redshift Data API...
                    </td>
                  </tr>
                ) : !data?.table_present ? (
                  <tr>
                    <td colSpan={Math.max(1, columns.length)} className="px-4 py-12 text-center">
                      <Clock className="mx-auto h-9 w-9 text-[#D1D5DB] mb-2" />
                      <p className="text-xs font-bold text-[#111827]">
                        {source === 'batch'
                          ? 'Batch sales table not found'
                          : 'Live stream table not found'}
                      </p>
                      <p className="text-[11px] text-[#6B7280] mt-1">
                        {source === 'batch'
                          ? 'Switch to Live Stream to inspect recent POS bills or run the batch ETL pipeline.'
                          : 'Submit a bill from Point of Sale (POS) to populate live bills.'}
                      </p>
                    </td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={Math.max(1, columns.length)}
                      className="px-4 py-10 text-center text-[#6B7280]"
                    >
                      No sales history rows matched your current filters.
                    </td>
                  </tr>
                ) : (
                  rows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-[#FFF7ED]/40">
                      {columns.map((col) => {
                        const isCurrency = isCurrencyCol(col)
                        const isPct = PCT_COL_RE.test(col)
                        const isPayment = col.toLowerCase().includes('payment')
                        const isId = col.toLowerCase().endsWith('_id')
                        return (
                          <td
                            key={col}
                            className={`px-4 py-2.5 whitespace-nowrap tabular-nums ${
                              isCurrency || isPct ? 'text-right font-medium text-[#111827]' : 'text-[#374151]'
                            } ${isId ? 'font-mono font-semibold text-[#111827]' : ''}`}
                          >
                            {isPayment ? (
                              <PaymentModePill value={row[col]} />
                            ) : (
                              formatCellValue(col, row[col])
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-between px-4 py-3 border-t border-[#E5E7EB] bg-[#F9FAFB] text-[12px] text-[#6B7280]">
          <span className="tabular-nums">
            Total <strong className="text-[#111827]">{formatNumber(total)}</strong> rows • Page{' '}
            <strong className="text-[#111827]">{page}</strong> of {totalPages}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F3F4F6] disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F3F4F6] disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
