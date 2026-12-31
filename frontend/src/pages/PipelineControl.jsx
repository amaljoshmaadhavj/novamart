import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowRight,
  Ban,
  CheckCircle2,
  Clock,
  Loader2,
  Play,
  RefreshCw,
  Square,
  Workflow,
  XCircle,
} from 'lucide-react'
import { api, formatDateTime } from '../api'

function StatusPill({ status }) {
  const s = String(status || 'PENDING').toUpperCase()
  if (s === 'SUCCEEDED') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#F0FDF4] border border-[#BBF7D0] px-2.5 py-0.5 text-[10px] font-bold text-[#16A34A]">
        <CheckCircle2 className="h-3 w-3" />
        SUCCEEDED
      </span>
    )
  }
  if (s === 'RUNNING') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF7ED] border border-[#FED7AA] px-2.5 py-0.5 text-[10px] font-bold text-[#F97316]">
        <Loader2 className="h-3 w-3 animate-spin" />
        RUNNING
      </span>
    )
  }
  if (s === 'ABORTED' || s === 'STOPPED') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-[10px] font-bold text-amber-700">
        <Ban className="h-3 w-3" />
        {s}
      </span>
    )
  }
  if (s === 'FAILED' || s === 'TIMED_OUT') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-red-50 border border-red-200 px-2.5 py-0.5 text-[10px] font-bold text-[#EF4444]">
        <XCircle className="h-3 w-3" />
        {s}
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-[#F3F4F6] border border-[#E5E7EB] px-2.5 py-0.5 text-[10px] font-bold text-[#6B7280]">
      <Clock className="h-3 w-3" />
      PENDING
    </span>
  )
}

function StepNode({ step, index }) {
  const s = String(step.status || 'PENDING').toUpperCase()
  const borderClass =
    s === 'SUCCEEDED'
      ? 'border-[#16A34A] bg-[#F0FDF4]/60'
      : s === 'RUNNING'
        ? 'border-[#F97316] bg-[#FFF7ED]'
        : s === 'ABORTED' || s === 'STOPPED'
          ? 'border-amber-300 bg-amber-50/60'
          : s === 'FAILED' || s === 'TIMED_OUT'
            ? 'border-[#EF4444] bg-red-50'
            : 'border-[#E5E7EB] bg-white'

  const numClass =
    s === 'SUCCEEDED'
      ? 'bg-[#16A34A] text-white'
      : s === 'RUNNING'
        ? 'bg-[#F97316] text-white'
        : s === 'ABORTED' || s === 'STOPPED'
          ? 'bg-amber-500 text-white'
          : s === 'FAILED' || s === 'TIMED_OUT'
            ? 'bg-[#EF4444] text-white'
            : 'bg-[#F3F4F6] text-[#6B7280]'

  return (
    <div className={`flex-1 rounded-2xl border-2 p-4 transition-all ${borderClass}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span
            className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-extrabold shrink-0 ${numClass}`}
          >
            {index + 1}
          </span>
          <div>
            <p className="text-[10px] font-mono font-semibold text-[#6B7280]">{step.id}</p>
            <h4 className="text-[14px] font-bold text-[#111827] leading-tight">{step.label}</h4>
          </div>
        </div>
        <StatusPill status={s} />
      </div>

      <p className="mt-2.5 text-[11px] text-[#6B7280] leading-relaxed">{step.description}</p>

      {(step.started_at || step.completed_at) && (
        <div className="mt-3 pt-2.5 border-t border-[#E5E7EB]/70 space-y-0.5 text-[10px] text-[#6B7280] tabular-nums">
          {step.started_at && <div>Started: {formatDateTime(step.started_at)}</div>}
          {step.completed_at && <div>Finished: {formatDateTime(step.completed_at)}</div>}
        </div>
      )}

      {step.error && (
        <div className="mt-2 rounded-lg bg-red-100/70 px-2.5 py-1.5 text-[10px] text-red-800 break-words">
          {step.error}
        </div>
      )}
    </div>
  )
}

export default function PipelineControl({ refreshTick, onRefreshingChange }) {
  const initialData = api.peekPipelineStatus()
  const [data, setData] = useState(initialData)
  const [selectedArn, setSelectedArn] = useState(
    () => initialData?.selected_execution?.execution_arn || '',
  )
  const [loading, setLoading] = useState(() => !initialData)
  const [starting, setStarting] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [confirmStop, setConfirmStop] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [warning, setWarning] = useState('')

  const loadStatus = useCallback(
    async (arnOverride, forceRefresh = false) => {
      const targetArn = arnOverride !== undefined ? arnOverride : selectedArn || undefined
      const params = { execution_arn: targetArn }
      const cached = api.peekPipelineStatus(params)
      if (!forceRefresh && cached) {
        setData(cached)
        if (!arnOverride && !selectedArn && cached.selected_execution?.execution_arn) {
          setSelectedArn(cached.selected_execution.execution_arn)
        }
        setLoading(false)
        setError('')
        return
      }

      if (!cached) setLoading(true)
      setError('')
      onRefreshingChange?.(true)
      try {
        const res = await api.getPipelineStatus({
          ...params,
          ...(forceRefresh ? { refresh: 'true' } : {}),
        })
        setData(res)
        if (!arnOverride && !selectedArn && res.selected_execution?.execution_arn) {
          setSelectedArn(res.selected_execution.execution_arn)
        }
      } catch (err) {
        setError(err.message || 'Could not retrieve AWS Step Functions status.')
      } finally {
        setLoading(false)
        onRefreshingChange?.(false)
      }
    },
    [selectedArn, onRefreshingChange],
  )

  const lastRefreshTickRef = useRef(refreshTick)
  useEffect(() => {
    const isManualRefresh = refreshTick !== lastRefreshTickRef.current
    lastRefreshTickRef.current = refreshTick
    loadStatus(undefined, isManualRefresh)
  }, [refreshTick])

  const executions = data?.executions || []
  const selectedExec = data?.selected_execution
  const runningExecution = executions.find(
    (ex) => String(ex.status || '').toUpperCase() === 'RUNNING',
  )
  const hasRunningExecution = Boolean(runningExecution)

  const handleStartPipeline = async () => {
    if (starting || hasRunningExecution) return
    setStarting(true)
    setConfirmStop(false)
    setError('')
    setNotice('')
    setWarning('')
    try {
      const res = await api.startPipeline()
      const timeLabel = new Date().toLocaleTimeString('en-IN', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      })
      setNotice(`Sync started at ${timeLabel} • ${res.name}`)
      setSelectedArn(res.execution_arn)
      await loadStatus(res.execution_arn, true)
    } catch (err) {
      setError(err.message || 'Failed to start Step Functions batch pipeline.')
    } finally {
      setStarting(false)
    }
  }

  const handleStopPipeline = async () => {
    const targetArn =
      (selectedExec && String(selectedExec.status).toUpperCase() === 'RUNNING'
        ? selectedExec.execution_arn
        : null) || runningExecution?.execution_arn

    if (!targetArn || stopping) return

    setStopping(true)
    setConfirmStop(false)
    setError('')
    setNotice('')
    setWarning('')
    try {
      const res = await api.stopPipeline(targetArn)
      const timeLabel = new Date().toLocaleTimeString('en-IN', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      })
      setNotice(`Stop requested at ${timeLabel} • execution aborted`)
      if (res.glue_warning) {
        setWarning(res.glue_warning)
      }
      setSelectedArn(targetArn)
      await loadStatus(targetArn, true)
    } catch (err) {
      setError(err.message || 'Failed to stop the running sync execution.')
    } finally {
      setStopping(false)
    }
  }

  const handleSelectExecution = (arn) => {
    setConfirmStop(false)
    setSelectedArn(arn)
    loadStatus(arn, true)
  }

  const steps = data?.steps || [
    {
      id: 'BronzeToSilver',
      label: 'Bronze to Silver',
      description: 'Cleanses raw POS & batch files into typed Silver Parquet tables.',
      status: 'PENDING',
    },
    {
      id: 'SilverToGold',
      label: 'Silver to Gold',
      description: 'Builds curated fact and dimension Gold layer datasets.',
      status: 'PENDING',
    },
    {
      id: 'GoldToRedshift',
      label: 'Gold to Redshift',
      description: 'Loads Gold warehouse tables into Amazon Redshift Serverless.',
      status: 'PENDING',
    },
  ]

  return (
    <div className="space-y-4">
      {/* Header Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5E7EB] bg-white px-5 py-4 shadow-card">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FFF7ED] text-[#F97316] shrink-0">
            <Workflow className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-[15px] font-bold text-[#111827] leading-tight">
              Data Sync &amp; Scheduled Jobs
            </h2>
            <p className="mt-0.5 text-[11px] text-[#6B7280]">
              Manage scheduled warehouse sync and ETL jobs
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => loadStatus(selectedArn || undefined, true)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-3.5 py-2.5 text-[12px] font-semibold text-[#111827] hover:bg-[#F5F6F8] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-[#F97316] ${loading ? 'animate-spin' : ''}`} />
            Refresh Status
          </button>

          {hasRunningExecution && (
            confirmStop ? (
              <div className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-2.5 py-1.5">
                <span className="text-[11px] font-semibold text-red-700 mr-1">Abort run?</span>
                <button
                  type="button"
                  onClick={handleStopPipeline}
                  disabled={stopping}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#EF4444] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-red-600 disabled:opacity-60"
                >
                  {stopping ? <Loader2 className="h-3 w-3 animate-spin" /> : <Square className="h-3 w-3 fill-white" />}
                  {stopping ? 'Stopping...' : 'Confirm'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmStop(false)}
                  disabled={stopping}
                  className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#374151] hover:bg-[#F3F4F6]"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmStop(true)}
                disabled={stopping}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-300 bg-white px-3.5 py-2.5 text-[12px] font-bold text-[#EF4444] hover:bg-red-50 disabled:opacity-60 transition-colors"
                title="Stop the currently running Step Functions execution (and active Glue runs)"
              >
                <Square className="h-3.5 w-3.5 fill-[#EF4444]" />
                Stop Sync
              </button>
            )
          )}

          <button
            type="button"
            onClick={handleStartPipeline}
            disabled={starting || hasRunningExecution}
            title={
              hasRunningExecution
                ? 'A warehouse sync execution is already running. Click Refresh Status to check progress.'
                : 'Trigger a manual warehouse sync'
            }
            className="inline-flex items-center gap-2 rounded-xl bg-[#F97316] px-4 py-2.5 text-[12px] font-bold text-white hover:bg-[#EA580C] disabled:opacity-60 disabled:cursor-not-allowed shadow-sm transition-colors"
          >
            {starting || hasRunningExecution ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Play className="h-4 w-4 fill-white" />
            )}
            {starting ? 'Starting...' : hasRunningExecution ? 'Sync Running...' : 'Run Sync Now'}
          </button>
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-3 text-[12px] font-semibold text-[#15803D]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {warning && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[12px] text-amber-800">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
          <span>{warning}</span>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[12px] text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#EF4444]" />
          <span>{error}</span>
        </div>
      )}

      {/* 3-Step Visual Tracker */}
      <div className="rounded-2xl border border-[#E5E7EB] bg-white p-5 shadow-card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[14px] font-bold text-[#111827]">Sync Progress Tracker</h3>
            <p className="text-[11px] text-[#6B7280]">
              {selectedExec
                ? `Inspecting run: ${selectedExec.name}`
                : 'No sync runs found yet. Click Run Sync Now to start a manual refresh.'}
            </p>
          </div>
          {selectedExec && <StatusPill status={selectedExec.status} />}
        </div>

        <div className="flex flex-col lg:flex-row items-stretch gap-3">
          {steps.map((step, idx) => (
            <React.Fragment key={step.id}>
              <StepNode step={step} index={idx} />
              {idx < steps.length - 1 && (
                <div className="flex items-center justify-center shrink-0">
                  <ArrowRight className="h-5 w-5 text-[#9CA3AF] rotate-90 lg:rotate-0" />
                </div>
              )}
            </React.Fragment>
          ))}
        </div>

        {selectedExec?.error && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-[11px] text-red-800">
            <strong className="font-bold">Execution Error ({selectedExec.error}):</strong>{' '}
            {selectedExec.cause || 'See AWS Step Functions console for details.'}
          </div>
        )}
      </div>

      {/* Execution History Table */}
      <div className="rounded-2xl border border-[#E5E7EB] bg-white shadow-card overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#E5E7EB]">
          <div>
            <h3 className="text-[14px] font-bold text-[#111827]">Execution History</h3>
            <p className="text-[11px] text-[#6B7280]">
              Click any execution row to inspect its 3-step stage status above
            </p>
          </div>
          {data?.checked_at && (
            <span className="text-[10px] text-[#9CA3AF] tabular-nums">
              Checked {formatDateTime(data.checked_at)}
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-[12px] divide-y divide-[#E5E7EB]">
            <thead className="bg-[#F9FAFB]">
              <tr>
                <th className="px-5 py-2.5 text-left font-semibold text-[#374151]">Execution Name</th>
                <th className="px-5 py-2.5 text-left font-semibold text-[#374151]">Status</th>
                <th className="px-5 py-2.5 text-left font-semibold text-[#374151]">Started</th>
                <th className="px-5 py-2.5 text-left font-semibold text-[#374151]">Completed</th>
                <th className="px-5 py-2.5 text-right font-semibold text-[#374151]">Duration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F3F4F6]">
              {loading && executions.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-[#6B7280]">
                    <Loader2 className="mx-auto h-5 w-5 animate-spin text-[#F97316] mb-2" />
                    Fetching recent Step Functions executions...
                  </td>
                </tr>
              ) : executions.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-[#6B7280]">
                    No executions recorded for this state machine yet.
                  </td>
                </tr>
              ) : (
                executions.map((ex) => {
                  const isSelected = selectedExec?.execution_arn === ex.execution_arn
                  return (
                    <tr
                      key={ex.execution_arn}
                      onClick={() => handleSelectExecution(ex.execution_arn)}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-[#FFF7ED]' : 'hover:bg-[#F9FAFB]'
                      }`}
                    >
                      <td className="px-5 py-3 font-mono font-semibold text-[#111827] whitespace-nowrap">
                        {ex.name}
                      </td>
                      <td className="px-5 py-3">
                        <StatusPill status={ex.status} />
                      </td>
                      <td className="px-5 py-3 text-[#374151] tabular-nums whitespace-nowrap">
                        {formatDateTime(ex.start_date)}
                      </td>
                      <td className="px-5 py-3 text-[#374151] tabular-nums whitespace-nowrap">
                        {ex.stop_date ? formatDateTime(ex.stop_date) : '—'}
                      </td>
                      <td className="px-5 py-3 text-right font-medium text-[#111827] tabular-nums whitespace-nowrap">
                        {ex.duration_seconds !== null && ex.duration_seconds !== undefined
                          ? `${ex.duration_seconds}s`
                          : '—'}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
