import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertCircle,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileBarChart2,
  IndianRupee,
  Loader2,
  Percent,
  Printer,
  ReceiptText,
  RefreshCw,
  Search,
  ShoppingBag,
  X,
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
import { api, exportToCSV, formatDateTime, formatINR, formatNumber } from '../api'
import ReceiptModal from '../components/ReceiptModal'

const PAYMENT_COLORS = {
  UPI: '#F97316',
  CARD: '#111827',
  CASH: '#16A34A',
  OTHER: '#6B7280',
}

function PaymentBadge({ mode }) {
  const m = String(mode || 'OTHER').toUpperCase()
  const cls =
    m === 'UPI'
      ? 'bg-[#FFF7ED] text-[#C2410C] border-[#FED7AA]'
      : m === 'CASH'
        ? 'bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]'
        : m === 'CARD'
          ? 'bg-slate-100 text-[#111827] border-slate-200'
          : 'bg-gray-100 text-[#6B7280] border-gray-200'
  return (
    <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold ${cls}`}>
      {m}
    </span>
  )
}

function round2(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100
}

function buildZReportData(view, dashboard, billsData) {
  const now = new Date()
  const isoDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate(),
  ).padStart(2, '0')}`

  const sourceBills =
    view === 'bills'
      ? billsData?.bills || []
      : dashboard?.recent_bills || []

  const payMap = {
    CASH: { mode: 'CASH', label: 'Cash', bill_count: 0, amount: 0 },
    UPI: { mode: 'UPI', label: 'UPI', bill_count: 0, amount: 0 },
    CARD: { mode: 'CARD', label: 'Card', bill_count: 0, amount: 0 },
  }

  let totalBills = 0
  let netSales = 0
  let totalDiscount = 0
  let totalGst = 0
  let scopeNote = ''

  if (view === 'overview' && dashboard?.kpis) {
    // Use full overview aggregates already loaded in memory/sessionStorage (zero extra Redshift call).
    totalBills = Number(dashboard.kpis.total_bills || 0)
    netSales = round2(dashboard.kpis.live_revenue || 0)
    totalGst = round2(dashboard.kpis.total_gst || 0)
    totalDiscount = round2(
      sourceBills.reduce((acc, b) => acc + Number(b.total_discount || 0), 0),
    )
    ;(dashboard.payment_breakdown || []).forEach((p) => {
      const key = String(p.payment_mode || '').toUpperCase()
      if (payMap[key]) {
        payMap[key].bill_count += Number(p.bill_count || 0)
        payMap[key].amount = round2(payMap[key].amount + Number(p.revenue || 0))
      }
    })
    scopeNote = `Aggregated from loaded Live Overview data (${sourceBills.length} recent bills for discount total)`
  } else {
    // Compute directly from already-loaded Recent Transactions rows.
    totalBills = sourceBills.length
    sourceBills.forEach((b) => {
      netSales = round2(netSales + Number(b.grand_total || 0))
      totalDiscount = round2(totalDiscount + Number(b.total_discount || 0))
      totalGst = round2(totalGst + Number(b.total_gst || 0))
      const key = String(b.payment_mode || '').toUpperCase()
      if (payMap[key]) {
        payMap[key].bill_count += 1
        payMap[key].amount = round2(payMap[key].amount + Number(b.grand_total || 0))
      }
    })
    scopeNote = `Computed from ${sourceBills.length} currently loaded transactions (no extra query)`
  }

  const grossSales = round2(netSales + totalDiscount)
  const cgst = round2(totalGst / 2)
  const sgst = round2(totalGst - cgst)

  return {
    isoDate,
    generatedAt: now.toISOString(),
    scopeNote,
    totalBills,
    grossSales,
    totalDiscount,
    netSales,
    totalGst,
    cgst,
    sgst,
    payments: [payMap.CASH, payMap.UPI, payMap.CARD],
  }
}

function ZReportModal({ open, report, onClose }) {
  if (!open || !report) return null

  const handleExportCsv = () => {
    const rows = [
      { Metric: 'Report Date', Value: report.isoDate },
      { Metric: 'Generated At', Value: formatDateTime(report.generatedAt) },
      { Metric: 'Total Bills', Value: report.totalBills },
      { Metric: 'Gross Sales (INR)', Value: report.grossSales.toFixed(2) },
      { Metric: 'Total Product Discount (INR)', Value: report.totalDiscount.toFixed(2) },
      { Metric: 'Net Sales (INR)', Value: report.netSales.toFixed(2) },
      ...report.payments.map((p) => ({
        Metric: `Payment - ${p.label} (${p.bill_count} bills)`,
        Value: p.amount.toFixed(2),
      })),
      { Metric: 'Total GST (INR)', Value: report.totalGst.toFixed(2) },
      { Metric: 'CGST 50% (INR)', Value: report.cgst.toFixed(2) },
      { Metric: 'SGST 50% (INR)', Value: report.sgst.toFixed(2) },
    ]
    exportToCSV(`novamart-z-report-${report.isoDate}.csv`, rows, ['Metric', 'Value'])
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#111827]/55 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Daily Closing Z-Report"
    >
      <div className="w-full max-w-md max-h-[90vh] flex flex-col rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#E5E7EB] bg-[#F9FAFB] shrink-0 no-print">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#111827] text-white">
              <FileBarChart2 className="h-4 w-4 text-[#F97316]" />
            </div>
            <div>
              <h3 className="text-[14px] font-bold text-[#111827] leading-tight">
                Z-Report (End-of-Day)
              </h3>
              <p className="text-[10px] text-[#6B7280] tabular-nums">{report.isoDate}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#E5E7EB]/60 hover:text-[#111827]"
            aria-label="Close Z-Report"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          <div id="printable-z-report" className="p-5 text-[#111827] bg-white space-y-3">
            <div className="text-center pb-3 border-b border-dashed border-[#CBD5E1]">
              <img
                src="/logo.png"
                alt="NovaMart"
                className="mx-auto mb-1 h-10 w-10 object-contain"
              />
              <h4 className="text-[15px] font-extrabold tracking-tight">NovaMart Store Console</h4>
              <p className="text-[10px] uppercase tracking-wider font-semibold text-[#6B7280]">
                Daily Closing Z-Report Summary
              </p>
              <p className="mt-1 text-[10px] font-mono text-[#6B7280] tabular-nums">
                Date: {report.isoDate} • Generated: {formatDateTime(report.generatedAt)}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-[12px]">
              <div className="rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-3">
                <p className="text-[10px] font-semibold uppercase text-[#6B7280]">Total Bills</p>
                <p className="mt-0.5 text-[20px] font-extrabold text-[#111827] tabular-nums">
                  {formatNumber(report.totalBills)}
                </p>
              </div>
              <div className="rounded-xl border border-[#FED7AA] bg-[#FFF7ED] p-3">
                <p className="text-[10px] font-semibold uppercase text-[#C2410C]">Net Sales</p>
                <p className="mt-0.5 text-[18px] font-extrabold text-[#F97316] tabular-nums">
                  {formatINR(report.netSales)}
                </p>
              </div>
            </div>

            {/* Sales & Discount */}
            <div className="py-2.5 border-y border-dashed border-[#CBD5E1] font-mono text-[11px] space-y-1 tabular-nums">
              <div className="flex justify-between">
                <span className="text-[#6B7280]">Gross Sales</span>
                <span className="font-semibold text-[#111827]">{formatINR(report.grossSales)}</span>
              </div>
              <div className="flex justify-between text-[#16A34A]">
                <span>Total Product Discount</span>
                <span className="font-semibold">- {formatINR(report.totalDiscount)}</span>
              </div>
              <div className="flex justify-between font-bold pt-1 border-t border-[#F3F4F6]">
                <span>Net Sales</span>
                <span>{formatINR(report.netSales)}</span>
              </div>
            </div>

            {/* Payment Mode Breakdown */}
            <div className="space-y-1.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#6B7280]">
                Payment Mode Breakdown
              </p>
              <div className="rounded-xl border border-[#E5E7EB] divide-y divide-[#F3F4F6] text-[12px]">
                {report.payments.map((p) => (
                  <div key={p.mode} className="flex items-center justify-between px-3 py-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: PAYMENT_COLORS[p.mode] || '#6B7280' }}
                      />
                      <span className="font-semibold text-[#111827]">{p.label}</span>
                      <span className="text-[11px] text-[#6B7280] tabular-nums">
                        ({p.bill_count} {p.bill_count === 1 ? 'bill' : 'bills'})
                      </span>
                    </div>
                    <span className="font-mono font-bold text-[#111827] tabular-nums">
                      {formatINR(p.amount)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* GST Breakdown */}
            <div className="py-2.5 border-t border-dashed border-[#CBD5E1] font-mono text-[11px] space-y-1 tabular-nums">
              <p className="font-sans text-[10px] font-bold uppercase tracking-wider text-[#6B7280] mb-1">
                GST Breakdown
              </p>
              <div className="flex justify-between font-bold text-[#111827]">
                <span>Total GST</span>
                <span>{formatINR(report.totalGst)}</span>
              </div>
              <div className="flex justify-between text-[#6B7280] pl-2">
                <span>CGST (50%)</span>
                <span>{formatINR(report.cgst)}</span>
              </div>
              <div className="flex justify-between text-[#6B7280] pl-2">
                <span>SGST (50%)</span>
                <span>{formatINR(report.sgst)}</span>
              </div>
            </div>

            <p className="text-[10px] text-[#9CA3AF] text-center leading-snug">
              {report.scopeNote}
            </p>
          </div>
        </div>

        <div className="flex gap-2 p-3.5 border-t border-[#E5E7EB] bg-[#F9FAFB] shrink-0 no-print">
          <button
            type="button"
            onClick={handleExportCsv}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#111827] px-3 py-2.5 text-[12px] font-semibold text-white hover:bg-[#1F2937] transition-colors"
          >
            <Download className="h-4 w-4" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#F97316] px-3 py-2.5 text-[12px] font-semibold text-white hover:bg-[#EA580C] transition-colors"
          >
            <Printer className="h-4 w-4" />
            Print Report
          </button>
        </div>
      </div>
    </div>
  )
}

function TransactionReceiptModal({ billId, onClose }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!billId) return
    let cancelled = false
    setLoading(true)
    setError('')
    api
      .getStreamBillDetail(billId)
      .then((res) => {
        if (!cancelled) setData(res)
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'Could not load invoice details.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [billId])

  if (!billId) return null

  return (
    <ReceiptModal
      receipt={data ? { bill: data.bill, items: data.items } : null}
      loading={loading}
      error={error}
      title="Completed Order Invoice"
      subtitle={billId}
      primaryCloseLabel="Close"
      onClose={onClose}
    />
  )
}

function KpiCard({ title, value, subtitle, icon: Icon, accent = 'orange' }) {
  const accentMap = {
    orange: 'bg-[#FFF7ED] text-[#F97316]',
    green: 'bg-[#F0FDF4] text-[#16A34A]',
    charcoal: 'bg-slate-100 text-[#111827]',
    blue: 'bg-sky-50 text-sky-600',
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
      <div
        className={`flex h-10 w-10 items-center justify-center rounded-xl shrink-0 ${
          accentMap[accent] || accentMap.orange
        }`}
      >
        <Icon className="h-5 w-5" />
      </div>
    </div>
  )
}

export default function StreamDashboard({
  view = 'overview',
  globalSearch = '',
  refreshTick,
  onRefreshingChange,
  onNavigateBills,
  onNavigateOverview,
}) {
  // Overview state (hydrated immediately from sessionStorage if present)
  const [dashboard, setDashboard] = useState(() => api.peekStreamDashboard())
  // Live Bills table state
  const [billSearch, setBillSearch] = useState('')
  const [paymentFilter, setPaymentFilter] = useState('ALL')
  const [page, setPage] = useState(1)
  const pageSize = 20

  const effectiveSearch = billSearch || globalSearch || ''

  const [billsData, setBillsData] = useState(() =>
    api.peekStreamBills({
      search: effectiveSearch || undefined,
      payment_mode: paymentFilter !== 'ALL' ? paymentFilter : undefined,
      page: 1,
      page_size: pageSize,
    }),
  )

  const [loading, setLoading] = useState(() =>
    view === 'bills' ? !api.peekStreamBills({ page: 1, page_size: pageSize }) : !api.peekStreamDashboard(),
  )
  const [error, setError] = useState('')
  const [selectedBillId, setSelectedBillId] = useState(null)
  const [zReportOpen, setZReportOpen] = useState(false)

  const zReportData = useMemo(
    () => (zReportOpen ? buildZReportData(view, dashboard, billsData) : null),
    [zReportOpen, view, dashboard, billsData],
  )

  const loadData = useCallback(
    async (forceRefresh = false) => {
      if (view === 'bills') {
        const params = {
          search: effectiveSearch || undefined,
          payment_mode: paymentFilter !== 'ALL' ? paymentFilter : undefined,
          page,
          page_size: pageSize,
        }
        const cached = api.peekStreamBills(params)
        if (!forceRefresh && cached) {
          setBillsData(cached)
          setLoading(false)
          setError('')
          return
        }
        if (!cached) setLoading(true)
        setError('')
        onRefreshingChange?.(true)
        try {
          const res = await api.getStreamBills({
            ...params,
            ...(forceRefresh ? { refresh: 'true' } : {}),
          })
          setBillsData(res)
        } catch (err) {
          setError(err.message || 'Failed to query recent transactions.')
        } finally {
          setLoading(false)
          onRefreshingChange?.(false)
        }
      } else {
        const cached = api.peekStreamDashboard()
        if (!forceRefresh && cached) {
          setDashboard(cached)
          setLoading(false)
          setError('')
          return
        }
        if (!cached) setLoading(true)
        setError('')
        onRefreshingChange?.(true)
        try {
          const res = await api.getStreamDashboard(forceRefresh ? { refresh: 'true' } : {})
          setDashboard(res)
        } catch (err) {
          setError(err.message || 'Failed to load live overview.')
        } finally {
          setLoading(false)
          onRefreshingChange?.(false)
        }
      }
    },
    [view, effectiveSearch, paymentFilter, page, onRefreshingChange],
  )

  const lastRefreshTickRef = useRef(refreshTick)
  useEffect(() => {
    const isManualRefresh = refreshTick !== lastRefreshTickRef.current
    lastRefreshTickRef.current = refreshTick
    loadData(isManualRefresh)
  }, [loadData, refreshTick])

  useEffect(() => {
    setPage(1)
  }, [effectiveSearch, paymentFilter, view])

  const headerBar = (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5E7EB] bg-white px-4 py-3 shadow-card">
      <div className="flex items-center gap-3">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F0FDF4] border border-[#BBF7D0] px-2.5 py-1 text-[11px] font-bold text-[#16A34A]">
          <span className="h-2 w-2 rounded-full bg-[#16A34A]" />
          LIVE
        </span>
        <div>
          <h2 className="text-[14px] font-bold text-[#111827] leading-tight">
            {view === 'bills' ? 'Recent Transactions' : 'Live Overview'}
          </h2>
          <p className="text-[11px] text-[#6B7280]">
            {view === 'bills'
              ? 'Latest completed POS orders • Manual refresh enabled'
              : 'Real-time sales, GST, and payment activity • Manual refresh enabled'}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        {view === 'overview' && onNavigateBills && (
          <button
            type="button"
            onClick={onNavigateBills}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2 text-[12px] font-semibold text-[#111827] hover:bg-[#F3F4F6]"
          >
            All Transactions
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
        {view === 'bills' && onNavigateOverview && (
          <button
            type="button"
            onClick={onNavigateOverview}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2 text-[12px] font-semibold text-[#111827] hover:bg-[#F3F4F6]"
          >
            <Activity className="h-3.5 w-3.5 text-[#F97316]" />
            Live Overview
          </button>
        )}
        <button
          type="button"
          onClick={() => setZReportOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#111827] px-3 py-2 text-[12px] font-semibold text-white hover:bg-[#1F2937] transition-colors"
          title="Open End-of-Day Z-Report Summary (uses loaded data only)"
        >
          <FileBarChart2 className="h-3.5 w-3.5 text-[#F97316]" />
          Z-Report
        </button>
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
  )

  if (error) {
    return (
      <div className="space-y-4">
        {headerBar}
        <div className="rounded-2xl border border-red-200 bg-white p-8 text-center shadow-card">
          <AlertCircle className="mx-auto h-10 w-10 text-[#EF4444]" />
          <h3 className="mt-3 text-sm font-bold text-[#111827]">Stream query error</h3>
          <p className="mt-1 text-xs text-[#6B7280] max-w-lg mx-auto">{error}</p>
        </div>
      </div>
    )
  }

  // ===== LIVE BILLS TABLE VIEW =====
  if (view === 'bills') {
    const bills = billsData?.bills || []
    const total = billsData?.total || 0
    const totalPages = Math.max(1, Math.ceil(total / pageSize))

    return (
      <div className="space-y-4">
        {headerBar}

        <div className="rounded-2xl border border-[#E5E7EB] bg-white shadow-card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[#E5E7EB]">
            <div className="flex flex-wrap items-center gap-2.5 flex-1">
              <div className="relative min-w-[220px] flex-1 max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
                <input
                  type="text"
                  value={billSearch}
                  onChange={(e) => setBillSearch(e.target.value)}
                  placeholder="Search bill_id, event_id, store..."
                  className="w-full h-9 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] pl-9 pr-3 text-[12px] focus:outline-none focus:border-[#F97316] focus:bg-white"
                />
              </div>
              <select
                value={paymentFilter}
                onChange={(e) => setPaymentFilter(e.target.value)}
                className="h-9 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-3 text-[12px] font-medium text-[#111827] focus:outline-none focus:border-[#F97316]"
              >
                <option value="ALL">All Payments</option>
                <option value="UPI">UPI</option>
                <option value="CARD">Card</option>
                <option value="CASH">Cash</option>
              </select>
            </div>

            <button
              type="button"
              disabled={bills.length === 0}
              onClick={() => exportToCSV('novamart_live_bills.csv', bills)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#111827] px-3 py-2 text-[12px] font-semibold text-white hover:bg-[#1F2937] disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-[12px] divide-y divide-[#E5E7EB]">
              <thead className="bg-[#F9FAFB]">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold text-[#374151]">Bill ID</th>
                  <th className="px-4 py-2.5 text-left font-semibold text-[#374151]">Event ID</th>
                  <th className="px-4 py-2.5 text-left font-semibold text-[#374151]">Timestamp</th>
                  <th className="px-4 py-2.5 text-left font-semibold text-[#374151]">Store</th>
                  <th className="px-4 py-2.5 text-left font-semibold text-[#374151]">Payment</th>
                  <th className="px-4 py-2.5 text-right font-semibold text-[#374151]">Discount</th>
                  <th className="px-4 py-2.5 text-right font-semibold text-[#374151]">GST</th>
                  <th className="px-4 py-2.5 text-right font-semibold text-[#374151]">Grand Total</th>
                  <th className="px-4 py-2.5 text-center font-semibold text-[#374151]">Items</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F3F4F6]">
                {loading ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-12 text-center text-[#6B7280]">
                      <Loader2 className="mx-auto h-5 w-5 animate-spin text-[#F97316] mb-2" />
                      Loading live bills...
                    </td>
                  </tr>
                ) : bills.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-12 text-center text-[#6B7280]">
                      {billsData?.table_present === false
                        ? 'Table novamart.pos_bills was not found in Redshift.'
                        : 'No streamed bills matched your filters yet.'}
                    </td>
                  </tr>
                ) : (
                  bills.map((bill) => (
                    <tr key={bill.event_id || bill.bill_id} className="hover:bg-[#FFF7ED]/40">
                      <td className="px-4 py-2.5 font-mono font-semibold text-[#111827] whitespace-nowrap">
                        {bill.bill_id}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-[#6B7280] max-w-[160px] truncate" title={bill.event_id}>
                        {bill.event_id}
                      </td>
                      <td className="px-4 py-2.5 text-[#374151] whitespace-nowrap tabular-nums">
                        {formatDateTime(bill.bill_ts)}
                      </td>
                      <td className="px-4 py-2.5 text-[#374151] tabular-nums">#{bill.store_key}</td>
                      <td className="px-4 py-2.5">
                        <PaymentBadge mode={bill.payment_mode} />
                      </td>
                      <td className="px-4 py-2.5 text-right text-[#16A34A] tabular-nums">
                        {formatINR(bill.total_discount)}
                      </td>
                      <td className="px-4 py-2.5 text-right text-[#6B7280] tabular-nums">
                        {formatINR(bill.total_gst)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-bold text-[#111827] tabular-nums">
                        {formatINR(bill.grand_total)}
                      </td>
                      <td className="px-4 py-2.5 text-center">
                        <button
                          type="button"
                          onClick={() => setSelectedBillId(bill.bill_id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white px-2 py-1 text-[11px] font-semibold text-[#374151] hover:border-[#F97316] hover:text-[#F97316]"
                        >
                          <Eye className="h-3 w-3" />
                          View
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between px-4 py-3 border-t border-[#E5E7EB] bg-[#F9FAFB] text-[12px] text-[#6B7280]">
            <span className="tabular-nums">
              Total <strong className="text-[#111827]">{formatNumber(total)}</strong> bills • Page{' '}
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

        <TransactionReceiptModal billId={selectedBillId} onClose={() => setSelectedBillId(null)} />
        <ZReportModal
          open={zReportOpen}
          report={zReportData}
          onClose={() => setZReportOpen(false)}
        />
      </div>
    )
  }

  // ===== STREAM DASHBOARD OVERVIEW =====
  const kpis = dashboard?.kpis || {}
  const paymentData = dashboard?.payment_breakdown || []
  const trendData = dashboard?.revenue_trend || []
  const topProducts = dashboard?.top_products || []
  const recentBills = dashboard?.recent_bills || []

  return (
    <div className="space-y-4">
      {headerBar}

      {dashboard && dashboard.tables_ready === false && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[12px] text-amber-800">
          Stream table(s) not yet created in Redshift:{' '}
          <span className="font-mono font-semibold">{(dashboard.missing_tables || []).join(', ')}</span>.
          Submit a bill from POS or run your Firehose ingestion pipeline to populate live analytics.
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <KpiCard
          title="Live Revenue"
          value={formatINR(kpis.live_revenue || 0)}
          subtitle="Completed order total"
          icon={IndianRupee}
          accent="orange"
        />
        <KpiCard
          title="Live Orders"
          value={formatNumber(kpis.total_bills || 0)}
          subtitle="Distinct POS orders synced"
          icon={ReceiptText}
          accent="charcoal"
        />
        <KpiCard
          title="Avg Order Value"
          value={formatINR(kpis.avg_bill_value || 0)}
          subtitle="Per order average"
          icon={ShoppingBag}
          accent="blue"
        />
        <KpiCard
          title="GST Collected"
          value={formatINR(kpis.total_gst || 0)}
          subtitle="Cumulative tax on orders"
          icon={Percent}
          accent="green"
        />
      </div>

      {/* Charts Row 1 */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* Hourly / Recent Bill Revenue Area Chart */}
        <div className="xl:col-span-2 rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-card">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-[14px] font-bold text-[#111827]">Hourly Revenue Trend</h3>
              <p className="text-[11px] text-[#6B7280]">Last 24 active billing hours (INR)</p>
            </div>
            {dashboard?.last_updated && (
              <span className="text-[10px] text-[#9CA3AF] tabular-nums">
                Updated {formatDateTime(dashboard.last_updated)}
              </span>
            )}
          </div>
          <div className="h-[260px]">
            {loading ? (
              <div className="h-full flex items-center justify-center text-xs text-[#9CA3AF]">
                <Loader2 className="h-5 w-5 animate-spin text-[#F97316] mr-2" />
                Loading trend...
              </div>
            ) : trendData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[#9CA3AF]">
                No hourly revenue data yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trendData} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                  <defs>
                    <linearGradient id="streamOrangeGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#F97316" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#F97316" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                  <XAxis
                    dataKey="bucket"
                    tick={{ fontSize: 10, fill: '#6B7280' }}
                    tickFormatter={(v) => String(v).slice(11, 16) || String(v)}
                  />
                  <YAxis
                    tick={{ fontSize: 10, fill: '#6B7280' }}
                    tickFormatter={(v) => `₹${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`}
                  />
                  <Tooltip
                    formatter={(val, name) => [formatINR(val), name === 'revenue' ? 'Revenue' : 'GST']}
                    contentStyle={{
                      borderRadius: 12,
                      borderColor: '#E5E7EB',
                      fontSize: 12,
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    stroke="#F97316"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#streamOrangeGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Payment Mode Donut Chart */}
        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-card flex flex-col">
          <div className="mb-2">
            <h3 className="text-[14px] font-bold text-[#111827]">Payment Mode Split</h3>
            <p className="text-[11px] text-[#6B7280]">Revenue share by checkout method</p>
          </div>
          <div className="h-[190px]">
            {loading ? (
              <div className="h-full flex items-center justify-center text-xs text-[#9CA3AF]">
                <Loader2 className="h-4 w-4 animate-spin text-[#F97316]" />
              </div>
            ) : paymentData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[#9CA3AF]">
                No payment data yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={paymentData}
                    dataKey="revenue"
                    nameKey="payment_mode"
                    cx="50%"
                    cy="50%"
                    innerRadius={52}
                    outerRadius={78}
                    paddingAngle={3}
                  >
                    {paymentData.map((entry) => (
                      <Cell
                        key={entry.payment_mode}
                        fill={PAYMENT_COLORS[entry.payment_mode] || PAYMENT_COLORS.OTHER}
                      />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(val) => formatINR(val)}
                    contentStyle={{ borderRadius: 12, borderColor: '#E5E7EB', fontSize: 12 }}
                  />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
          <div className="mt-auto space-y-1.5 pt-2 border-t border-[#F3F4F6]">
            {paymentData.map((entry) => (
              <div key={entry.payment_mode} className="flex items-center justify-between text-[12px]">
                <span className="inline-flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: PAYMENT_COLORS[entry.payment_mode] || '#6B7280' }}
                  />
                  <span className="font-semibold text-[#111827]">{entry.payment_mode}</span>
                  <span className="text-[11px] text-[#6B7280] tabular-nums">
                    ({entry.bill_count} bills)
                  </span>
                </span>
                <span className="font-bold text-[#111827] tabular-nums">
                  {formatINR(entry.revenue)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Charts Row 2: Top 5 Products + Recent Bills */}
      <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
        {/* Top 5 Live Selling Products */}
        <div className="xl:col-span-2 rounded-2xl border border-[#E5E7EB] bg-white p-4 shadow-card">
          <div className="mb-3">
            <h3 className="text-[14px] font-bold text-[#111827]">Top 5 Selling Products</h3>
            <p className="text-[11px] text-[#6B7280]">Ranked by live order revenue</p>
          </div>
          <div className="h-[270px]">
            {loading ? (
              <div className="h-full flex items-center justify-center text-xs text-[#9CA3AF]">
                <Loader2 className="h-4 w-4 animate-spin text-[#F97316]" />
              </div>
            ) : topProducts.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[#9CA3AF]">
                No live product line items recorded yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={topProducts}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 6, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" horizontal={false} />
                  <XAxis
                    type="number"
                    tick={{ fontSize: 10, fill: '#6B7280' }}
                    tickFormatter={(v) => `₹${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`}
                  />
                  <YAxis
                    type="category"
                    dataKey="product_name"
                    width={118}
                    tick={{ fontSize: 10, fill: '#374151' }}
                    tickFormatter={(v) => (String(v).length > 18 ? `${String(v).slice(0, 17)}…` : v)}
                  />
                  <Tooltip
                    formatter={(val) => [formatINR(val), 'Revenue']}
                    contentStyle={{ borderRadius: 12, borderColor: '#E5E7EB', fontSize: 12 }}
                  />
                  <Bar dataKey="revenue" fill="#16A34A" radius={[0, 8, 8, 0]} barSize={22} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Recent Streamed Bills Table */}
        <div className="xl:col-span-3 rounded-2xl border border-[#E5E7EB] bg-white shadow-card overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#E5E7EB]">
            <div>
              <h3 className="text-[14px] font-bold text-[#111827]">Latest Transactions</h3>
              <p className="text-[11px] text-[#6B7280]">Most recent completed POS orders</p>
            </div>
            {recentBills.length > 0 && (
              <button
                type="button"
                onClick={() => exportToCSV('novamart_recent_stream_bills.csv', recentBills)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 py-1.5 text-[11px] font-semibold text-[#111827] hover:bg-[#F3F4F6]"
              >
                <Download className="h-3 w-3" />
                CSV
              </button>
            )}
          </div>

          <div className="overflow-x-auto flex-1">
            <table className="w-full text-[12px] divide-y divide-[#E5E7EB]">
              <thead className="bg-[#F9FAFB]">
                <tr>
                  <th className="px-4 py-2 text-left font-semibold text-[#374151]">Bill ID</th>
                  <th className="px-4 py-2 text-left font-semibold text-[#374151]">Event ID</th>
                  <th className="px-4 py-2 text-left font-semibold text-[#374151]">Timestamp</th>
                  <th className="px-4 py-2 text-left font-semibold text-[#374151]">Mode</th>
                  <th className="px-4 py-2 text-right font-semibold text-[#374151]">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F3F4F6]">
                {recentBills.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-[#9CA3AF]">
                      {loading ? 'Loading recent bills...' : 'No streamed bills available yet.'}
                    </td>
                  </tr>
                ) : (
                  recentBills.map((bill) => (
                    <tr
                      key={bill.event_id || bill.bill_id}
                      onClick={() => setSelectedBillId(bill.bill_id)}
                      className="cursor-pointer hover:bg-[#FFF7ED]/50 transition-colors"
                    >
                      <td className="px-4 py-2.5 font-mono font-semibold text-[#111827] whitespace-nowrap">
                        {bill.bill_id}
                      </td>
                      <td
                        className="px-4 py-2.5 font-mono text-[10px] text-[#6B7280] max-w-[130px] truncate"
                        title={bill.event_id}
                      >
                        {bill.event_id}
                      </td>
                      <td className="px-4 py-2.5 text-[#374151] whitespace-nowrap tabular-nums">
                        {formatDateTime(bill.bill_ts)}
                      </td>
                      <td className="px-4 py-2.5">
                        <PaymentBadge mode={bill.payment_mode} />
                      </td>
                      <td className="px-4 py-2.5 text-right font-bold text-[#F97316] tabular-nums whitespace-nowrap">
                        {formatINR(bill.grand_total)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <TransactionReceiptModal billId={selectedBillId} onClose={() => setSelectedBillId(null)} />
      <ZReportModal
        open={zReportOpen}
        report={zReportData}
        onClose={() => setZReportOpen(false)}
      />
    </div>
  )
}
