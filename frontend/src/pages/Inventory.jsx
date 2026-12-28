import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  Boxes,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react'
import { api, exportToCSV, formatINR, formatNumber } from '../api'

function StockStatusPill({ status }) {
  const s = String(status || '').toUpperCase()
  if (s === 'IN_STOCK') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#F0FDF4] border border-[#BBF7D0] px-2.5 py-0.5 text-[10px] font-bold text-[#16A34A]">
        <span className="h-1.5 w-1.5 rounded-full bg-[#16A34A]" />
        In Stock
      </span>
    )
  }
  if (s === 'LOW_STOCK') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF7ED] border border-[#FED7AA] px-2.5 py-0.5 text-[10px] font-bold text-[#F97316]">
        <span className="h-1.5 w-1.5 rounded-full bg-[#F97316]" />
        Low Stock
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-red-50 border border-red-200 px-2.5 py-0.5 text-[10px] font-bold text-[#EF4444]">
      <span className="h-1.5 w-1.5 rounded-full bg-[#EF4444]" />
      Out of Stock
    </span>
  )
}

export default function Inventory({ globalSearch = '', refreshTick, onRefreshingChange }) {
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [page, setPage] = useState(1)
  const pageSize = 25

  const effectiveSearch = search || globalSearch || ''
  const initialData = api.peekInventory({
    search: effectiveSearch || undefined,
    status: statusFilter !== 'ALL' ? statusFilter : undefined,
    page: 1,
    page_size: pageSize,
  })

  const [data, setData] = useState(initialData)
  const [loading, setLoading] = useState(() => !initialData)
  const [error, setError] = useState('')

  const loadInventory = useCallback(
    async (forceRefresh = false) => {
      const params = {
        search: effectiveSearch || undefined,
        status: statusFilter !== 'ALL' ? statusFilter : undefined,
        page,
        page_size: pageSize,
      }
      const cached = api.peekInventory(params)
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
        const res = await api.getInventory({
          ...params,
          ...(forceRefresh ? { refresh: 'true' } : {}),
        })
        setData(res)
      } catch (err) {
        setError(err.message || 'Failed to load inventory table.')
      } finally {
        setLoading(false)
        onRefreshingChange?.(false)
      }
    },
    [effectiveSearch, statusFilter, page, onRefreshingChange],
  )

  const lastRefreshTickRef = useRef(refreshTick)
  useEffect(() => {
    const isManualRefresh = refreshTick !== lastRefreshTickRef.current
    lastRefreshTickRef.current = refreshTick
    loadInventory(isManualRefresh)
  }, [loadInventory, refreshTick])

  useEffect(() => {
    setPage(1)
  }, [effectiveSearch, statusFilter])

  const items = data?.items || []
  const total = data?.total || 0
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const summary = data?.summary || { in_stock: 0, low_stock: 0, out_of_stock: 0 }

  return (
    <div className="space-y-4">
      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === 'IN_STOCK' ? 'ALL' : 'IN_STOCK')}
          className={`text-left rounded-2xl border bg-white p-4 shadow-card transition-all ${
            statusFilter === 'IN_STOCK' ? 'border-[#16A34A] ring-1 ring-[#16A34A]/20' : 'border-[#E5E7EB]'
          }`}
        >
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">In Stock</p>
          <p className="mt-1 text-[26px] font-extrabold text-[#16A34A] tabular-nums">
            {formatNumber(summary.in_stock)}
          </p>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === 'LOW_STOCK' ? 'ALL' : 'LOW_STOCK')}
          className={`text-left rounded-2xl border bg-white p-4 shadow-card transition-all ${
            statusFilter === 'LOW_STOCK' ? 'border-[#F97316] ring-1 ring-[#F97316]/20' : 'border-[#E5E7EB]'
          }`}
        >
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">Low Stock</p>
          <p className="mt-1 text-[26px] font-extrabold text-[#F97316] tabular-nums">
            {formatNumber(summary.low_stock)}
          </p>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === 'OUT_OF_STOCK' ? 'ALL' : 'OUT_OF_STOCK')}
          className={`text-left rounded-2xl border bg-white p-4 shadow-card transition-all ${
            statusFilter === 'OUT_OF_STOCK' ? 'border-[#EF4444] ring-1 ring-[#EF4444]/20' : 'border-[#E5E7EB]'
          }`}
        >
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">
            Out of Stock
          </p>
          <p className="mt-1 text-[26px] font-extrabold text-[#EF4444] tabular-nums">
            {formatNumber(summary.out_of_stock)}
          </p>
        </button>
      </div>

      {/* Main Table Card */}
      <div className="rounded-2xl border border-[#E5E7EB] bg-white shadow-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[#E5E7EB]">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <div className="relative min-w-[220px] flex-1 max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search SKU, product, brand, category..."
                className="w-full h-9 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] pl-9 pr-3 text-[12px] focus:outline-none focus:border-[#F97316] focus:bg-white"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-3 text-[12px] font-medium text-[#111827] focus:outline-none focus:border-[#F97316]"
            >
              <option value="ALL">All Statuses</option>
              <option value="IN_STOCK">In Stock</option>
              <option value="LOW_STOCK">Low Stock</option>
              <option value="OUT_OF_STOCK">Out of Stock</option>
            </select>

            {data?.table_used && (
              <span className="hidden md:inline-flex rounded-full border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 py-1 font-mono text-[10px] text-[#6B7280]">
                {data.table_used}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => loadInventory(true)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-3 py-2 text-[12px] font-semibold text-[#111827] hover:bg-[#F5F6F8] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-[#F97316] ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              disabled={items.length === 0}
              onClick={() => exportToCSV('novamart_inventory.csv', items)}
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
            <p className="mt-2 text-xs font-semibold text-[#111827]">Inventory query failed</p>
            <p className="mt-1 text-xs text-[#6B7280]">{error}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px] divide-y divide-[#E5E7EB]">
              <thead className="bg-[#F9FAFB]">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold text-[#374151]">SKU / Key</th>
                  <th className="px-4 py-2.5 text-left font-semibold text-[#374151]">Product</th>
                  <th className="px-4 py-2.5 text-left font-semibold text-[#374151]">Category</th>
                  <th className="px-4 py-2.5 text-left font-semibold text-[#374151]">Store</th>
                  <th className="px-4 py-2.5 text-right font-semibold text-[#374151]">MRP</th>
                  <th className="px-4 py-2.5 text-right font-semibold text-[#374151]">On Hand</th>
                  <th className="px-4 py-2.5 text-right font-semibold text-[#374151]">Reorder Level</th>
                  <th className="px-4 py-2.5 text-left font-semibold text-[#374151]">Status</th>
                  <th className="px-4 py-2.5 text-left font-semibold text-[#374151]">Snapshot</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F3F4F6]">
                {loading ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-12 text-center text-[#6B7280]">
                      <Loader2 className="mx-auto h-5 w-5 animate-spin text-[#F97316] mb-2" />
                      Loading warehouse inventory...
                    </td>
                  </tr>
                ) : !data?.table_present ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-12 text-center">
                      <Boxes className="mx-auto h-9 w-9 text-[#D1D5DB] mb-2" />
                      <p className="text-xs font-bold text-[#111827]">
                        Batch inventory table not found
                      </p>
                      <p className="text-[11px] text-[#6B7280] mt-1">
                        Expected <code className="font-mono">fact_inventory</code> or{' '}
                        <code className="font-mono">gold_fact_inventory</code> in schema{' '}
                        <code className="font-mono">novamart</code>.
                      </p>
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-[#6B7280]">
                      No inventory rows match your current filter.
                    </td>
                  </tr>
                ) : (
                  items.map((item, idx) => (
                    <tr key={`${item.product_key}-${item.store_key}-${idx}`} className="hover:bg-[#FFF7ED]/40">
                      <td className="px-4 py-2.5 font-mono text-[11px] text-[#6B7280]">
                        {item.product_key}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-[#111827]">{item.product_name}</div>
                        {item.brand && (
                          <div className="text-[10px] text-[#6B7280]">{item.brand}</div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-[#374151]">{item.category}</td>
                      <td className="px-4 py-2.5 text-[#374151] tabular-nums">#{item.store_key}</td>
                      <td className="px-4 py-2.5 text-right text-[#374151] tabular-nums">
                        {formatINR(item.unit_price)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-bold text-[#111827] tabular-nums">
                        {formatNumber(item.stock_qty)}
                      </td>
                      <td className="px-4 py-2.5 text-right text-[#6B7280] tabular-nums">
                        {formatNumber(item.reorder_level)}
                      </td>
                      <td className="px-4 py-2.5">
                        <StockStatusPill status={item.stock_status} />
                      </td>
                      <td className="px-4 py-2.5 text-[11px] text-[#6B7280] tabular-nums">
                        {item.snapshot_date || '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-between px-4 py-3 border-t border-[#E5E7EB] bg-[#F9FAFB] text-[12px] text-[#6B7280]">
          <span className="tabular-nums">
            Total <strong className="text-[#111827]">{formatNumber(total)}</strong> records • Page{' '}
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
