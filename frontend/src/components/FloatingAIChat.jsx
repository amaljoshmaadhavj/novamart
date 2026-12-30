import React, { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  KeyRound,
  MessageSquareText,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { api } from '../api'

const CHAT_HISTORY_KEY = 'novamart_ai_chat_history'

const QUICK_PROMPTS = [
  "Today's GST collected",
  'Top 5 selling products',
  'Live stream vs batch revenue',
  'Payment mode breakdown',
]

const MODES = [
  { id: 'all', label: 'All Data' },
  { id: 'stream', label: 'Stream' },
  { id: 'batch', label: 'Batch' },
]

const WELCOME_MESSAGE = {
  id: 'welcome',
  role: 'assistant',
  content:
    'Ask any retail analytics question about your live POS orders or historical sales data. I generate **read-only Redshift SQL** and automatically fail over between free OpenRouter keys.',
  meta: null,
}

function loadChatHistory() {
  try {
    const raw = sessionStorage.getItem(CHAT_HISTORY_KEY)
    if (!raw) return [WELCOME_MESSAGE]
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed) && parsed.length > 0) return parsed
  } catch {
    // Ignore corrupt storage
  }
  return [WELCOME_MESSAGE]
}

function saveChatHistory(messages) {
  try {
    // Keep the most recent 40 messages to stay well within sessionStorage limits.
    sessionStorage.setItem(CHAT_HISTORY_KEY, JSON.stringify(messages.slice(-40)))
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Lightweight, safe inline Markdown renderer (bold, inline code) — no dangerouslySetInnerHTML.
 */
function renderInlineMarkdown(text) {
  const str = String(text || '')
  const tokenRe = /(\*\*[^*]+\*\*|`[^`]+`)/g
  const parts = str.split(tokenRe)
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-bold text-[#111827]">
          {part.slice(2, -2)}
        </strong>
      )
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-[#F3F4F6] px-1 py-0.5 font-mono text-[11.5px] text-[#C2410C]"
        >
          {part.slice(1, -1)}
        </code>
      )
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>
  })
}

/**
 * Renders basic Markdown blocks (paragraphs, bullet lists, numbered lists, bold, inline code).
 */
function MarkdownMessage({ content }) {
  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n')
  const blocks = []
  let listType = null
  let listItems = []

  const flushList = () => {
    if (listItems.length === 0) return
    blocks.push({ type: listType, items: listItems })
    listType = null
    listItems = []
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) {
      flushList()
      continue
    }
    const bulletMatch = line.match(/^[-*•]\s+(.*)$/)
    const orderedMatch = line.match(/^\d+\.\s+(.*)$/)
    if (bulletMatch) {
      if (listType && listType !== 'ul') flushList()
      listType = 'ul'
      listItems.push(bulletMatch[1])
    } else if (orderedMatch) {
      if (listType && listType !== 'ol') flushList()
      listType = 'ol'
      listItems.push(orderedMatch[1])
    } else {
      flushList()
      blocks.push({ type: 'p', text: line })
    }
  }
  flushList()

  if (blocks.length === 0) {
    return <p className="leading-relaxed text-[#6B7280]">No content returned.</p>
  }

  return (
    <div className="space-y-1.5 leading-relaxed text-[13px] text-[#111827]">
      {blocks.map((block, bIdx) => {
        if (block.type === 'ul') {
          return (
            <ul key={bIdx} className="list-disc pl-4 space-y-1">
              {block.items.map((item, iIdx) => (
                <li key={iIdx}>{renderInlineMarkdown(item)}</li>
              ))}
            </ul>
          )
        }
        if (block.type === 'ol') {
          return (
            <ol key={bIdx} className="list-decimal pl-4 space-y-1">
              {block.items.map((item, iIdx) => (
                <li key={iIdx}>{renderInlineMarkdown(item)}</li>
              ))}
            </ol>
          )
        }
        return <p key={bIdx}>{renderInlineMarkdown(block.text)}</p>
      })}
    </div>
  )
}

function SqlPreview({ sql }) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(sql)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  }

  return (
    <div className="mt-2 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-2.5 py-1.5 text-[11px] font-medium text-[#374151] hover:bg-[#F3F4F6]"
      >
        <span className="inline-flex items-center gap-1.5">
          <Database className="h-3 w-3 text-[#F97316]" />
          Generated Redshift SQL
        </span>
        {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
      </button>
      {open && (
        <div className="border-t border-[#E5E7EB] bg-[#111827] text-[#E5E7EB]">
          <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-white/10">
            <span className="text-[10px] font-mono text-gray-400">READ-ONLY SELECT</span>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-white/20 transition-colors"
            >
              {copied ? <Check className="h-3 w-3 text-[#4ADE80]" /> : <Copy className="h-3 w-3" />}
              {copied ? 'Copied!' : 'Copy SQL'}
            </button>
          </div>
          <pre className="p-2.5 text-[11px] leading-relaxed font-mono whitespace-pre-wrap overflow-x-auto">
            {sql}
          </pre>
        </div>
      )}
    </div>
  )
}

function ResultTablePreview({ columns, rows, rowCount }) {
  if (!rows || rows.length === 0 || !columns || columns.length === 0) return null
  const previewRows = rows.slice(0, 8)
  return (
    <div className="mt-2 rounded-lg border border-[#E5E7EB] overflow-hidden bg-white">
      <div className="flex items-center justify-between px-2.5 py-1 bg-[#F9FAFB] border-b border-[#E5E7EB]">
        <span className="text-[10px] font-semibold uppercase tracking-wide text-[#6B7280]">
          Preview ({previewRows.length} of {rowCount} rows)
        </span>
      </div>
      <div className="overflow-x-auto max-h-40">
        <table className="min-w-full text-[11px] divide-y divide-[#E5E7EB]">
          <thead className="bg-[#F9FAFB]">
            <tr>
              {columns.map((col) => (
                <th
                  key={col}
                  className="px-2 py-1.5 text-left font-semibold text-[#374151] whitespace-nowrap"
                >
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F3F4F6]">
            {previewRows.map((row, rIdx) => (
              <tr key={rIdx} className="hover:bg-[#FFF7ED]/50">
                {columns.map((col) => (
                  <td
                    key={col}
                    className="px-2 py-1.5 text-[#111827] whitespace-nowrap tabular-nums"
                  >
                    {row[col] === null || row[col] === undefined ? '—' : String(row[col])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function ThinkingIndicator() {
  return (
    <div className="flex justify-start">
      <div className="inline-flex items-center gap-2.5 rounded-2xl rounded-bl-sm border border-[#E5E7EB] bg-white px-3.5 py-2.5 text-[12px] text-[#6B7280] shadow-sm">
        <div className="flex items-center gap-1" aria-hidden="true">
          <span className="h-1.5 w-1.5 rounded-full bg-[#F97316] animate-bounce [animation-delay:-0.3s]" />
          <span className="h-1.5 w-1.5 rounded-full bg-[#F97316] animate-bounce [animation-delay:-0.15s]" />
          <span className="h-1.5 w-1.5 rounded-full bg-[#F97316] animate-bounce" />
        </div>
        <span>Thinking &amp; querying Redshift...</span>
      </div>
    </div>
  )
}

export default function FloatingAIChat({ defaultMode = 'all', compact = false }) {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState(defaultMode)
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [messages, setMessages] = useState(() => loadChatHistory())

  const endRef = useRef(null)
  const inputRef = useRef(null)

  useEffect(() => {
    saveChatHistory(messages)
  }, [messages])

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 120)
    }
  }, [open])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, loading, open])

  const sendQuestion = async (text) => {
    const question = (text ?? input).trim()
    if (!question || loading) return

    const userMsg = { id: `u-${Date.now()}`, role: 'user', content: question, mode }
    setMessages((prev) => [...prev, userMsg])
    setInput('')
    setLoading(true)

    try {
      const res = await api.sendChat(question, mode)
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: res.answer,
          sql: res.sql,
          columns: res.columns,
          rows: res.rows,
          rowCount: res.row_count,
          blocked: Boolean(res.blocked),
          meta: {
            keyUsed: res.key_used,
            fallbackTriggered: res.fallback_triggered,
            fallbackReason: res.fallback_reason,
            model: res.model,
            executionMs: res.execution_time_ms,
            mode: res.mode,
          },
        },
      ])
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'error',
          content: err.message || 'Unable to process your question right now.',
        },
      ])
    } finally {
      setLoading(false)
    }
  }

  const clearChat = () => {
    const reset = [
      {
        id: `welcome-${Date.now()}`,
        role: 'assistant',
        content: 'Conversation cleared. Ask a new question about NovaMart live or historical data.',
        meta: null,
      },
    ]
    setMessages(reset)
    try {
      sessionStorage.removeItem(CHAT_HISTORY_KEY)
    } catch {
      // Ignore storage errors
    }
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendQuestion(input)
    }
  }

  return (
    <div className="no-print">
      {/* Slide-over / docked floating chat drawer */}
      {open && (
        <div
          className="fixed bottom-20 right-4 sm:right-5 z-50 flex flex-col w-[430px] max-w-[calc(100vw-32px)] h-[600px] max-h-[calc(100vh-110px)] rounded-2xl border border-[#E5E7EB] bg-white shadow-float overflow-hidden"
          role="dialog"
          aria-label="NovaMart AI Analytics Chat"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 bg-[#111827] text-white shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#F97316]">
                <Sparkles className="h-4 w-4 text-white" />
              </div>
              <div>
                <h3 className="text-[13px] font-bold leading-tight">NovaMart AI Analyst</h3>
                <p className="text-[10px] text-gray-300 leading-tight">
                  Read-Only Redshift SQL • Dual-Key Fallback
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={clearChat}
                className="p-1.5 rounded-lg text-gray-300 hover:bg-white/10 hover:text-white transition-colors"
                title="Clear conversation"
              >
                <Trash2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1.5 rounded-lg text-gray-300 hover:bg-white/10 hover:text-white transition-colors"
                aria-label="Close AI chat"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Mode selector + Quick prompt chips */}
          <div className="border-b border-[#E5E7EB] bg-[#F9FAFB] px-3.5 py-2.5 shrink-0 space-y-2">
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-[#6B7280] mr-1">
                Scope:
              </span>
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMode(m.id)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-all ${
                    mode === m.id
                      ? 'bg-[#F97316] text-white shadow-sm'
                      : 'bg-white text-[#374151] border border-[#E5E7EB] hover:border-[#F97316]/50'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={loading}
                  onClick={() => sendQuestion(prompt)}
                  className="shrink-0 rounded-full border border-[#FED7AA] bg-[#FFF7ED] px-2.5 py-1 text-[11px] font-medium text-[#C2410C] hover:bg-[#FFEDD5] disabled:opacity-50 transition-colors"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>

          {/* Messages area */}
          <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3 bg-[#F5F6F8]/60">
            {messages.map((msg) => {
              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-[#F97316] px-3.5 py-2.5 text-[13px] text-white shadow-sm">
                      <p className="leading-snug whitespace-pre-wrap">{msg.content}</p>
                      <span className="mt-1 block text-right text-[9px] uppercase tracking-wider text-orange-100">
                        {msg.mode} mode
                      </span>
                    </div>
                  </div>
                )
              }

              if (msg.role === 'error') {
                return (
                  <div key={msg.id} className="flex justify-start">
                    <div className="max-w-[92%] rounded-2xl rounded-bl-sm border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12px] text-red-700">
                      <div className="flex items-start gap-2">
                        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#EF4444]" />
                        <p className="leading-snug whitespace-pre-wrap">{msg.content}</p>
                      </div>
                    </div>
                  </div>
                )
              }

              return (
                <div key={msg.id} className="flex justify-start">
                  <div
                    className={`w-full max-w-[95%] rounded-2xl rounded-bl-sm border px-3.5 py-2.5 shadow-sm ${
                      msg.blocked
                        ? 'border-amber-200 bg-amber-50/70'
                        : 'border-[#E5E7EB] bg-white'
                    }`}
                  >
                    <MarkdownMessage content={msg.content} />

                    {msg.sql && <SqlPreview sql={msg.sql} />}
                    {msg.rows && msg.rows.length > 0 && (
                      <ResultTablePreview
                        columns={msg.columns}
                        rows={msg.rows}
                        rowCount={msg.rowCount}
                      />
                    )}

                    {msg.meta && (
                      <div className="mt-2.5 pt-2 border-t border-[#F3F4F6] flex flex-wrap items-center gap-1.5 text-[10px]">
                        {msg.blocked ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 font-semibold text-amber-800">
                            <ShieldCheck className="h-3 w-3" />
                            Read-only guard (0 API calls)
                          </span>
                        ) : (
                          <>
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold border ${
                                msg.meta.fallbackTriggered
                                  ? 'bg-amber-50 text-amber-700 border-amber-200'
                                  : 'bg-[#F0FDF4] text-[#16A34A] border-[#BBF7D0]'
                              }`}
                              title={msg.meta.fallbackReason || `Answered via ${msg.meta.keyUsed}`}
                            >
                              <KeyRound className="h-2.5 w-2.5" />
                              {msg.meta.fallbackTriggered
                                ? `${msg.meta.keyUsed} (fallback)`
                                : msg.meta.keyUsed}
                            </span>
                            <span className="rounded-full bg-[#F3F4F6] px-2 py-0.5 text-[#6B7280] font-medium tabular-nums">
                              {msg.rowCount ?? 0} rows
                            </span>
                            <span className="rounded-full bg-[#F3F4F6] px-2 py-0.5 text-[#6B7280] font-medium tabular-nums">
                              {msg.meta.executionMs} ms
                            </span>
                            {msg.meta.model && (
                              <span
                                className="rounded-full bg-[#F0FDF4] border border-[#BBF7D0] px-2 py-0.5 text-[#15803D] font-mono truncate max-w-[180px]"
                                title={`Free OpenRouter model: ${msg.meta.model}`}
                              >
                                FREE • {msg.meta.model}
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}

            {loading && <ThinkingIndicator />}
            <div ref={endRef} />
          </div>

          {/* Input composer (Enter sends, Shift+Enter inserts newline) */}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              sendQuestion(input)
            }}
            className="flex items-end gap-2 border-t border-[#E5E7EB] bg-white p-3 shrink-0"
          >
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask about sales, GST, top products... (Shift+Enter for newline)"
              disabled={loading}
              className="flex-1 min-h-[40px] max-h-[96px] resize-none rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-2.5 text-[13px] leading-snug text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:border-[#F97316] focus:bg-white focus:ring-2 focus:ring-[#F97316]/15 disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#F97316] text-white hover:bg-[#EA580C] disabled:opacity-50 transition-colors shrink-0"
              aria-label="Send question"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      )}

      {/* Floating circular orange toggle button (bottom-right on every page) */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`fixed right-4 z-50 flex items-center justify-center rounded-full bg-[#F97316] text-white shadow-float hover:bg-[#EA580C] hover:scale-105 active:scale-95 transition-all ${
          compact ? 'bottom-2.5 h-11 w-11' : 'bottom-4 sm:right-5 h-12 w-12'
        }`}
        aria-label={open ? 'Close AI Analytics Chat' : 'Open AI Analytics Chat'}
        title="NovaMart AI Assistant"
      >
        {open ? (
          <X className="h-5 w-5" />
        ) : (
          <>
            <MessageSquareText className="h-5 w-5" />
            <span className="absolute -top-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#16A34A] ring-2 ring-white">
              <Sparkles className="h-2 w-2 text-white" />
            </span>
          </>
        )}
      </button>
    </div>
  )
}
