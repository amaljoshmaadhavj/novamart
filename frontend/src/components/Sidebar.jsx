import React from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import {
  Activity,
  BarChart3,
  Boxes,
  Clock,
  LogOut,
  ReceiptText,
  ShoppingCart,
  Workflow,
  X,
} from 'lucide-react'
import { getUserInitials, useAuth } from '../context/AuthContext'

const ROLE_BADGE_STYLES = {
  Admin: 'bg-[#111827] text-white',
  'Store Manager': 'bg-[#FFF7ED] text-[#C2410C] border border-[#FED7AA]',
  Cashier: 'bg-[#F0FDF4] text-[#15803D] border border-[#BBF7D0]',
}

const NAV_SECTIONS = [
  {
    title: 'Sales & Checkout',
    items: [
      { id: 'pos', path: '/pos', label: 'Point of Sale', icon: ShoppingCart },
    ],
  },
  {
    title: 'Live Operations',
    items: [
      { id: 'stream', path: '/live-overview', label: 'Live Overview', icon: Activity, badge: 'LIVE' },
      { id: 'live_bills', path: '/transactions', label: 'Recent Transactions', icon: ReceiptText },
    ],
  },
  {
    title: 'Analytics & Catalog',
    items: [
      { id: 'batch', path: '/sales-analytics', label: 'Sales Analytics', icon: BarChart3 },
      { id: 'inventory', path: '/inventory', label: 'Inventory', icon: Boxes },
      { id: 'sales_history', path: '/orders', label: 'Order History', icon: Clock },
    ],
  },
  {
    title: 'System & Data',
    items: [
      { id: 'pipeline', path: '/data-sync', label: 'Data Sync', icon: Workflow },
    ],
  },
]

function NovaMartLogo() {
  return (
    <div className="relative flex h-11 w-11 items-center justify-center shrink-0 overflow-hidden rounded-lg bg-white">
      <img
        src="/logo.png"
        alt="NovaMart"
        className="h-full w-full object-contain scale-110"
      />
    </div>
  )
}

export default function Sidebar({ activePage, onSelectPage, mobileOpen, onCloseMobile }) {
  const { user, canAccessPage, logout } = useAuth()
  const navigate = useNavigate()

  const handleSelect = (id) => {
    onSelectPage?.(id)
    if (onCloseMobile) onCloseMobile()
  }

  const visibleSections = NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) => canAccessPage(item.id)),
  })).filter((section) => section.items.length > 0)

  const initials = getUserInitials(user?.name)
  const roleBadgeClass = ROLE_BADGE_STYLES[user?.role] || ROLE_BADGE_STYLES.Cashier

  const sidebarContent = (
    <aside className="flex h-full w-[260px] flex-col bg-white border-r border-[#E5E7EB]">
      {/* Brand header */}
      <div className="flex items-center justify-between px-5 h-16 border-b border-[#E5E7EB] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <NovaMartLogo />
          <div className="min-w-0">
            <h1 className="text-[16px] font-bold tracking-tight text-[#111827] leading-tight truncate">
              NovaMart
            </h1>
            <p className="text-[11px] font-medium text-[#6B7280] leading-tight">
              Store Console
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F5F6F8] hover:text-[#111827]"
          aria-label="Close navigation"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Logged-in user profile card */}
      <div className="px-4 pt-4 pb-2 shrink-0">
        <div className="flex items-center gap-3 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#FFF7ED] text-[#F97316] font-bold text-xs border border-[#FED7AA] shrink-0">
            {initials}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-[#111827] truncate">
              {user?.name || 'Store User'}
            </p>
            <div className="mt-1 flex items-center gap-1.5">
              <span
                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[9px] font-bold tracking-wide ${roleBadgeClass}`}
              >
                {user?.role || 'Cashier'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Navigation sections (filtered by active user role; empty sections hidden) */}
      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-5">
        {visibleSections.map((section) => (
          <div key={section.title}>
            <p className="px-3 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#6B7280]">
              {section.title}
            </p>
            <div className="space-y-0.5">
              {section.items.map((item) => {
                const Icon = item.icon
                return (
                  <NavLink
                    key={item.id}
                    to={item.path}
                    onClick={() => handleSelect(item.id)}
                    className={({ isActive }) => {
                      const active = isActive || activePage === item.id
                      return `group relative w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] font-medium transition-all ${
                        active
                          ? 'bg-[#FFF7ED] text-[#F97316] font-semibold'
                          : 'text-[#374151] hover:bg-[#F5F6F8] hover:text-[#111827]'
                      }`
                    }}
                  >
                    {({ isActive }) => {
                      const active = isActive || activePage === item.id
                      return (
                        <>
                          {active && (
                            <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[#F97316]" />
                          )}
                          <Icon
                            className={`h-[18px] w-[18px] shrink-0 transition-colors ${
                              active ? 'text-[#F97316]' : 'text-[#6B7280] group-hover:text-[#111827]'
                            }`}
                          />
                          <span className="truncate flex-1 text-left">{item.label}</span>
                          {item.badge && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#F0FDF4] px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-[#16A34A] border border-[#BBF7D0]">
                              <span className="h-1.5 w-1.5 rounded-full bg-[#16A34A]" />
                              {item.badge}
                            </span>
                          )}
                        </>
                      )
                    }}
                  </NavLink>
                )
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Logout + Footer note */}
      <div className="border-t border-[#E5E7EB] px-3 py-3 space-y-2.5 shrink-0">
        <button
          type="button"
          onClick={() => {
            if (onCloseMobile) onCloseMobile()
            logout()
            navigate('/login', { replace: true })
          }}
          className="w-full flex items-center justify-center gap-2 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2 text-[12px] font-semibold text-[#374151] hover:border-red-200 hover:bg-red-50 hover:text-[#EF4444] transition-colors"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sign Out
        </button>

        <div className="px-1">
          <div className="flex items-center justify-between text-[11px] text-[#6B7280]">
            <span>NovaMart Console</span>
            <span className="inline-flex items-center gap-1 font-medium text-[#16A34A]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#16A34A]" />
              Ready
            </span>
          </div>
          <p className="mt-0.5 text-[10px] text-[#9CA3AF]">
            Manual refresh enabled • No auto-polling
          </p>
        </div>
      </div>
    </aside>
  )

  return (
    <>
      {/* Desktop rail */}
      <div className="hidden lg:block h-full shrink-0 no-print">{sidebarContent}</div>

      {/* Mobile overlay drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden no-print">
          <div
            className="absolute inset-0 bg-[#111827]/40 backdrop-blur-[1px]"
            onClick={onCloseMobile}
          />
          <div className="relative h-full w-[260px] shadow-xl">{sidebarContent}</div>
        </div>
      )}
    </>
  )
}
