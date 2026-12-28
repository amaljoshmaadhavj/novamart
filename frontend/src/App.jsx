import React, { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import { AuthProvider, useAuth } from './context/AuthContext'
import Sidebar from './components/Sidebar'
import TopBar from './components/TopBar'
import FloatingAIChat from './components/FloatingAIChat'
import AuthPage from './pages/AuthPage'
import POSBilling from './pages/POSBilling'
import StreamDashboard from './pages/StreamDashboard'
import BatchDashboard from './pages/BatchDashboard'
import Inventory from './pages/Inventory'
import SalesHistory from './pages/SalesHistory'
import PipelineControl from './pages/PipelineControl'

function AuthenticatedConsole() {
  const { user, canAccessPage, canUseAIChat } = useAuth()
  const [activePage, setActivePage] = useState('pos')
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [globalSearch, setGlobalSearch] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [health, setHealth] = useState(null)
  const prefetchedRef = useRef(false)

  // Guard restricted routes: always bounce unauthorized page selections back to Point of Sale.
  useEffect(() => {
    if (!canAccessPage(activePage)) {
      setActivePage('pos')
    }
  }, [user, activePage, canAccessPage])

  // Lightweight local FastAPI health check on mount (does NOT query Redshift).
  const fetchHealth = useCallback(async () => {
    try {
      const data = await api.getHealth()
      setHealth(data)
    } catch {
      setHealth({ status: 'offline' })
    }
  }, [])

  useEffect(() => {
    fetchHealth()
  }, [fetchHealth])

  // Single quiet prefetch for POS catalog & meta after login if not yet in sessionStorage.
  // Deduplicated via api.js so POSBilling never triggers a duplicate Redshift query.
  useEffect(() => {
    if (prefetchedRef.current) return
    prefetchedRef.current = true
    if (!api.peekProducts()) {
      api.getProducts().catch(() => {})
    }
    if (!api.peekPosMeta()) {
      api.getPosMeta().catch(() => {})
    }
  }, [])

  const handleManualRefresh = useCallback(() => {
    setRefreshTick((t) => t + 1)
    fetchHealth()
  }, [fetchHealth])

  const handlePageSelect = useCallback(
    (pageId) => {
      setActivePage(canAccessPage(pageId) ? pageId : 'pos')
      setGlobalSearch('')
    },
    [canAccessPage],
  )

  const effectivePage = canAccessPage(activePage) ? activePage : 'pos'

  const renderPage = () => {
    switch (effectivePage) {
      case 'pos':
        return (
          <POSBilling
            globalSearch={globalSearch}
            refreshTick={refreshTick}
            onRefreshingChange={setIsRefreshing}
          />
        )
      case 'stream':
        return (
          <StreamDashboard
            view="overview"
            globalSearch={globalSearch}
            refreshTick={refreshTick}
            onRefreshingChange={setIsRefreshing}
            onNavigateBills={
              canAccessPage('live_bills') ? () => handlePageSelect('live_bills') : undefined
            }
          />
        )
      case 'live_bills':
        return (
          <StreamDashboard
            view="bills"
            globalSearch={globalSearch}
            refreshTick={refreshTick}
            onRefreshingChange={setIsRefreshing}
            onNavigateOverview={
              canAccessPage('stream') ? () => handlePageSelect('stream') : undefined
            }
          />
        )
      case 'batch':
        return (
          <BatchDashboard
            refreshTick={refreshTick}
            onRefreshingChange={setIsRefreshing}
            onNavigate={handlePageSelect}
            canAccessSync={canAccessPage('pipeline')}
          />
        )
      case 'inventory':
        return (
          <Inventory
            globalSearch={globalSearch}
            refreshTick={refreshTick}
            onRefreshingChange={setIsRefreshing}
          />
        )
      case 'sales_history':
        return (
          <SalesHistory
            globalSearch={globalSearch}
            refreshTick={refreshTick}
            onRefreshingChange={setIsRefreshing}
          />
        )
      case 'pipeline':
        return (
          <PipelineControl
            refreshTick={refreshTick}
            onRefreshingChange={setIsRefreshing}
          />
        )
      default:
        return (
          <POSBilling
            globalSearch={globalSearch}
            refreshTick={refreshTick}
            onRefreshingChange={setIsRefreshing}
          />
        )
    }
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#F5F6F8]">
      <Sidebar
        activePage={effectivePage}
        onSelectPage={handlePageSelect}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex flex-1 flex-col min-w-0 h-full overflow-hidden">
        <TopBar
          activePage={effectivePage}
          globalSearch={globalSearch}
          onGlobalSearchChange={setGlobalSearch}
          onRefresh={handleManualRefresh}
          isRefreshing={isRefreshing}
          health={health}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main
          className={
            effectivePage === 'pos'
              ? canUseAIChat
                ? 'flex-1 min-h-0 overflow-y-auto xl:overflow-hidden p-3 lg:p-3.5 xl:pb-[60px]'
                : 'flex-1 min-h-0 overflow-y-auto xl:overflow-hidden p-3 lg:p-3.5'
              : canUseAIChat
                ? 'flex-1 min-h-0 overflow-y-auto p-4 lg:p-5 pb-24'
                : 'flex-1 min-h-0 overflow-y-auto p-4 lg:p-5 pb-6'
          }
        >
          {renderPage()}
        </main>
      </div>

      {/* Floating AI Chat strictly restricted to Store Manager and Admin roles */}
      {canUseAIChat && <FloatingAIChat compact={effectivePage === 'pos'} />}
    </div>
  )
}

function AppGate() {
  const { isAuthenticated } = useAuth()
  return isAuthenticated ? <AuthenticatedConsole /> : <AuthPage />
}

export default function App() {
  return (
    <AuthProvider>
      <AppGate />
    </AuthProvider>
  )
}
