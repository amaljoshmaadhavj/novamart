import React, { useCallback, useEffect, useRef, useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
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

export const PAGE_ROUTES = {
  pos: '/pos',
  stream: '/live-overview',
  live_bills: '/transactions',
  batch: '/sales-analytics',
  inventory: '/inventory',
  sales_history: '/orders',
  pipeline: '/data-sync',
}

const PATH_TO_PAGE = Object.fromEntries(
  Object.entries(PAGE_ROUTES).map(([id, path]) => [path, id]),
)

function RoleRoute({ pageId, children }) {
  const { canAccessPage } = useAuth()
  if (!canAccessPage(pageId)) {
    return <Navigate to="/pos" replace />
  }
  return children
}

function AuthenticatedShell() {
  const { canAccessPage, canUseAIChat } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [globalSearch, setGlobalSearch] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [health, setHealth] = useState(null)
  const prefetchedRef = useRef(false)

  const activePage = PATH_TO_PAGE[location.pathname] || 'pos'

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
      const targetPage = canAccessPage(pageId) ? pageId : 'pos'
      navigate(PAGE_ROUTES[targetPage] || '/pos')
      setGlobalSearch('')
    },
    [canAccessPage, navigate],
  )

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#F5F6F8]">
      <Sidebar
        activePage={activePage}
        onSelectPage={handlePageSelect}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex flex-1 flex-col min-w-0 h-full overflow-hidden">
        <TopBar
          activePage={activePage}
          globalSearch={globalSearch}
          onGlobalSearchChange={setGlobalSearch}
          onRefresh={handleManualRefresh}
          isRefreshing={isRefreshing}
          health={health}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        <main
          className={
            activePage === 'pos'
              ? canUseAIChat
                ? 'flex-1 min-h-0 overflow-y-auto xl:overflow-hidden p-3 lg:p-3.5 xl:pb-[60px]'
                : 'flex-1 min-h-0 overflow-y-auto xl:overflow-hidden p-3 lg:p-3.5'
              : canUseAIChat
                ? 'flex-1 min-h-0 overflow-y-auto p-4 lg:p-5 pb-24'
                : 'flex-1 min-h-0 overflow-y-auto p-4 lg:p-5 pb-6'
          }
        >
          <Routes>
            <Route path="/" element={<Navigate to="/pos" replace />} />
            <Route path="/login" element={<Navigate to="/pos" replace />} />
            <Route
              path="/pos"
              element={
                <POSBilling
                  globalSearch={globalSearch}
                  refreshTick={refreshTick}
                  onRefreshingChange={setIsRefreshing}
                />
              }
            />
            <Route
              path="/live-overview"
              element={
                <RoleRoute pageId="stream">
                  <StreamDashboard
                    view="overview"
                    globalSearch={globalSearch}
                    refreshTick={refreshTick}
                    onRefreshingChange={setIsRefreshing}
                    onNavigateBills={
                      canAccessPage('live_bills') ? () => handlePageSelect('live_bills') : undefined
                    }
                  />
                </RoleRoute>
              }
            />
            <Route
              path="/transactions"
              element={
                <RoleRoute pageId="live_bills">
                  <StreamDashboard
                    view="bills"
                    globalSearch={globalSearch}
                    refreshTick={refreshTick}
                    onRefreshingChange={setIsRefreshing}
                    onNavigateOverview={
                      canAccessPage('stream') ? () => handlePageSelect('stream') : undefined
                    }
                  />
                </RoleRoute>
              }
            />
            <Route
              path="/sales-analytics"
              element={
                <RoleRoute pageId="batch">
                  <BatchDashboard
                    refreshTick={refreshTick}
                    onRefreshingChange={setIsRefreshing}
                    onNavigate={handlePageSelect}
                    canAccessSync={canAccessPage('pipeline')}
                  />
                </RoleRoute>
              }
            />
            <Route
              path="/inventory"
              element={
                <RoleRoute pageId="inventory">
                  <Inventory
                    globalSearch={globalSearch}
                    refreshTick={refreshTick}
                    onRefreshingChange={setIsRefreshing}
                  />
                </RoleRoute>
              }
            />
            <Route
              path="/orders"
              element={
                <RoleRoute pageId="sales_history">
                  <SalesHistory
                    globalSearch={globalSearch}
                    refreshTick={refreshTick}
                    onRefreshingChange={setIsRefreshing}
                  />
                </RoleRoute>
              }
            />
            <Route
              path="/data-sync"
              element={
                <RoleRoute pageId="pipeline">
                  <PipelineControl
                    refreshTick={refreshTick}
                    onRefreshingChange={setIsRefreshing}
                  />
                </RoleRoute>
              }
            />
            <Route path="*" element={<Navigate to="/pos" replace />} />
          </Routes>
        </main>
      </div>

      {/* Floating AI Chat strictly restricted to Store Manager and Admin roles */}
      {canUseAIChat && <FloatingAIChat compact={activePage === 'pos'} />}
    </div>
  )
}

function AppRoutes() {
  const { isAuthenticated } = useAuth()

  if (!isAuthenticated) {
    return (
      <Routes>
        <Route path="/login" element={<AuthPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    )
  }

  return <AuthenticatedShell />
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  )
}
