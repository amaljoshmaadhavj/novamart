import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Boxes,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  IndianRupee,
  Layers,
  Loader2,
  Package,
  RefreshCw,
  ShoppingCart,
  Store,
  Users,
  XCircle,
} from 'lucide-react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { api, formatDateTime, formatINR, formatNumber } from '../api'

function KpiCard({ title, value, subtitle, icon: Icon, accent = 'charcoal' }) {
  const styles = {
    orange: 'bg-[#FFF7ED] text-[#F97316]',
    green: 'bg-[#F0FDF4] text-[#16A34A]',
    charcoal: 'bg-slate-100 text-[#111827]',
    red: 'bg-red-50 text-[#EF4444]',
  }
  return (
    <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-card flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">{title}</p>
        <p className="mt-1.5 text-[24px] font-extrabold text-[#111827] tabular-nums leading-tight truncate">
          {value}
        </p>
        {subtitle && <p className="mt-1 text-[11px] text-[#6B7280] truncate">{subtitle}</p>}
      </div>
      <div className={`flex h-10 w-10 items-center justify-center rounded-xl shrink-0 ${styles[accent]}`}>
        <Icon className="h-5 w-5" />
      </div>
    </div>
  )
}

export default function BatchDashboard({ refreshTick, onRefreshingChange, onNavigate, canAccessSync = true }) {
  const initialData = api.peekBatchDashboard()
  const [data, setData] = useState(initialData)
  const [loading, setLoading] = useState(() => !initialData)
  const [error, setError] = useState('')
  const [showDataSources, setShowDataSources] = useState(false)
  const [selectedStore, setSelectedStore] = useState('ALL')

  const loadData = useCallback(
    async (force = false) => {
      const cached = api.peekBatchDashboard()
      if (!force && cached) {
        setData(cached)
        setLoading(false)
        setError('')
        return
      }
      if (!cached) setLoading(true)
      setError('')
      onRefreshingChange?.(true)
      try {
        const res = await api.getBatchDashboard(force ? { refresh: 'true' } : {})
        setData(res)
      } catch (err) {
        setError(err.message || 'Failed to load sales analytics.')
      } finally {
        setLoading(false)
        onRefreshingChange?.(false)
      }
    },
    [onRefreshingChange],
  )

  const lastRefreshTickRef = useRef(refreshTick)
  useEffect(() => {
    const isManualRefresh = refreshTick !== lastRefreshTickRef.current
    lastRefreshTickRef.current = refreshTick
    loadData(isManualRefresh)
  }, [loadData, refreshTick])

  const stores = useMemo(() => data?.stores || [], [data])
  const activeSlice =
    selectedStore !== 'ALL' && data?.by_store?.[selectedStore]
      ? data.by_store[selectedStore]
      : data

  const kpis = activeSlice?.kpis || {}
  const categorySales = activeSlice?.category_sales || []
  const dailyTrend = activeSlice?.daily_trend || []
  const invHealth = activeSlice?.inventory_health || {}
  const tableStatus = data?.table_status || {}
  const resolvedTables = data?.resolved_tables || {}
  const connectedCount = Object.values(tableStatus).filter(Boolean).length
  const totalExpected = Object.keys(tableStatus).length

  const invPieData = [
    { name: 'In Stock', value: invHealth.in_stock || 0, color: '#16A34A' },
    { name: 'Low Stock', value: invHealth.low_stock || 0, color: '#F97316' },
    { name: 'Out of Stock', value: invHealth.out_of_stock || 0, color: '#EF4444' },
  ].filter((d) => d.value > 0)

  return (
    <div className="space-y-4">
      {/* Section Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5E7EB] bg-white px-4 py-3 shadow-card">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#111827] px-2.5 py-1 text-[11px] font-bold text-white">
            <Layers className="h-3 w-3 text-[#F97316]" />
            ANALYTICS
          </span>
          <div>
            <h2 className="text-[14px] font-bold text-[#111827] leading-tight">
              Sales Analytics
            </h2>
            <p className="text-[11px] text-[#6B7280]">
              Historical revenue, category performance, and stock insights
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex items-center">
            <Store className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#6B7280]" />
            <select
              value={selectedStore}
              onChange={(e) => setSelectedStore(e.target.value)}
              aria-label="Filter analytics by store"
              className="h-9 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] pl-8 pr-3 text-[12px] font-semibold text-[#111827] focus:outline-none focus:border-[#F97316] focus:bg-white max-w-[230px]"
            >
              <option value="ALL">All Stores</option>
              {stores.map((s) => (
                <option key={s.store_key} value={String(s.store_key)}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          {onNavigate && canAccessSync && (
            <button
              type="button"
              onClick={() => onNavigate('pipeline')}
              className="rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2 text-[12px] font-semibold text-[#111827] hover:bg-[#F3F4F6]"
            >
              Data Sync
            </button>
          )}
          <button
            type="button"
            onClick={() => loadData(true)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#F97316] px-3 py-2 text-[12px] font-semibold text-white hover:bg-[#EA580C] disabled:opacity-60 shadow-sm"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error ? (
        <div className="rounded-2xl border border-red-200 bg-white p-8 text-center shadow-card">
          <AlertCircle className="mx-auto h-10 w-10 text-[#EF4444]" />
          <h3 className="mt-3 text-sm font-bold text-[#111827]">Could not load sales analytics</h3>
          <p className="mt-1 text-xs text-[#6B7280] max-w-lg mx-auto">{error}</p>
        </div>
      ) : (
        <>
          {/* KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
            <KpiCard
              title="Total Revenue"
              value={formatINR(kpis.batch_revenue || 0)}
              subtitle="Net historical sales revenue"
              icon={IndianRupee}
              accent="orange"
            />
            <KpiCard
              title="Total Orders"
              value={formatNumber(kpis.total_orders || 0)}
              subtitle={`${formatNumber(kpis.units_sold || 0)} units sold`}
              icon={ShoppingCart}
              accent="charcoal"
            />
            <KpiCard
              title="Registered Customers"
              value={formatNumber(kpis.total_customers || 0)}
              subtitle="Active loyalty & store profiles"
              icon={Users}
              accent="green"
            />
            <KpiCard
              title="Active SKUs"
              value={formatNumber(kpis.total_skus || 0)}
              subtitle={`${formatNumber(kpis.low_stock_count || 0)} low • ${formatNumber(
                kpis.out_of_stock_count || 0,
              )} out of stock`}
              icon={Package}
              accent={kpis.out_of_stock_count > 0 ? 'red' : 'green'}
            />
          </div>

          {/* Charts */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            {/* Category Sales Bar Chart */}
            <div className="xl:col-span-2 rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-card">
              <div className="mb-3">
                <h3 className="text-[14px] font-bold text-[#111827]">Category Sales Performance</h3>
                <p className="text-[11px] text-[#6B7280]">Net revenue grouped by product category</p>
              </div>
              <div className="h-[270px]">
                {loading ? (
                  <div className="h-full flex items-center justify-center text-xs text-[#9CA3AF]">
                    <Loader2 className="h-5 w-5 animate-spin text-[#F97316] mr-2" />
                    Loading sales analytics...
                  </div>
                ) : categorySales.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-4">
                    <Boxes className="h-8 w-8 text-[#D1D5DB] mb-2" />
                    <p className="text-xs font-semibold text-[#374151]">No category sales available</p>
                    <p className="text-[11px] text-[#9CA3AF] mt-1 max-w-sm">
                      Run a sync from Data Sync once historical sales data is ready.
                    </p>
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={categorySales} margin={{ top: 8, right: 16, left: 4, bottom: 20 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                      <XAxis
                        dataKey="category"
                        tick={{ fontSize: 10, fill: '#6B7280' }}
                        angle={-15}
                        textAnchor="end"
                        interval={0}
                      />
                      <YAxis
                        tick={{ fontSize: 10, fill: '#6B7280' }}
                        tickFormatter={(v) => `₹${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`}
                      />
                      <Tooltip
                        formatter={(val) => [formatINR(val), 'Revenue']}
                        contentStyle={{ borderRadius: 12, borderColor: '#E5E7EB', fontSize: 12 }}
                      />
                      <Bar dataKey="revenue" fill="#F97316" radius={[8, 8, 0, 0]} maxBarSize={44} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            {/* Inventory Health Overview */}
            <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-card flex flex-col">
              <div className="mb-2 flex items-start justify-between">
                <div>
                  <h3 className="text-[14px] font-bold text-[#111827]">Inventory Health</h3>
                  <p className="text-[11px] text-[#6B7280]">
                    {formatNumber(invHealth.total_units_on_hand || 0)} total units on hand
                  </p>
                </div>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('inventory')}
                    className="text-[11px] font-semibold text-[#F97316] hover:underline"
                  >
                    View all
                  </button>
                )}
              </div>

              <div className="h-[190px]">
                {loading ? (
                  <div className="h-full flex items-center justify-center">
                    <Loader2 className="h-4 w-4 animate-spin text-[#F97316]" />
                  </div>
                ) : !invHealth.table_present || invPieData.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-3">
                    <Package className="h-8 w-8 text-[#D1D5DB] mb-2" />
                    <p className="text-xs font-semibold text-[#374151]">
                      {invHealth.table_present ? 'No stock snapshot records' : 'Inventory feed unavailable'}
                    </p>
                    <p className="text-[11px] text-[#9CA3AF] mt-1">
                      Stock health will appear after the next scheduled sync.
                    </p>
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={invPieData}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={50}
                        outerRadius={76}
                        paddingAngle={3}
                      >
                        {invPieData.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={{ borderRadius: 12, borderColor: '#E5E7EB', fontSize: 12 }} />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </div>

              <div className="mt-auto space-y-1.5 pt-2 border-t border-[#F3F4F6] text-[12px]">
                <div className="flex justify-between">
                  <span className="inline-flex items-center gap-2 text-[#374151]">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#16A34A]" /> In Stock
                  </span>
                  <span className="font-bold tabular-nums">{formatNumber(invHealth.in_stock || 0)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="inline-flex items-center gap-2 text-[#374151]">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#F97316]" /> Low Stock
                  </span>
                  <span className="font-bold text-[#F97316] tabular-nums">
                    {formatNumber(invHealth.low_stock || 0)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="inline-flex items-center gap-2 text-[#374151]">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#EF4444]" /> Out of Stock
                  </span>
                  <span className="font-bold text-[#EF4444] tabular-nums">
                    {formatNumber(invHealth.out_of_stock || 0)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Daily Sales Trend */}
          <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-card">
            <div className="mb-3">
              <h3 className="text-[14px] font-bold text-[#111827]">Daily Revenue Trend</h3>
              <p className="text-[11px] text-[#6B7280]">Last 14 recorded sales days</p>
            </div>
            <div className="h-[220px]">
              {loading ? (
                <div className="h-full flex items-center justify-center text-xs text-[#9CA3AF]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#F97316]" />
                </div>
              ) : dailyTrend.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-[#9CA3AF]">
                  No daily sales trend records available yet.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={dailyTrend} margin={{ top: 6, right: 16, left: 4, bottom: 0 }}>
                    <defs>
                      <linearGradient id="batchGreenGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#16A34A" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#16A34A" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                    <XAxis dataKey="day" tick={{ fontSize: 10, fill: '#6B7280' }} />
                    <YAxis
                      tick={{ fontSize: 10, fill: '#6B7280' }}
                      tickFormatter={(v) => `₹${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`}
                    />
                    <Tooltip
                      formatter={(val) => [formatINR(val), 'Revenue']}
                      contentStyle={{ borderRadius: 12, borderColor: '#E5E7EB', fontSize: 12 }}
                    />
                    <Area
                      type="monotone"
                      dataKey="revenue"
                      stroke="#16A34A"
                      strokeWidth={2.5}
                      fill="url(#batchGreenGrad)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          {/* Subtle collapsible Data Sources footer toggle */}
          {data && (
            <div className="rounded-xl border border-[#E5E7EB] bg-white/80 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowDataSources((v) => !v)}
                className="w-full flex items-center justify-between px-4 py-2 text-[11px] font-medium text-[#6B7280] hover:bg-[#F9FAFB] transition-colors"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Database className="h-3.5 w-3.5" />
                  <span>
                    Data Sources ({connectedCount}/{totalExpected} connected)
                  </span>
                </span>
                <span className="inline-flex items-center gap-2 tabular-nums">
                  {data.last_updated && (
                    <span className="hidden sm:inline text-[10px] text-[#9CA3AF]">
                      Updated {formatDateTime(data.last_updated)}
                    </span>
                  )}
                  {showDataSources ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </span>
              </button>
              {showDataSources && (
                <div className="flex flex-wrap items-center gap-2 border-t border-[#E5E7EB] px-4 py-2.5 bg-[#F9FAFB]">
                  {Object.entries(tableStatus).map(([label, present]) => (
                    <span
                      key={label}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-mono font-medium ${
                        present
                          ? 'bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]'
                          : 'bg-white text-[#9CA3AF] border-[#E5E7EB]'
                      }`}
                    >
                      {present ? (
                        <CheckCircle2 className="h-3 w-3 text-[#16A34A]" />
                      ) : (
                        <XCircle className="h-3 w-3 text-[#9CA3AF]" />
                      )}
                      {resolvedTables[label] || label}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
