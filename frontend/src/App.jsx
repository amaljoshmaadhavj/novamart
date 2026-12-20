import React, { useCallback, useEffect, useState } from 'react'
import { api } from './api'
import Sidebar from './components/Sidebar'
import TopBar from './components/TopBar'
import FloatingAIChat from './components/FloatingAIChat'
import POSBilling from './pages/POSBilling'
import StreamDashboard from './pages/StreamDashboard'
import BatchDashboard from './pages/BatchDashboard'
import Inventory from './pages/Inventory'
import SalesHistory from './pages/SalesHistory'
import PipelineControl from './pages/PipelineControl'

export default function App() {
  const [activePage, setActivePage] = useState('pos')
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [globalSearch, setGlobalSearch] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [health, setHealth] = useState(null)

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

  const handlePageSelect = useCallback((pageId) => {
    setActivePage(pageId)
    setGlobalSearch('')
  }, [])

  const renderPage = () => {
    switch (activePage) {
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
            onNavigateBills={() => setActivePage('live_bills')}
          />
        )
      case 'live_bills':
        return (
          <StreamDashboard
            view="bills"
            globalSearch={globalSearch}
            refreshTick={refreshTick}
            onRefreshingChange={setIsRefreshing}
            onNavigateOverview={() => setActivePage('stream')}
          />
        )
      case 'batch':
        return (
          <BatchDashboard
            refreshTick={refreshTick}
            onRefreshingChange={setIsRefreshing}
            onNavigate={setActivePage}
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

        <main className="flex-1 overflow-y-auto p-4 lg:p-5">
          {renderPage()}
        </main>
      </div>

      <FloatingAIChat />
    </div>
  )
}
