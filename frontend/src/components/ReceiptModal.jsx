import React, { useEffect } from 'react'
import { CheckCircle2, Loader2, Printer, ReceiptText, X } from 'lucide-react'
import { formatDateTime, formatINR } from '../api'

function round2(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100
}

/**
 * Reusable 80mm-inspired thermal GST Tax Invoice modal.
 * Used both after POS checkout ("Bill & Payment" / "Bill & Print") and when
 * inspecting/reprinting a completed transaction in Recent Transactions.
 */
export default function ReceiptModal({
  receipt,
  loading = false,
  error = '',
  autoPrint = false,
  title = 'GST Tax Invoice',
  subtitle = 'Order confirmed',
  primaryCloseLabel = 'Close',
  onClose,
}) {
  useEffect(() => {
    if (receipt && !loading && !error && autoPrint) {
      const t = setTimeout(() => window.print(), 350)
      return () => clearTimeout(t)
    }
    return undefined
  }, [receipt, loading, error, autoPrint])

  if (!receipt && !loading && !error) return null

  const bill = receipt?.bill || {}
  const rawItems = receipt?.items || []
  const firehose = receipt?.firehose || null

  const subtotal = round2(bill.subtotal)
  const totalDiscount = round2(bill.total_discount)
  const taxableAmount = round2(
    bill.taxable_amount !== undefined && bill.taxable_amount !== null
      ? bill.taxable_amount
      : Math.max(0, subtotal - totalDiscount),
  )
  const totalGst = round2(bill.total_gst)
  const cgst = round2(totalGst / 2)
  const sgst = round2(totalGst - cgst)
  const roundOff = round2(bill.round_off)
  const grandTotal = round2(bill.grand_total)

  const storeLabel = bill.store_label || (bill.store_key ? `Store #${bill.store_key}` : 'NovaMart Store')
  const customerLabel =
    bill.customer_name ||
    (bill.customer_key && String(bill.customer_key) !== '0'
      ? `Customer #${bill.customer_key}`
      : 'Walk-in Customer')
  const paymentMode = String(bill.payment_mode || 'OTHER').toUpperCase()
  const isLiveStreamConfirmation = Boolean(firehose?.record_id)

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#111827]/55 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="GST Tax Invoice"
    >
      <div className="relative w-full max-w-[390px] max-h-[92vh] flex flex-col rounded-2xl bg-white shadow-2xl border border-[#E5E7EB] overflow-hidden">
        {/* Modal Header (hidden on print) */}
        <div
          className={`flex items-center justify-between px-4 py-3 border-b border-[#E5E7EB] shrink-0 no-print ${
            isLiveStreamConfirmation ? 'bg-[#F0FDF4]' : 'bg-[#F9FAFB]'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {isLiveStreamConfirmation ? (
              <CheckCircle2 className="h-5 w-5 text-[#16A34A] shrink-0" />
            ) : (
              <ReceiptText className="h-5 w-5 text-[#F97316] shrink-0" />
            )}
            <div className="min-w-0">
              <p
                className={`text-[13px] font-bold leading-tight truncate ${
                  isLiveStreamConfirmation ? 'text-[#15803D]' : 'text-[#111827]'
                }`}
              >
                {title}
              </p>
              <p className="text-[10px] text-[#6B7280] leading-tight truncate">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#6B7280] hover:bg-white hover:text-[#111827] transition-colors"
            aria-label="Close receipt"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-14 px-6 text-xs text-[#6B7280] gap-2">
              <Loader2 className="h-5 w-5 animate-spin text-[#F97316]" />
              <span>Loading invoice details...</span>
            </div>
          ) : error ? (
            <div className="p-5">
              <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700">
                {error}
              </div>
            </div>
          ) : (
            /* Printable 80mm-inspired thermal receipt */
            <div id="printable-receipt" className="px-5 py-4 text-[#111827] bg-white">
              {/* Store Header */}
              <div className="text-center pb-3 border-b border-dashed border-[#CBD5E1]">
                <img
                  src="/logo.png"
                  alt="NovaMart"
                  className="mx-auto mb-1.5 h-11 w-11 object-contain"
                />
                <h3 className="text-[15px] font-extrabold tracking-tight leading-tight">
                  NovaMart Store Console
                </h3>
                <p className="text-[11px] font-medium text-[#374151] mt-0.5">{storeLabel}</p>
                <p className="text-[10px] uppercase tracking-wider text-[#6B7280] mt-1 font-semibold">
                  GST Tax Invoice
                </p>
              </div>

              {/* Bill Metadata */}
              <div className="py-2.5 border-b border-dashed border-[#CBD5E1] text-[11px] space-y-1">
                <div className="flex justify-between gap-2">
                  <span className="text-[#6B7280]">Bill ID</span>
                  <span className="font-mono font-bold text-[#111827]">{bill.bill_id || '—'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#6B7280]">Date / Time</span>
                  <span className="font-mono tabular-nums text-right">
                    {formatDateTime(bill.bill_ts)}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#6B7280]">Customer</span>
                  <span className="font-medium text-right truncate">{customerLabel}</span>
                </div>
                <div className="flex justify-between gap-2 items-center">
                  <span className="text-[#6B7280]">Payment Mode</span>
                  <span className="inline-flex items-center rounded bg-[#FFF7ED] border border-[#FED7AA] px-1.5 py-0.5 text-[10px] font-bold text-[#C2410C]">
                    {paymentMode === 'UNKNOWN' ? 'OTHER' : paymentMode}
                  </span>
                </div>
              </div>

              {/* Itemized Table */}
              <div className="py-2.5 border-b border-dashed border-[#CBD5E1]">
                <table className="w-full text-[10px]">
                  <thead>
                    <tr className="text-[#6B7280] border-b border-dashed border-[#E5E7EB] uppercase tracking-wide">
                      <th className="text-left pb-1.5 pr-1 font-semibold">Product</th>
                      <th className="text-right pb-1.5 px-1 font-semibold">Qty</th>
                      <th className="text-right pb-1.5 px-1 font-semibold">Rate</th>
                      <th className="text-right pb-1.5 px-1 font-semibold">Disc</th>
                      <th className="text-right pb-1.5 px-1 font-semibold">GST%</th>
                      <th className="text-right pb-1.5 pl-1 font-semibold">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F3F4F6]">
                    {rawItems.map((item, idx) => {
                      const discPct = Number(item.discount_pct || 0)
                      const rate = Number(item.unit_price || 0)
                      const qty = Number(item.quantity || 0)
                      const gstPct = Number(item.gst_rate_pct || 0)
                      const lineTotal = Number(item.line_total || 0)
                      return (
                        <tr key={item.line_no ?? idx} className="align-top">
                          <td className="py-1.5 pr-1 font-medium text-[#111827] leading-tight">
                            {item.product_name || `Product ${item.product_key}`}
                          </td>
                          <td className="py-1.5 px-1 text-right font-mono tabular-nums">{qty}</td>
                          <td className="py-1.5 px-1 text-right font-mono tabular-nums whitespace-nowrap">
                            {rate.toFixed(2)}
                          </td>
                          <td className="py-1.5 px-1 text-right font-mono tabular-nums text-[#16A34A] whitespace-nowrap">
                            {discPct > 0 ? `${discPct}%` : '—'}
                          </td>
                          <td className="py-1.5 px-1 text-right font-mono tabular-nums text-[#6B7280] whitespace-nowrap">
                            {gstPct}%
                          </td>
                          <td className="py-1.5 pl-1 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                            {lineTotal.toFixed(2)}
                          </td>
                        </tr>
                      )
                    })}
                    {rawItems.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-4 text-center text-[#6B7280]">
                          No line items recorded for this invoice.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Totals + CGST / SGST Split */}
              <div className="py-2.5 border-b border-dashed border-[#CBD5E1] font-mono text-[11px] space-y-1 tabular-nums">
                <div className="flex justify-between text-[#374151]">
                  <span>Subtotal</span>
                  <span>{formatINR(subtotal)}</span>
                </div>
                <div className="flex justify-between text-[#16A34A]">
                  <span>Product Discount</span>
                  <span>- {formatINR(totalDiscount)}</span>
                </div>
                <div className="flex justify-between text-[#374151]">
                  <span>Taxable Amount</span>
                  <span>{formatINR(taxableAmount)}</span>
                </div>
                <div className="flex justify-between text-[#6B7280] pl-2 text-[10.5px]">
                  <span>CGST (50% of GST)</span>
                  <span>{formatINR(cgst)}</span>
                </div>
                <div className="flex justify-between text-[#6B7280] pl-2 text-[10.5px]">
                  <span>SGST (50% of GST)</span>
                  <span>{formatINR(sgst)}</span>
                </div>
                <div className="flex justify-between text-[#374151]">
                  <span>Round Off</span>
                  <span>
                    {roundOff >= 0 ? '+' : ''}
                    {formatINR(roundOff)}
                  </span>
                </div>
                <div className="flex items-center justify-between pt-2 mt-1 border-t border-dashed border-[#CBD5E1] text-[15px] font-extrabold text-[#111827]">
                  <span>GRAND TOTAL</span>
                  <span className="text-[#F97316]">{formatINR(grandTotal)}</span>
                </div>
              </div>

              {/* Firehose RecordId / Event ID Verification */}
              <div className="mt-2.5 rounded-lg bg-[#F9FAFB] border border-dashed border-[#CBD5E1] p-2.5 text-[9.5px] space-y-1">
                {firehose?.stream_name && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#374151]">Stream</span>
                    <span className="font-mono text-[#16A34A] font-semibold truncate">
                      {firehose.stream_name}
                    </span>
                  </div>
                )}
                {firehose?.record_id && (
                  <div>
                    <span className="text-[#6B7280] font-semibold">RecordId: </span>
                    <span className="font-mono text-[#111827] break-all">
                      {firehose.record_id}
                    </span>
                  </div>
                )}
                {bill.event_id && (
                  <div>
                    <span className="text-[#6B7280] font-semibold">Event ID: </span>
                    <span className="font-mono text-[#374151] break-all">{bill.event_id}</span>
                  </div>
                )}
              </div>

              <p className="text-center text-[10px] text-[#6B7280] mt-3 font-medium">
                Thank you for shopping at NovaMart!
              </p>
              <p className="text-center text-[9px] text-[#9CA3AF]">
                Computer-generated GST tax invoice • Inclusive of CGST &amp; SGST
              </p>
            </div>
          )}
        </div>

        {/* Action Footer (hidden on print) */}
        {!loading && (
          <div className="flex gap-2 p-3.5 border-t border-[#E5E7EB] bg-[#F9FAFB] shrink-0 no-print">
            {!error && (
              <button
                type="button"
                onClick={() => window.print()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#111827] px-3.5 py-2.5 text-[12px] font-semibold text-white hover:bg-[#1F2937] transition-colors"
              >
                <Printer className="h-4 w-4" />
                Print Receipt
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex-1 inline-flex items-center justify-center rounded-xl bg-[#16A34A] px-3.5 py-2.5 text-[12px] font-semibold text-white hover:bg-[#15803D] transition-colors"
            >
              {primaryCloseLabel}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
