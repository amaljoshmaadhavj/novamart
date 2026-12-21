import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react'
import { api } from './api'
import { AuthProvider, useAuth } from './context/AuthContext'
import Sidebar from './components/Sidebar'
import TopBar from './components/TopBar'
import FloatingAIChat from './components/FloatingAIChat'
import AuthPage from './pages/AuthPage'
import POSBilling from './pages/POSBilling'

// Lazy-load secondary & Recharts-heavy pages so the initial POS checkout renders immediately.
const StreamDashboard = lazy(() => import('./pages/StreamDashboard'))
const BatchDashboard = lazy(() => import('./pages/BatchDashboard'))
const Inventory = lazy(() => import('./pages/Inventory'))
const SalesHistory = lazy(() => import('./pages/SalesHistory'))
const PipelineControl = lazy(() => import('./pages/PipelineControl'))

function PageFallbackSkeleton() {
  return (
    <div className="space-y-4 animate-pulse">
      <div className="h-16 rounded-2xl border border-[#E5E7EB] bg-white" />
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-24 rounded-2xl border border-[#E5E7EB] bg-white p-4">
            <div className="h-3 w-24 rounded bg-[#F3F4F6]" />
            <div className="mt-3 h-6 w-32 rounded bg-[#F3F4F6]" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 h-72 rounded-2xl border border-[#E5E7EB] bg-white" />
        <div className="h-72 rounded-2xl border border-[#E5E7EB] bg-white" />
      </div>
    </div>
  )
}

function AuthenticatedConsole() {
  const { user, canAccessPage, canUseAIChat } = useAuth()
  const [activePage, setActivePage] = useState('pos')
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [globalSearch, setGlobalSearch] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [health, setHealth] = useState(null)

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
            onNavigateBills={canAccessPage('live_bills') ? () => handlePageSelect('live_bills') : undefined}
          />
        )
      case 'live_bills':
        return (
          <StreamDashboard
            view="bills"
            globalSearch={globalSearch}
            refreshTick={refreshTick}
            onRefreshingChange={setIsRefreshing}
            onNavigateOverview={canAccessPage('stream') ? () => handlePageSelect('stream') : undefined}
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
          <Suspense fallback={<PageFallbackSkeleton />}>
            {renderPage()}
          </Suspense>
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
