import React from 'react'
import { Cloud, Menu, RefreshCw, Search, X } from 'lucide-react'

const PAGE_TITLES = {
  pos: { title: 'Point of Sale', sub: 'GST billing & instant order sync' },
  stream: { title: 'Live Overview', sub: 'Real-time sales, GST, and payment activity' },
  live_bills: { title: 'Recent Transactions', sub: 'Latest completed POS orders' },
  batch: { title: 'Sales Analytics', sub: 'Historical revenue, category performance, and stock insights' },
  inventory: { title: 'Inventory', sub: 'Store stock health & reorder tracking' },
  sales_history: { title: 'Order History', sub: 'Searchable historical & live order ledger' },
  pipeline: { title: 'Data Sync', sub: 'Manage scheduled warehouse sync and ETL jobs' },
}

export default function TopBar({
  activePage,
  globalSearch,
  onGlobalSearchChange,
  onRefresh,
  isRefreshing,
  health,
  onOpenMobileMenu,
}) {
  const pageInfo = PAGE_TITLES[activePage] || PAGE_TITLES.pos
  const region = health?.aws_region || 'ap-south-1'
  const workgroup = health?.redshift_workgroup || 'novamart-wg-v2'
  const backendOnline = health?.status === 'ok'

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 bg-white border-b border-[#E5E7EB] px-4 lg:px-6 shrink-0 no-print">
      {/* Left: mobile menu + page breadcrumb */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="lg:hidden inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#E5E7EB] bg-white text-[#374151] hover:bg-[#F5F6F8]"
          aria-label="Open menu"
        >
          <Menu className="h-5 w-5" />
        </button>
        <div className="min-w-0">
          <h2 className="text-[15px] font-bold text-[#111827] leading-tight truncate">
            {pageInfo.title}
          </h2>
          <p className="hidden sm:block text-[11px] text-[#6B7280] leading-tight truncate">
            {pageInfo.sub}
          </p>
        </div>
      </div>

      {/* Center: Global search input */}
      <div className="hidden md:flex flex-1 max-w-md mx-2">
        <div className="relative w-full">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
          <input
            type="text"
            value={globalSearch}
            onChange={(e) => onGlobalSearchChange(e.target.value)}
            placeholder="Search products, orders, SKU, or category..."
            className="w-full h-9 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] pl-9 pr-8 text-[13px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#F97316] focus:bg-white focus:ring-2 focus:ring-[#F97316]/15 transition-all"
          />
          {globalSearch && (
            <button
              type="button"
              onClick={() => onGlobalSearchChange('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#111827]"
              aria-label="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Right: Region/Workgroup pill + Manual Refresh */}
      <div className="flex items-center gap-2.5 shrink-0">
        <div
          className="hidden sm:inline-flex items-center gap-2 rounded-full border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-1.5 text-[12px] font-medium text-[#374151]"
          title={
            backendOnline
              ? `Connected to FastAPI • Database: ${health?.redshift_database || 'dev'} • Schema: ${health?.redshift_schema || 'novamart'}`
              : 'Backend API unreachable on http://127.0.0.1:8000'
          }
        >
          <span
            className={`h-2 w-2 rounded-full ${
              backendOnline ? 'bg-[#16A34A]' : 'bg-[#EF4444]'
            }`}
          />
          <Cloud className="h-3.5 w-3.5 text-[#6B7280]" />
          <span className="text-[11px] font-medium tracking-tight">
            {backendOnline ? 'Cloud Sync Online' : 'Backend Offline'}
          </span>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={isRefreshing}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-3 text-[12px] font-semibold text-[#111827] hover:bg-[#F5F6F8] hover:border-[#D1D5DB] disabled:opacity-60 transition-all shadow-sm"
          title="Manually refresh store data"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 text-[#F97316] ${isRefreshing ? 'animate-spin' : ''}`}
          />
          <span className="hidden sm:inline">{isRefreshing ? 'Refreshing' : 'Refresh'}</span>
        </button>
      </div>
    </header>
  )
}
