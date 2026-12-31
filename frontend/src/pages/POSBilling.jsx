import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Bookmark,
  Clock,
  CreditCard,
  Loader2,
  Minus,
  PackageOpen,
  Phone,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  ShoppingBag,
  Smartphone,
  Store,
  Trash2,
  User,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react'
import { api, formatDateTime, formatINR } from '../api'
import ReceiptModal from '../components/ReceiptModal'

const DRAFTS_STORAGE_KEY = 'novamart_pos_drafts'
const CUSTOM_CUSTOMERS_KEY = 'novamart_custom_customers'

function loadCustomCustomers() {
  try {
    const raw = localStorage.getItem(CUSTOM_CUSTOMERS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function saveCustomCustomers(list) {
  try {
    localStorage.setItem(CUSTOM_CUSTOMERS_KEY, JSON.stringify(list))
  } catch {
    // Ignore storage errors
  }
}

function loadDrafts() {
  try {
    const raw = localStorage.getItem(DRAFTS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function saveDraftsToStorage(drafts) {
  try {
    localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(drafts))
  } catch {
    // Ignore storage quota errors
  }
}

function getEffectiveStock(product, selectedStoreKey) {
  if (!product) return { onHand: null, reorderLevel: null }
  const byStore = product.stock_by_store
  if (selectedStoreKey && byStore && Object.prototype.hasOwnProperty.call(byStore, String(selectedStoreKey))) {
    const s = byStore[String(selectedStoreKey)]
    return {
      onHand: s?.on_hand !== undefined && s?.on_hand !== null ? Number(s.on_hand) : null,
      reorderLevel: s?.reorder_level !== undefined && s?.reorder_level !== null ? Number(s.reorder_level) : 15,
    }
  }
  return {
    onHand: product.on_hand !== undefined && product.on_hand !== null ? Number(product.on_hand) : null,
    reorderLevel: product.reorder_level !== undefined && product.reorder_level !== null ? Number(product.reorder_level) : 15,
  }
}

function sortProductsAlphabetically(list) {
  return [...(list || [])].sort((a, b) =>
    String(a?.product_name || '').localeCompare(String(b?.product_name || ''), undefined, {
      sensitivity: 'base',
      numeric: true,
    }),
  )
}

const PAYMENT_OPTIONS = [
  { id: 'UPI', label: 'UPI', icon: Smartphone },
  { id: 'CARD', label: 'Card', icon: CreditCard },
  { id: 'CASH', label: 'Cash', icon: Wallet },
]

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100
}

function getCategoryAccent(category) {
  const palette = [
    'bg-orange-50 text-orange-700 border-orange-200',
    'bg-emerald-50 text-emerald-700 border-emerald-200',
    'bg-sky-50 text-sky-700 border-sky-200',
    'bg-amber-50 text-amber-700 border-amber-200',
    'bg-violet-50 text-violet-700 border-violet-200',
    'bg-rose-50 text-rose-700 border-rose-200',
  ]
  const str = String(category || 'General')
  let hash = 0
  for (let i = 0; i < str.length; i += 1) hash = (hash * 31 + str.charCodeAt(i)) % palette.length
  return palette[hash]
}

function DraftsModal({ open, drafts, onResume, onDelete, onClose }) {
  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#111827]/50 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Saved Draft Orders"
    >
      <div className="w-full max-w-lg max-h-[82vh] flex flex-col rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#E5E7EB] bg-[#F9FAFB] shrink-0">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#FFF7ED] text-[#F97316]">
              <Bookmark className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-[14px] font-bold text-[#111827] leading-tight">
                Held Carts / Drafts
              </h3>
              <p className="text-[11px] text-[#6B7280] tabular-nums">
                {drafts.length} saved {drafts.length === 1 ? 'draft' : 'drafts'} in browser
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#E5E7EB]/60 hover:text-[#111827]"
            aria-label="Close drafts"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-[#F5F6F8]/60">
          {drafts.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#D1D5DB] bg-white py-10 px-4 text-center">
              <Bookmark className="mx-auto h-8 w-8 text-[#D1D5DB]" />
              <p className="mt-2 text-xs font-semibold text-[#374151]">No saved drafts</p>
              <p className="mt-0.5 text-[11px] text-[#9CA3AF]">
                Click <strong>Save Draft</strong> while items are in the cart to hold a bill for later.
              </p>
            </div>
          ) : (
            drafts.map((draft) => (
              <div
                key={draft.id}
                className="rounded-xl border border-[#E5E7EB] bg-white p-3.5 shadow-sm flex items-start justify-between gap-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-bold text-[#111827] truncate">
                      {draft.customerName || 'Walk-in Customer'}
                    </span>
                    <span className="rounded-full bg-[#FFF7ED] border border-[#FED7AA] px-2 py-0.5 text-[9px] font-bold text-[#C2410C]">
                      {draft.paymentMode || 'UPI'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#6B7280] tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {formatDateTime(draft.savedAt)}
                    </span>
                    <span>•</span>
                    <span>
                      {draft.lineCount ?? draft.cart?.length ?? 0} lines ({draft.itemCount ?? 0} units)
                    </span>
                  </div>
                  <div className="text-[14px] font-extrabold text-[#F97316] tabular-nums">
                    {formatINR(draft.grandTotal)}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onResume(draft)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#F97316] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#EA580C] transition-colors"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Resume
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(draft.id)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#E5E7EB] text-[#EF4444] hover:bg-red-50 hover:border-red-200 transition-colors"
                    aria-label="Delete draft"
                    title="Delete draft"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}

function QuickAddCustomerModal({ open, onAdd, onClose }) {
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [error, setError] = useState('')
  const nameRef = useRef(null)

  useEffect(() => {
    if (open) {
      setName('')
      setPhone('')
      setError('')
      setTimeout(() => nameRef.current?.focus(), 60)
    }
  }, [open])

  if (!open) return null

  const handleSubmit = (e) => {
    e.preventDefault()
    const cleanName = name.trim()
    const cleanPhone = phone.trim()
    if (!cleanName) {
      setError('Customer name is required.')
      return
    }
    onAdd({ name: cleanName, phone: cleanPhone })
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#111827]/50 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Quick Add Customer"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#E5E7EB] bg-[#F9FAFB]">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#FFF7ED] text-[#F97316]">
              <UserPlus className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-[14px] font-bold text-[#111827] leading-tight">
                Quick Add Customer
              </h3>
              <p className="text-[10px] text-[#6B7280]">Saved locally as walk-in profile</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#6B7280] hover:bg-[#E5E7EB]/60 hover:text-[#111827]"
            aria-label="Close quick add customer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-700">
              {error}
            </div>
          )}
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#374151]">
              Name <span className="text-[#EF4444]">*</span>
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
              <input
                ref={nameRef}
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  if (error) setError('')
                }}
                placeholder="e.g. Rohan Nair"
                className="w-full h-9 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] pl-9 pr-3 text-[13px] text-[#111827] focus:outline-none focus:border-[#F97316] focus:bg-white focus:ring-2 focus:ring-[#F97316]/15"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#374151]">
              Phone <span className="text-[#9CA3AF] font-normal">(optional)</span>
            </label>
            <div className="relative">
              <Phone className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="e.g. 9876543210"
                className="w-full h-9 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] pl-9 pr-3 text-[13px] text-[#111827] tabular-nums focus:outline-none focus:border-[#F97316] focus:bg-white focus:ring-2 focus:ring-[#F97316]/15"
              />
            </div>
          </div>
        </div>

        <div className="flex gap-2 px-4 py-3 border-t border-[#E5E7EB] bg-[#F9FAFB]">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl border border-[#E5E7EB] bg-white px-3 py-2 text-[12px] font-semibold text-[#374151] hover:bg-[#F3F4F6]"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="flex-1 rounded-xl bg-[#F97316] px-3 py-2 text-[12px] font-bold text-white hover:bg-[#EA580C] shadow-sm"
          >
            Add Customer
          </button>
        </div>
      </form>
    </div>
  )
}

export default function POSBilling({ globalSearch, refreshTick, onRefreshingChange }) {
  const initialProducts = api.peekProducts()
  const initialMeta = api.peekPosMeta()

  const [products, setProducts] = useState(() =>
    initialProducts ? sortProductsAlphabetically(initialProducts.products) : [],
  )
  const [categories, setCategories] = useState(() => initialProducts?.categories || [])
  const [brands, setBrands] = useState(() => initialProducts?.brands || [])
  const [cacheInfo, setCacheInfo] = useState(() => ({
    cached: Boolean(initialProducts),
    table: initialProducts?.table_used || '',
    ttl: initialProducts?.cache_ttl_seconds || 300,
  }))
  const [stores, setStores] = useState(() => initialMeta?.stores || [])
  const [customers, setCustomers] = useState(() => initialMeta?.customers || [])

  const [loading, setLoading] = useState(() => !(initialProducts && initialMeta))
  const [error, setError] = useState('')

  const [search, setSearch] = useState('')
  const searchInputRef = useRef(null)
  const [scanFeedback, setScanFeedback] = useState(null)
  const scanTimerRef = useRef(null)
  const [selectedCategory, setSelectedCategory] = useState('All')
  const [selectedBrand, setSelectedBrand] = useState('All')

  // Order / Cart state
  const [customCustomers, setCustomCustomers] = useState(() => loadCustomCustomers())
  const [addCustomerOpen, setAddCustomerOpen] = useState(false)
  const [cart, setCart] = useState([])
  const [storeKey, setStoreKey] = useState(() =>
    initialMeta?.stores?.[0]?.store_key !== undefined
      ? String(initialMeta.stores[0].store_key)
      : '',
  )
  const [customerKey, setCustomerKey] = useState(() =>
    initialMeta?.customers?.[0]?.customer_key !== undefined
      ? String(initialMeta.customers[0].customer_key)
      : '',
  )
  const [paymentMode, setPaymentMode] = useState('UPI')
  const [draftSavedMsg, setDraftSavedMsg] = useState('')
  const [drafts, setDrafts] = useState(() => loadDrafts())
  const [draftsOpen, setDraftsOpen] = useState(false)

  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [receipt, setReceipt] = useState(null)
  const [autoPrint, setAutoPrint] = useState(false)

  const effectiveSearch = search || globalSearch || ''

  const loadCatalogAndMeta = useCallback(
    async (forceRefresh = false) => {
      const hasCachedBoth = Boolean(api.peekProducts() && api.peekPosMeta())
      if (!forceRefresh && hasCachedBoth) {
        const prodRes = await api.getProducts()
        const metaRes = await api.getPosMeta()
        setProducts(sortProductsAlphabetically(prodRes.products || []))
        setCategories(prodRes.categories || [])
        setBrands(prodRes.brands || [])
        setCacheInfo({
          cached: true,
          table: prodRes.table_used,
          ttl: prodRes.cache_ttl_seconds || 300,
        })
        const loadedStores = metaRes.stores || []
        const loadedCustomers = metaRes.customers || []
        setStores(loadedStores)
        setCustomers(loadedCustomers)
        setStoreKey((prev) => prev || String(loadedStores[0]?.store_key ?? 1))
        setCustomerKey((prev) => prev || String(loadedCustomers[0]?.customer_key ?? 0))
        setLoading(false)
        setError('')
        return
      }

      if (!hasCachedBoth || forceRefresh) {
        setLoading(!hasCachedBoth)
      }
      setError('')
      onRefreshingChange?.(true)
      try {
        const [prodRes, metaRes] = await Promise.all([
          api.getProducts(forceRefresh ? { refresh: 'true' } : {}),
          api.getPosMeta(forceRefresh ? { refresh: 'true' } : {}),
        ])
        setProducts(sortProductsAlphabetically(prodRes.products || []))
        setCategories(prodRes.categories || [])
        setBrands(prodRes.brands || [])
        setCacheInfo({
          cached: Boolean(prodRes.cached),
          table: prodRes.table_used,
          ttl: prodRes.cache_ttl_seconds || 300,
        })

        const loadedStores = metaRes.stores || []
        const loadedCustomers = metaRes.customers || []
        setStores(loadedStores)
        setCustomers(loadedCustomers)
        setStoreKey((prev) => prev || String(loadedStores[0]?.store_key ?? 1))
        setCustomerKey((prev) => prev || String(loadedCustomers[0]?.customer_key ?? 0))
      } catch (err) {
        setError(err.message || 'Failed to load product catalog.')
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
    loadCatalogAndMeta(isManualRefresh)
  }, [loadCatalogAndMeta, refreshTick])

  // Keep drafts synced across browser refreshes via localStorage (novamart_pos_drafts)
  useEffect(() => {
    setDrafts(loadDrafts())
  }, [])

  const filteredProducts = useMemo(() => {
    const q = effectiveSearch.trim().toLowerCase()
    return products.filter((p) => {
      if (selectedCategory !== 'All' && p.category !== selectedCategory) return false
      if (selectedBrand !== 'All' && p.brand !== selectedBrand) return false
      if (q) {
        const match =
          p.product_name.toLowerCase().includes(q) ||
          p.brand.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          String(p.product_key).toLowerCase().includes(q) ||
          (p.pack_size || '').toLowerCase().includes(q)
        if (!match) return false
      }
      return true
    })
  }, [products, effectiveSearch, selectedCategory, selectedBrand])

  const cartQtyByKey = useMemo(() => {
    const map = {}
    cart.forEach((item) => {
      map[String(item.product_key)] = item.quantity
    })
    return map
  }, [cart])

  const addToCart = (product) => {
    setSubmitError('')
    setCart((prev) => {
      const existing = prev.find((i) => String(i.product_key) === String(product.product_key))
      if (existing) {
        return prev.map((i) =>
          String(i.product_key) === String(product.product_key)
            ? { ...i, quantity: i.quantity + 1 }
            : i,
        )
      }
      return [
        ...prev,
        {
          product_key: product.product_key,
          product_name: product.product_name,
          brand: product.brand,
          pack_size: product.pack_size,
          unit_price: Number(product.unit_price),
          gst_rate_pct: Number(product.gst_rate_pct),
          quantity: 1,
          discount_pct: 0,
        },
      ]
    })
  }

  const updateQty = (productKey, delta) => {
    setCart((prev) =>
      prev
        .map((i) =>
          String(i.product_key) === String(productKey)
            ? { ...i, quantity: Math.max(0, i.quantity + delta) }
            : i,
        )
        .filter((i) => i.quantity > 0),
    )
  }

  const updateDiscount = (productKey, rawVal) => {
    const parsed = rawVal === '' ? 0 : Math.min(100, Math.max(0, Number(rawVal) || 0))
    setCart((prev) =>
      prev.map((i) =>
        String(i.product_key) === String(productKey) ? { ...i, discount_pct: parsed } : i,
      ),
    )
  }

  const removeItem = (productKey) => {
    setCart((prev) => prev.filter((i) => String(i.product_key) !== String(productKey)))
  }

  const clearCart = () => {
    setCart([])
    setSubmitError('')
  }

  const totals = useMemo(() => {
    let subtotal = 0
    let totalDiscount = 0
    let taxableAmount = 0
    let totalGst = 0
    let rawGrand = 0

    cart.forEach((item) => {
      const gross = round2(item.unit_price * item.quantity)
      const disc = round2((gross * item.discount_pct) / 100)
      const taxable = round2(gross - disc)
      const gst = round2((taxable * item.gst_rate_pct) / 100)
      const lineTotal = round2(taxable + gst)

      subtotal = round2(subtotal + gross)
      totalDiscount = round2(totalDiscount + disc)
      taxableAmount = round2(taxableAmount + taxable)
      totalGst = round2(totalGst + gst)
      rawGrand = round2(rawGrand + lineTotal)
    })

    const grandTotal = Math.round(rawGrand)
    const roundOff = round2(grandTotal - rawGrand)
    return {
      subtotal,
      totalDiscount,
      taxableAmount,
      totalGst,
      roundOff,
      grandTotal,
      itemCount: cart.reduce((acc, i) => acc + i.quantity, 0),
    }
  }, [cart])

  const allCustomers = useMemo(
    () => [...customCustomers, ...customers],
    [customCustomers, customers],
  )

  const handleAddCustomer = ({ name, phone }) => {
    const newCust = {
      customer_key: `walkin-${Date.now()}`,
      name,
      phone,
      label: phone ? `${name} • ${phone} (Walk-in)` : `${name} (Walk-in)`,
      isCustom: true,
    }
    const next = [newCust, ...customCustomers]
    setCustomCustomers(next)
    saveCustomCustomers(next)
    setCustomerKey(String(newCust.customer_key))
    setAddCustomerOpen(false)
    showScanFeedback('success', `Customer added: ${name}`)
  }

  const handleSaveDraft = () => {
    if (cart.length === 0) return
    const selectedStoreObj = stores.find((s) => String(s.store_key) === String(storeKey))
    const selectedCustObj = allCustomers.find((c) => String(c.customer_key) === String(customerKey))
    const newDraft = {
      id: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      savedAt: new Date().toISOString(),
      cart: cart.map((item) => ({ ...item })),
      storeKey: String(storeKey),
      storeLabel: selectedStoreObj?.label || `Store #${storeKey}`,
      customerKey: String(customerKey),
      customerName: selectedCustObj?.label || 'Walk-in Customer',
      paymentMode,
      lineCount: cart.length,
      itemCount: totals.itemCount,
      grandTotal: totals.grandTotal,
    }
    const nextDrafts = [newDraft, ...drafts]
    setDrafts(nextDrafts)
    saveDraftsToStorage(nextDrafts)
    setCart([])
    setSubmitError('')
    setDraftSavedMsg(`Draft held (${nextDrafts.length} saved)`)
    setTimeout(() => setDraftSavedMsg(''), 2500)
  }

  const handleResumeDraft = (draft) => {
    if (cart.length > 0 && !window.confirm('Replace the current active cart with this saved draft?')) {
      return
    }
    setCart(Array.isArray(draft.cart) ? draft.cart.map((item) => ({ ...item })) : [])
    if (draft.storeKey !== undefined) setStoreKey(String(draft.storeKey))
    if (draft.customerKey !== undefined) setCustomerKey(String(draft.customerKey))
    if (draft.paymentMode) setPaymentMode(draft.paymentMode)
    const remaining = drafts.filter((d) => d.id !== draft.id)
    setDrafts(remaining)
    saveDraftsToStorage(remaining)
    setDraftsOpen(false)
    setSubmitError('')
    setDraftSavedMsg('Draft resumed')
    setTimeout(() => setDraftSavedMsg(''), 2200)
  }

  const handleDeleteDraft = (draftId) => {
    const remaining = drafts.filter((d) => d.id !== draftId)
    setDrafts(remaining)
    saveDraftsToStorage(remaining)
  }

  const handleCheckout = async (shouldPrint) => {
    if (cart.length === 0 || submitting) return
    setAutoPrint(shouldPrint)
    setSubmitting(true)
    setSubmitError('')

    const selectedStoreObj = stores.find((s) => String(s.store_key) === String(storeKey))
    const selectedCustObj = allCustomers.find((c) => String(c.customer_key) === String(customerKey))

    try {
      const payload = {
        store_key: selectedStoreObj ? selectedStoreObj.store_key : Number(storeKey) || 1,
        customer_key: selectedCustObj ? selectedCustObj.customer_key : Number(customerKey) || 0,
        payment_mode: paymentMode,
        store_label: selectedStoreObj?.label || `Store #${storeKey}`,
        customer_name: selectedCustObj?.label || 'Walk-in Customer',
        items: cart.map((i) => ({
          product_key: i.product_key,
          product_name: i.product_name,
          quantity: i.quantity,
          discount_pct: Number(i.discount_pct) || 0,
          unit_price: i.unit_price,
          gst_rate_pct: i.gst_rate_pct,
        })),
      }
      const res = await api.submitBill(payload)
      setReceipt(res)
      setCart([])
    } catch (err) {
      setSubmitError(err.message || 'Failed to stream bill to Amazon Data Firehose.')
    } finally {
      setSubmitting(false)
    }
  }

  // POS keyboard shortcuts: F2 focuses search, F9 triggers Bill & Print.
  const checkoutRef = useRef(handleCheckout)
  checkoutRef.current = handleCheckout
  const hasBlockingModal = Boolean(receipt || draftsOpen || addCustomerOpen)

  useEffect(() => {
    const onKeyDown = (e) => {
      if (hasBlockingModal) return
      if (e.key === 'F2') {
        e.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
      } else if (e.key === 'F9') {
        e.preventDefault()
        if (cart.length > 0 && !submitting) {
          checkoutRef.current(true)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [hasBlockingModal, cart.length, submitting])

  const showScanFeedback = useCallback((type, message) => {
    setScanFeedback({ type, message })
    if (scanTimerRef.current) clearTimeout(scanTimerRef.current)
    scanTimerRef.current = setTimeout(() => setScanFeedback(null), 2600)
  }, [])

  useEffect(() => () => {
    if (scanTimerRef.current) clearTimeout(scanTimerRef.current)
  }, [])

  const handleSearchKeyDown = (e) => {
    if (e.key !== 'Enter') return
    const query = search.trim()
    if (!query) return
    e.preventDefault()

    const queryLower = query.toLowerCase()
    const exactMatch =
      products.find((p) => String(p.product_key) === query) ||
      products.find((p) => String(p.sku || '').toLowerCase() === queryLower) ||
      (filteredProducts.length === 1 ? filteredProducts[0] : null)

    if (!exactMatch) return

    const { onHand } = getEffectiveStock(exactMatch, storeKey)
    if (onHand !== null && onHand <= 0) {
      showScanFeedback('warning', `Out of stock: ${exactMatch.product_name}`)
      return
    }

    addToCart(exactMatch)
    setSearch('')
    showScanFeedback('success', `Added: ${exactMatch.product_name}`)
  }

  return (
    <div className="flex flex-col xl:flex-row gap-3.5 xl:h-full min-h-0 pb-20 xl:pb-0">
      {/* Left / Center Product Catalog Panel */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-3">
        {/* Filter Toolbar Card */}
        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-3.5 shadow-card space-y-3 shrink-0">
          <div className="flex flex-col sm:flex-row gap-2.5">
            {/* Search */}
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
              <input
                ref={searchInputRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="Search by product name, brand, pack size, or SKU (Enter to add)..."
                className="w-full h-10 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] pl-9 pr-12 text-[13px] text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#F97316] focus:bg-white focus:ring-2 focus:ring-[#F97316]/15"
              />
              {search ? (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#111827]"
                >
                  <X className="h-4 w-4" />
                </button>
              ) : (
                <kbd
                  className="pointer-events-none hidden sm:inline-flex items-center absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-[#D1D5DB] bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#6B7280]"
                  title="Press F2 to focus search"
                >
                  F2
                </kbd>
              )}
            </div>

            {/* Category Dropdown */}
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="h-10 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-3 text-[13px] font-medium text-[#111827] focus:outline-none focus:border-[#F97316] focus:bg-white min-w-[155px]"
              aria-label="Filter by category"
            >
              <option value="All">All Categories</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            {/* Brand Dropdown */}
            <select
              value={selectedBrand}
              onChange={(e) => setSelectedBrand(e.target.value)}
              className="h-10 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-3 text-[13px] font-medium text-[#111827] focus:outline-none focus:border-[#F97316] focus:bg-white min-w-[145px]"
              aria-label="Filter by brand"
            >
              <option value="All">All Brands</option>
              {brands.map((brand) => (
                <option key={brand} value={brand}>
                  {brand}
                </option>
              ))}
            </select>
          </div>

          {/* Horizontal Category Filter Pills */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
            {['All', ...categories].map((cat) => {
              const active = selectedCategory === cat
  return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-semibold transition-all ${
                    active
                      ? 'bg-[#F97316] text-white shadow-sm'
                      : 'bg-[#F5F6F8] text-[#374151] hover:bg-[#E5E7EB]/70'
                  }`}
                >
                  {cat}
                </button>
              )
            })}
          </div>

          {/* Meta status strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6B7280] pt-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span>
                Showing <strong className="text-[#111827] tabular-nums">{filteredProducts.length}</strong> of{' '}
                <strong className="text-[#111827] tabular-nums">{products.length}</strong> products
              </span>
              {scanFeedback && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                    scanFeedback.type === 'warning'
                      ? 'bg-red-50 border-red-200 text-[#EF4444]'
                      : 'bg-[#F0FDF4] border-[#BBF7D0] text-[#16A34A]'
                  }`}
                >
                  {scanFeedback.message}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold border ${
                  cacheInfo.cached
                    ? 'bg-[#F0FDF4] text-[#16A34A] border-[#BBF7D0]'
                    : 'bg-[#FFF7ED] text-[#F97316] border-[#FED7AA]'
                }`}
                title={cacheInfo.table ? `Catalog source: ${cacheInfo.table}` : 'Product catalog status'}
              >
                {cacheInfo.cached
                  ? `Cached (${Math.round((cacheInfo.ttl || 300) / 60)}m TTL)`
                  : 'Just synced'}
              </span>
            </div>
          </div>
        </div>

        {/* Product Grid Area */}
        <div className="xl:flex-1 xl:min-h-0 xl:overflow-y-auto xl:pr-1">
          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 2xl:grid-cols-4 gap-3">
              {Array.from({ length: 8 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-[158px] rounded-2xl border border-[#E5E7EB] bg-white p-4 animate-pulse"
                >
                  <div className="h-4 w-20 rounded-full bg-[#F3F4F6]" />
                  <div className="mt-3 h-4 w-3/4 rounded bg-[#F3F4F6]" />
                  <div className="mt-2 h-3 w-1/2 rounded bg-[#F3F4F6]" />
                  <div className="mt-8 flex justify-between items-center">
                    <div className="h-5 w-16 rounded bg-[#F3F4F6]" />
                    <div className="h-9 w-9 rounded-full bg-[#F3F4F6]" />
                  </div>
                </div>
              ))}
            </div>
          ) : error ? (
            <div className="rounded-2xl border border-red-200 bg-white p-8 text-center shadow-card">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-[#EF4444]">
                <AlertCircle className="h-6 w-6" />
              </div>
              <h3 className="text-sm font-bold text-[#111827]">Could not load product catalog</h3>
              <p className="mt-1 text-xs text-[#6B7280] max-w-md mx-auto">{error}</p>
              <button
                type="button"
                onClick={() => loadCatalogAndMeta(true)}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-[#F97316] px-4 py-2 text-xs font-semibold text-white hover:bg-[#EA580C]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Retry Connection
              </button>
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="rounded-2xl border border-[#E5E7EB] bg-white p-10 text-center shadow-card">
              <PackageOpen className="mx-auto h-10 w-10 text-[#9CA3AF]" />
              <h3 className="mt-3 text-sm font-bold text-[#111827]">No matching products</h3>
              <p className="mt-1 text-xs text-[#6B7280]">
                Try clearing your search or selecting a different category or brand.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearch('')
                  setSelectedCategory('All')
                  setSelectedBrand('All')
                }}
                className="mt-4 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-3.5 py-2 text-xs font-semibold text-[#111827] hover:bg-[#F3F4F6]"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 2xl:grid-cols-4 gap-3 pb-20 xl:pb-4">
              {filteredProducts.map((product) => {
                const qtyInCart = cartQtyByKey[String(product.product_key)] || 0
                const hasMrpSavings = product.mrp > product.unit_price
                const { onHand, reorderLevel } = getEffectiveStock(product, storeKey)
                const isOutOfStock = onHand !== null && onHand <= 0
                const isLowStock = onHand !== null && onHand > 0 && onHand <= (reorderLevel ?? 15)

  return (
                  <div
                    key={product.product_key}
                    className={`group relative flex flex-col justify-between rounded-2xl border bg-white p-3.5 shadow-card transition-all ${
                      isOutOfStock
                        ? 'opacity-70 border-red-200 bg-[#FAFAFA]'
                        : qtyInCart > 0
                          ? 'border-[#F97316] ring-1 ring-[#F97316]/20 hover:shadow-md'
                          : 'border-[#E5E7EB] hover:shadow-md hover:border-[#F97316]/50'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold truncate max-w-[68%] ${getCategoryAccent(
                            product.category,
                          )}`}
                        >
                          {product.category}
                        </span>
                        <span className="shrink-0 rounded-full bg-[#F3F4F6] px-2 py-0.5 text-[10px] font-semibold text-[#374151] tabular-nums">
                          GST {Number(product.gst_rate_pct)}%
                        </span>
                      </div>

                      {(isOutOfStock || isLowStock) && (
                        <div className="mt-2">
                          {isOutOfStock ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-red-50 border border-red-200 px-2 py-0.5 text-[10px] font-bold text-[#EF4444]">
                              <span className="h-1.5 w-1.5 rounded-full bg-[#EF4444]" />
                              Out of Stock
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-700 tabular-nums">
                              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                              Low • {onHand} left
                            </span>
                          )}
                        </div>
                      )}

                      <h4 className="mt-2 text-[13px] font-bold text-[#111827] leading-snug line-clamp-2 min-h-[36px]">
                        {product.product_name}
                      </h4>

                      <p className="mt-1 text-[11px] text-[#6B7280] truncate">
                        {product.brand}
                        {product.pack_size ? ` • ${product.pack_size}` : ''}
                      </p>
                    </div>

                    <div className="mt-3 pt-2.5 border-t border-[#F3F4F6] flex items-end justify-between gap-2">
                      <div>
                        <div
                          className={`text-[16px] font-extrabold tabular-nums leading-tight ${
                            isOutOfStock ? 'text-[#9CA3AF]' : 'text-[#F97316]'
                          }`}
                        >
                          {formatINR(product.unit_price)}
                        </div>
                        <div className="text-[10px] text-[#9CA3AF] tabular-nums leading-tight mt-0.5">
                          {hasMrpSavings ? (
                            <span className="line-through">MRP {formatINR(product.mrp)}</span>
                          ) : (
                            <span>MRP {formatINR(product.mrp)}</span>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={isOutOfStock}
                        onClick={() => addToCart(product)}
                        title={isOutOfStock ? 'Out of stock' : `Add ${product.product_name} to bill`}
                        className={`relative flex h-9 w-9 items-center justify-center rounded-full shadow-sm transition-all shrink-0 ${
                          isOutOfStock
                            ? 'bg-[#E5E7EB] text-[#9CA3AF] cursor-not-allowed'
                            : 'bg-[#F97316] text-white hover:bg-[#EA580C] active:scale-95'
                        }`}
                        aria-label={
                          isOutOfStock
                            ? `${product.product_name} is out of stock`
                            : `Add ${product.product_name} to bill`
                        }
                      >
                        <Plus className="h-4 w-4 stroke-[2.5]" />
                        {qtyInCart > 0 && (
                          <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#111827] px-1 text-[10px] font-bold text-white tabular-nums ring-2 ring-white">
                            {qtyInCart}
                          </span>
                        )}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right Active Order Panel (flex column sized to viewport with fixed footer buttons) */}
      <aside className="w-full xl:w-[376px] xl:h-full min-h-0 shrink-0 flex flex-col rounded-2xl border border-[#E5E7EB] bg-white shadow-card overflow-hidden">
        {/* Order Header */}
        <div className="flex items-center justify-between px-3.5 py-2 border-b border-[#E5E7EB] shrink-0">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#FFF7ED] text-[#F97316]">
              <ShoppingBag className="h-3.5 w-3.5" />
            </div>
            <div>
              <h3 className="text-[13px] font-bold text-[#111827] leading-tight">Active Order</h3>
              <p className="text-[10px] text-[#6B7280] tabular-nums leading-tight">
                {cart.length} lines • {totals.itemCount} units
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setDraftsOpen(true)}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold tabular-nums transition-colors ${
                drafts.length > 0
                  ? 'bg-[#FFF7ED] border-[#FED7AA] text-[#F97316] hover:bg-[#FFEDD5]'
                  : 'bg-[#F9FAFB] border-[#E5E7EB] text-[#6B7280] hover:bg-[#F3F4F6]'
              }`}
            >
              <Bookmark className="h-3 w-3" />
              Drafts ({drafts.length})
            </button>
            {cart.length > 0 && (
              <button
                type="button"
                onClick={clearCart}
                className="rounded-lg px-2 py-1 text-[11px] font-semibold text-[#EF4444] hover:bg-red-50 transition-colors"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Store, Customer & Payment Selectors */}
        <div className="px-3.5 py-2 border-b border-[#E5E7EB] bg-[#F9FAFB] space-y-2 shrink-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="mb-0.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-[#6B7280]">
                <Store className="h-3 w-3" /> Store
              </label>
              <select
                value={storeKey}
                onChange={(e) => setStoreKey(e.target.value)}
                className="w-full h-8 rounded-lg border border-[#E5E7EB] bg-white px-2 text-[12px] font-medium text-[#111827] focus:outline-none focus:border-[#F97316]"
              >
                {stores.map((s) => (
                  <option key={s.store_key} value={s.store_key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-0.5 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-[#6B7280]">
                <User className="h-3 w-3" /> Customer
              </label>
              <div className="flex items-center gap-1">
                <select
                  value={customerKey}
                  onChange={(e) => setCustomerKey(e.target.value)}
                  className="min-w-0 flex-1 h-8 rounded-lg border border-[#E5E7EB] bg-white px-2 text-[12px] font-medium text-[#111827] focus:outline-none focus:border-[#F97316]"
                >
                  {allCustomers.map((c) => (
                    <option key={c.customer_key} value={c.customer_key}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setAddCustomerOpen(true)}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#FED7AA] bg-[#FFF7ED] text-[#F97316] hover:bg-[#F97316] hover:text-white transition-colors"
                  title="Quick add walk-in customer"
                  aria-label="Quick add walk-in customer"
                >
                  <Plus className="h-3.5 w-3.5 stroke-[2.5]" />
                </button>
              </div>
            </div>
          </div>

          {/* Payment mode pills */}
          <div>
            <p className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#6B7280]">
              Payment Mode
            </p>
            <div className="grid grid-cols-3 gap-1.5">
              {PAYMENT_OPTIONS.map((opt) => {
                const Icon = opt.icon
                const active = paymentMode === opt.id
  return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPaymentMode(opt.id)}
                    className={`flex items-center justify-center gap-1.5 h-8 rounded-lg text-[11px] font-semibold border transition-all ${
                      active
                        ? 'bg-[#F97316] border-[#F97316] text-white shadow-sm'
                        : 'bg-white border-[#E5E7EB] text-[#374151] hover:border-[#F97316]/50'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {/* Cart Line Items */}
        <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-2 divide-y divide-[#F3F4F6]">
          {cart.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full py-4 text-center">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F5F6F8] text-[#9CA3AF]">
                <ShoppingBag className="h-5 w-5" />
              </div>
              <p className="mt-2 text-[12px] font-semibold text-[#374151]">Cart is empty</p>
              <p className="mt-0.5 text-[11px] text-[#9CA3AF]">
                Tap the orange <span className="font-bold text-[#F97316]">+</span> button on any product card to add it.
              </p>
            </div>
          ) : (
            cart.map((item) => {
              const gross = round2(item.unit_price * item.quantity)
              const disc = round2((gross * item.discount_pct) / 100)
              const taxable = round2(gross - disc)
              const gst = round2((taxable * item.gst_rate_pct) / 100)
              const lineTotal = round2(taxable + gst)

  return (
                <div key={item.product_key} className="py-2.5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[12px] font-bold text-[#111827] leading-tight truncate">
                        {item.product_name}
                      </p>
                      <p className="text-[10px] text-[#6B7280] tabular-nums mt-0.5">
                        {formatINR(item.unit_price)} × {item.quantity} • GST {item.gst_rate_pct}%
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[12px] font-bold text-[#111827] tabular-nums">
                        {formatINR(lineTotal)}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeItem(item.product_key)}
                        className="p-1 rounded-lg text-[#EF4444] hover:bg-red-50 transition-colors"
                        aria-label={`Remove ${item.product_name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    {/* Quantity stepper */}
                    <div className="inline-flex items-center rounded-lg border border-[#E5E7EB] bg-[#F9FAFB]">
                      <button
                        type="button"
                        onClick={() => updateQty(item.product_key, -1)}
                        className="flex h-7 w-7 items-center justify-center text-[#374151] hover:bg-[#E5E7EB]/60 rounded-l-lg"
                        aria-label="Decrease quantity"
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <span className="w-8 text-center text-[12px] font-bold text-[#111827] tabular-nums">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQty(item.product_key, 1)}
                        className="flex h-7 w-7 items-center justify-center text-[#374151] hover:bg-[#E5E7EB]/60 rounded-r-lg"
                        aria-label="Increase quantity"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>

                    {/* Discount % input */}
                    <div className="inline-flex items-center gap-1.5 text-[11px] text-[#6B7280]">
                      <span>Disc %</span>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="0.5"
                        value={item.discount_pct}
                        onChange={(e) => updateDiscount(item.product_key, e.target.value)}
                        className="h-7 w-14 rounded-lg border border-[#E5E7EB] bg-white px-2 text-right text-[11px] font-semibold text-[#111827] tabular-nums focus:outline-none focus:border-[#F97316]"
                      />
                    </div>
                  </div>
                </div>
              )
            })
          )}
        </div>

        {/* Calculation Summary + Action Buttons */}
        <div className="border-t border-[#E5E7EB] bg-[#F9FAFB] px-3.5 py-2 space-y-1.5 shrink-0">
          {draftSavedMsg && (
            <div className="rounded-lg bg-[#F0FDF4] border border-[#BBF7D0] px-2 py-1 text-[10px] font-semibold text-[#16A34A] text-center">
              {draftSavedMsg}
            </div>
          )}

          {submitError && (
            <div className="flex items-start gap-1.5 rounded-lg bg-red-50 border border-red-200 px-2 py-1.5 text-[10px] text-red-700">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[#EF4444]" />
              <span>{submitError}</span>
            </div>
          )}

          <div className="space-y-0.5 text-[11px] tabular-nums">
            <div className="flex justify-between text-[#6B7280]">
              <span>Subtotal</span>
              <span className="font-medium text-[#111827]">{formatINR(totals.subtotal)}</span>
            </div>
            <div className="flex justify-between text-[#16A34A]">
              <span>Product Discount</span>
              <span className="font-medium">- {formatINR(totals.totalDiscount)}</span>
            </div>
            <div className="flex justify-between text-[#6B7280]">
              <span>Taxable Amount</span>
              <span className="font-medium text-[#111827]">{formatINR(totals.taxableAmount)}</span>
            </div>
            <div className="flex justify-between text-[#6B7280]">
              <span>Total GST</span>
              <span className="font-medium text-[#111827]">{formatINR(totals.totalGst)}</span>
            </div>
            <div className="flex justify-between text-[#6B7280]">
              <span>Round Off</span>
              <span className="font-medium text-[#111827]">
                {totals.roundOff >= 0 ? '+' : ''}{formatINR(totals.roundOff)}
              </span>
            </div>
            <div className="flex items-center justify-between pt-1.5 mt-0.5 border-t border-[#E5E7EB]">
              <span className="text-[13px] font-bold text-[#111827]">Grand Total</span>
              <span className="text-[18px] font-extrabold text-[#F97316] leading-tight">
                {formatINR(totals.grandTotal)}
              </span>
            </div>
          </div>

          {/* Action buttons */}
          <div className="grid grid-cols-3 gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={handleSaveDraft}
              disabled={cart.length === 0 || submitting}
              className="inline-flex flex-col items-center justify-center gap-0.5 rounded-xl bg-[#111827] px-2 py-2 text-[11px] font-semibold text-white hover:bg-[#1F2937] disabled:opacity-45 transition-colors"
            >
              <Save className="h-3.5 w-3.5" />
              <span>Save Draft</span>
            </button>

            <button
              type="button"
              onClick={() => handleCheckout(false)}
              disabled={cart.length === 0 || submitting}
              className="inline-flex flex-col items-center justify-center gap-0.5 rounded-xl bg-[#F97316] px-2 py-2 text-[11px] font-semibold text-white hover:bg-[#EA580C] disabled:opacity-45 transition-colors shadow-sm"
            >
              {submitting && !autoPrint ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CreditCard className="h-3.5 w-3.5" />
              )}
              <span>Bill & Payment</span>
            </button>

            <button
              type="button"
              onClick={() => handleCheckout(true)}
              disabled={cart.length === 0 || submitting}
              title="Complete bill & print receipt (F9)"
              className="inline-flex flex-col items-center justify-center gap-0.5 rounded-xl bg-[#16A34A] px-2 py-2 text-[11px] font-semibold text-white hover:bg-[#15803D] disabled:opacity-45 transition-colors shadow-sm"
            >
              {submitting && autoPrint ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Printer className="h-3.5 w-3.5" />
              )}
              <span>
                Bill & Print <span className="opacity-75 text-[9px]">(F9)</span>
              </span>
            </button>
          </div>
        </div>
      </aside>

      {/* Quick Add Walk-in Customer Modal */}
      <QuickAddCustomerModal
        open={addCustomerOpen}
        onAdd={handleAddCustomer}
        onClose={() => setAddCustomerOpen(false)}
      />

      {/* Held Carts / Drafts Modal */}
      <DraftsModal
        open={draftsOpen}
        drafts={drafts}
        onResume={handleResumeDraft}
        onDelete={handleDeleteDraft}
        onClose={() => setDraftsOpen(false)}
      />

      {/* Reusable Thermal GST Receipt Modal */}
      <ReceiptModal
        receipt={receipt}
        autoPrint={autoPrint}
        title="Bill Streamed to Firehose"
        subtitle="Instant GST invoice & order confirmation"
        primaryCloseLabel="New Bill"
        onClose={() => {
          setReceipt(null)
          setAutoPrint(false)
        }}
      />
    </div>
  )
}
