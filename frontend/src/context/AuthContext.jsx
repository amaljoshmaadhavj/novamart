import React, { createContext, useCallback, useContext, useMemo, useState } from 'react'

export const USERS_STORAGE_KEY = 'novamart_mock_users'
export const SESSION_STORAGE_KEY = 'novamart_session'

export const ROLES = ['Cashier', 'Store Manager', 'Admin']

export const ROLE_ALLOWED_PAGES = {
  Cashier: ['pos', 'live_bills'],
  'Store Manager': ['pos', 'stream', 'live_bills', 'batch', 'inventory', 'sales_history'],
  Admin: ['pos', 'stream', 'live_bills', 'batch', 'inventory', 'sales_history', 'pipeline'],
}

export const DEMO_ACCOUNTS = [
  {
    name: 'Store Admin',
    email: 'admin@novamart.in',
    password: 'admin123',
    role: 'Admin',
  },
  {
    name: 'Store Manager',
    email: 'manager@novamart.in',
    password: 'manager123',
    role: 'Store Manager',
  },
  {
    name: 'POS Cashier',
    email: 'cashier@novamart.in',
    password: 'cashier123',
    role: 'Cashier',
  },
]

function sanitizeUser(user) {
  return {
    id: user.id || user.email.toLowerCase(),
    name: user.name,
    email: user.email.toLowerCase(),
    role: ROLES.includes(user.role) ? user.role : 'Cashier',
  }
}

function loadUsers() {
  let stored = []
  try {
    const raw = localStorage.getItem(USERS_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) stored = parsed
    }
  } catch {
    stored = []
  }

  // Ensure the 3 seeded demo accounts are always present without overwriting user-added accounts.
  const byEmail = new Map()
  DEMO_ACCOUNTS.forEach((acc) => {
    byEmail.set(acc.email.toLowerCase(), { ...acc })
  })
  stored.forEach((u) => {
    if (u && typeof u.email === 'string') {
      const key = u.email.trim().toLowerCase()
      if (!byEmail.has(key)) {
        byEmail.set(key, {
          name: String(u.name || key.split('@')[0]),
          email: key,
          password: String(u.password || ''),
          role: ROLES.includes(u.role) ? u.role : 'Cashier',
        })
      }
    }
  })

  const merged = Array.from(byEmail.values())
  try {
    localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(merged))
  } catch {
    // Ignore storage quota errors
  }
  return merged
}

function loadSession() {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || !parsed.email || !parsed.role) return null
    return sanitizeUser(parsed)
  } catch {
    return null
  }
}

export function getUserInitials(name) {
  const parts = String(name || 'NM')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (parts.length === 0) return 'NM'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

export function canRoleAccessPage(role, pageId) {
  const allowed = ROLE_ALLOWED_PAGES[role] || ROLE_ALLOWED_PAGES.Cashier
  return allowed.includes(pageId)
}

export function canRoleUseAIChat(role) {
  return role === 'Store Manager' || role === 'Admin'
}

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => loadSession())

  const persistSession = useCallback((nextUser) => {
    const safe = sanitizeUser(nextUser)
    setUser(safe)
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(safe))
    } catch {
      // Ignore storage errors
    }
    return safe
  }, [])

  const login = useCallback(
    (email, password) => {
      const normalizedEmail = String(email || '').trim().toLowerCase()
      const rawPassword = String(password || '')

      if (!normalizedEmail || !rawPassword) {
        return { ok: false, error: 'Please enter both email and password.' }
      }

      const users = loadUsers()
      const match = users.find((u) => u.email.toLowerCase() === normalizedEmail)
      if (!match || match.password !== rawPassword) {
        return { ok: false, error: 'Invalid email or password. Try one of the Quick Demo Login buttons below.' }
      }

      return { ok: true, user: persistSession(match) }
    },
    [persistSession],
  )

  const signup = useCallback(
    ({ name, email, password, role }) => {
      const cleanName = String(name || '').trim()
      const normalizedEmail = String(email || '').trim().toLowerCase()
      const rawPassword = String(password || '')
      const cleanRole = ROLES.includes(role) ? role : 'Cashier'

      if (cleanName.length < 2) {
        return { ok: false, error: 'Please enter your full name (at least 2 characters).' }
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
        return { ok: false, error: 'Please enter a valid email address.' }
      }
      if (rawPassword.length < 6) {
        return { ok: false, error: 'Password must be at least 6 characters.' }
      }

      const users = loadUsers()
      if (users.some((u) => u.email.toLowerCase() === normalizedEmail)) {
        return { ok: false, error: 'An account with this email already exists. Please sign in instead.' }
      }

      const newAccount = {
        name: cleanName,
        email: normalizedEmail,
        password: rawPassword,
        role: cleanRole,
      }
      const nextUsers = [...users, newAccount]
      try {
        localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(nextUsers))
      } catch {
        return { ok: false, error: 'Could not save account in browser storage.' }
      }

      return { ok: true, user: persistSession(newAccount) }
    },
    [persistSession],
  )

  const logout = useCallback(() => {
    setUser(null)
    try {
      localStorage.removeItem(SESSION_STORAGE_KEY)
    } catch {
      // Ignore storage errors
    }
  }, [])

  const canAccessPage = useCallback(
    (pageId) => (user ? canRoleAccessPage(user.role, pageId) : false),
    [user],
  )

  const canUseAIChat = useMemo(
    () => (user ? canRoleUseAIChat(user.role) : false),
    [user],
  )

  const value = useMemo(
    () => ({
      user,
      isAuthenticated: Boolean(user),
      login,
      signup,
      logout,
      canAccessPage,
      canUseAIChat,
    }),
    [user, login, signup, logout, canAccessPage, canUseAIChat],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider')
  }
  return ctx
}
