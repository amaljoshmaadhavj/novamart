import React, { useState } from 'react'
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  User,
  UserCog,
} from 'lucide-react'
import { DEMO_ACCOUNTS, ROLES, useAuth } from '../context/AuthContext'

function NovaMartHexLogo({ size = 'md' }) {
  const dim = size === 'lg' ? 'h-12 w-12' : 'h-10 w-10'
  return (
    <div className={`relative flex ${dim} items-center justify-center shrink-0`}>
      <svg viewBox="0 0 40 40" className={dim} aria-hidden="true">
        <path d="M20 2L35.588 11V29L20 38L4.412 29V11L20 2Z" fill="#F97316" />
        <path
          d="M20 6L32.124 13V27L20 34L7.876 27V13L20 6Z"
          fill="none"
          stroke="rgba(255,255,255,0.34)"
          strokeWidth="1.2"
        />
        <path
          d="M13.5 26V14H16.6L23.4 22.3V14H26.5V26H23.4L16.6 17.7V26H13.5Z"
          fill="#FFFFFF"
        />
      </svg>
    </div>
  )
}

const DEMO_META = {
  Admin: {
    label: 'Admin',
    desc: 'Full access',
    pill: 'bg-[#111827] text-white hover:bg-[#1F2937] border-[#111827]',
    descClass: 'text-gray-300',
  },
  'Store Manager': {
    label: 'Manager',
    desc: 'Sales & inventory',
    pill: 'bg-[#F97316] text-white hover:bg-[#EA580C] border-[#F97316]',
    descClass: 'text-orange-100',
  },
  Cashier: {
    label: 'Cashier',
    desc: 'POS & recent orders',
    pill: 'bg-[#16A34A] text-white hover:bg-[#15803D] border-[#16A34A]',
    descClass: 'text-emerald-100',
  },
}

const HIGHLIGHTS = [
  { icon: ShoppingCart, text: 'Fast GST checkout with instant order sync & receipts' },
  { icon: BarChart3, text: 'Live operations metrics & historical sales analytics' },
  { icon: Sparkles, text: 'Built-in AI assistant for Manager & Admin insights' },
]

export default function AuthPage() {
  const { login, signup } = useAuth()
  const [mode, setMode] = useState('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState('Cashier')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')

  const switchMode = (nextMode) => {
    setMode(nextMode)
    setError('')
  }

  const handleSubmit = (e) => {
    e.preventDefault()
    setError('')

    const result =
      mode === 'login'
        ? login(email, password)
        : signup({ name, email, password, role })

    if (!result.ok) {
      setError(result.error)
    }
  }

  const handleQuickDemo = (account) => {
    setError('')
    setEmail(account.email)
    setPassword(account.password)
    const result = login(account.email, account.password)
    if (!result.ok) {
      setError(result.error)
    }
  }

  return (
    <div className="min-h-screen w-full bg-[#F5F6F8] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-[900px] grid grid-cols-1 md:grid-cols-12 rounded-2xl border border-[#E5E7EB] bg-white shadow-card overflow-hidden">
        {/* Left Brand Panel */}
        <div className="md:col-span-5 bg-[#111827] text-white p-7 sm:p-8 flex flex-col justify-between relative overflow-hidden">
          {/* Subtle orange radial accent */}
          <div
            className="pointer-events-none absolute -top-20 -right-20 h-56 w-56 rounded-full bg-[#F97316]/20 blur-3xl"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute -bottom-24 -left-16 h-56 w-56 rounded-full bg-[#16A34A]/15 blur-3xl"
            aria-hidden="true"
          />

          <div className="relative z-10">
            <div className="flex items-center gap-3">
              <NovaMartHexLogo size="lg" />
              <div>
                <h1 className="text-[20px] font-extrabold tracking-tight leading-tight">
                  NovaMart
                </h1>
                <p className="text-[11px] font-medium text-gray-400">Store Console</p>
              </div>
            </div>

            <h2 className="mt-8 text-[22px] font-bold tracking-tight leading-snug">
              GST Billing &amp; Live Retail Analytics
            </h2>
            <p className="mt-2.5 text-[13px] text-gray-400 leading-relaxed">
              Sign in with your store role to access point-of-sale checkout, real-time sales monitoring, and inventory analytics.
            </p>

            <div className="mt-7 space-y-3.5">
              {HIGHLIGHTS.map((item) => {
                const Icon = item.icon
                return (
                  <div key={item.text} className="flex items-start gap-2.5">
                    <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-[#F97316] shrink-0 mt-0.5">
                      <Icon className="h-3.5 w-3.5" />
                    </div>
                    <p className="text-[12px] text-gray-300 leading-snug">{item.text}</p>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="relative z-10 mt-8 pt-4 border-t border-white/10 flex items-center gap-2 text-[11px] text-gray-400">
            <ShieldCheck className="h-4 w-4 text-[#16A34A] shrink-0" />
            <span>Role-based workspace • Stored locally in browser</span>
          </div>
        </div>

        {/* Right Form Panel */}
        <div className="md:col-span-7 p-6 sm:p-8 flex flex-col justify-center">
          {/* Login / Sign Up Toggle */}
          <div className="flex rounded-xl border border-[#E5E7EB] bg-[#F5F6F8] p-1 mb-6">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`flex-1 rounded-lg py-2 text-[13px] font-semibold transition-all ${
                mode === 'login'
                  ? 'bg-white text-[#111827] shadow-sm'
                  : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => switchMode('signup')}
              className={`flex-1 rounded-lg py-2 text-[13px] font-semibold transition-all ${
                mode === 'signup'
                  ? 'bg-white text-[#111827] shadow-sm'
                  : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              Create Account
            </button>
          </div>

          <div className="mb-5">
            <h3 className="text-[19px] font-bold text-[#111827] leading-tight">
              {mode === 'login' ? 'Welcome back' : 'Create a store account'}
            </h3>
            <p className="mt-1 text-[12px] text-[#6B7280]">
              {mode === 'login'
                ? 'Enter your credentials or pick a demo role below to get started.'
                : 'Register a local profile and start using NovaMart immediately.'}
            </p>
          </div>

          {error && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12px] text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#EF4444]" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === 'signup' && (
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#374151]">
                  Full Name
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Priya Nair"
                    autoComplete="name"
                    className="w-full h-10 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] pl-9 pr-3 text-[13px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#F97316] focus:bg-white focus:ring-2 focus:ring-[#F97316]/15"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#374151]">
                Email Address
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@novamart.in"
                  autoComplete="email"
                  className="w-full h-10 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] pl-9 pr-3 text-[13px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#F97316] focus:bg-white focus:ring-2 focus:ring-[#F97316]/15"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[#374151]">
                Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'signup' ? 'Minimum 6 characters' : 'Enter your password'}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  className="w-full h-10 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] pl-9 pr-10 text-[13px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#F97316] focus:bg-white focus:ring-2 focus:ring-[#F97316]/15"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#374151]"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {mode === 'signup' && (
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#374151]">
                  Store Role
                </label>
                <div className="relative">
                  <UserCog className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className="w-full h-10 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] pl-9 pr-3 text-[13px] font-medium text-[#111827] focus:outline-none focus:border-[#F97316] focus:bg-white focus:ring-2 focus:ring-[#F97316]/15"
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
                <p className="mt-1 text-[10px] text-[#6B7280]">
                  {role === 'Cashier' && 'Access: Point of Sale & Recent Transactions'}
                  {role === 'Store Manager' &&
                    'Access: Point of Sale, Live Overview, Recent Transactions, Sales Analytics, Inventory & Order History'}
                  {role === 'Admin' && 'Access: Full console access including Data Sync & AI Assistant'}
                </p>
              </div>
            )}

            <button
              type="submit"
              className="mt-1 w-full h-10 rounded-xl bg-[#F97316] text-[13px] font-bold text-white shadow-sm hover:bg-[#EA580C] active:scale-[0.99] transition-all"
            >
              {mode === 'login' ? 'Sign In to Console' : 'Create Account & Sign In'}
            </button>
          </form>

          {/* Quick Demo Login pills on Login view */}
          {mode === 'login' && (
            <div className="mt-6 pt-5 border-t border-[#E5E7EB]">
              <div className="flex items-center justify-between mb-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280]">
                  Quick Demo Login
                </p>
                <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#16A34A]">
                  <CheckCircle2 className="h-3 w-3" />
                  1-click access
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {DEMO_ACCOUNTS.map((acc) => {
                  const meta = DEMO_META[acc.role]
                  return (
                    <button
                      key={acc.email}
                      type="button"
                      onClick={() => handleQuickDemo(acc)}
                      className={`rounded-xl border px-2.5 py-2 text-center transition-all ${meta.pill}`}
                      title={`Sign in as ${acc.email}`}
                    >
                      <div className="text-[12px] font-bold leading-tight">{meta.label}</div>
                      <div className={`text-[9px] leading-tight mt-0.5 truncate ${meta.descClass}`}>
                        {meta.desc}
                      </div>
                    </button>
                  )
                })}
              </div>
              <p className="mt-3 text-center text-[10px] text-[#9CA3AF]">
                Demo auth only — no database or backend login calls are made.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
