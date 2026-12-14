import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  CircleDashed,
  Clock,
  Loader2,
  Terminal,
  XCircle,
} from 'lucide-react';
import { formatElapsedMs, summarizeAgentSteps } from '../lib/agentRuntime';
import type {
  AgentLogEntry,
  AgentQueueItem,
  AgentStepItem,
} from '../types/extraction';

export interface AgentRuntimePanelProps {
  agentName: string;
  headline: string;
  substatus?: string;
  progress: number;
  startedAt?: number;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  steps: AgentStepItem[];
  queueItems?: AgentQueueItem[];
  queueTitle?: string;
  logs?: AgentLogEntry[];
  onCancel?: () => void;
  compact?: boolean;
  testId?: string;
}

export function AgentRuntimePanel({
  agentName,
  headline,
  substatus,
  progress,
  startedAt,
  status,
  steps,
  queueItems,
  queueTitle = 'Live Execution Queue',
  logs,
  onCancel,
  compact = false,
  testId = 'agent-runtime-panel',
}: AgentRuntimePanelProps) {
  const anchorRef = useRef<number>(startedAt ?? Date.now());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [frozenElapsedMs, setFrozenElapsedMs] = useState<number | null>(null);
  const logContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof startedAt === 'number' && startedAt > 0) {
      anchorRef.current = startedAt;
    }
  }, [startedAt]);

  useEffect(() => {
    if (status !== 'running') {
      setFrozenElapsedMs((prev) => prev ?? Math.max(0, Date.now() - (startedAt ?? anchorRef.current)));
      return;
    }
    setFrozenElapsedMs(null);
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 100);
    return () => window.clearInterval(id);
  }, [status, startedAt]);

  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [logs?.length]);

  const elapsedFormatted = useMemo(() => {
    if (status !== 'running') {
      if (logs && logs.length > 0) {
        return logs[logs.length - 1].ts;
      }
      return formatElapsedMs(frozenElapsedMs ?? 0);
    }
    const start = startedAt ?? anchorRef.current;
    return formatElapsedMs(Math.max(0, nowMs - start));
  }, [frozenElapsedMs, logs, nowMs, startedAt, status]);

  const pct = Math.max(2, Math.min(100, Math.round(progress)));
  const summary = useMemo(() => summarizeAgentSteps(steps), [steps]);

  const queueCounts = useMemo(() => {
    if (!queueItems || queueItems.length === 0) return null;
    let done = 0;
    let active = 0;
    let failed = 0;
    let remaining = 0;
    for (const q of queueItems) {
      if (q.status === 'done') done++;
      else if (q.status === 'active') active++;
      else if (q.status === 'failed') failed++;
      else remaining++;
    }
    return { done, active, failed, remaining, total: queueItems.length };
  }, [queueItems]);

  const isRunning = status === 'running';
  const isCompleted = status === 'completed';
  const isFailed = status === 'failed';

  return (
    <section
      aria-live="polite"
      data-testid={testId}
      className={`relative overflow-hidden rounded-2xl border transition-colors ${
        isFailed
          ? 'border-red-200 dark:border-red-900/70 bg-white dark:bg-slate-900'
          : isCompleted
            ? 'border-emerald-200 dark:border-emerald-900/70 bg-white dark:bg-slate-900'
            : 'border-blue-200/90 dark:border-blue-900/70 bg-white dark:bg-slate-900'
      } ${compact ? 'p-4 space-y-3.5' : 'p-5 sm:p-6 space-y-5'} shadow-[0_2px_10px_rgba(15,23,42,0.05)]`}
    >
      {/* Subtle Live Grid Ambient Glow while Running */}
      {isRunning && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-blue-500 via-cyan-400 to-indigo-500 opacity-90"
        />
      )}

      {/* Header: Animated Orbital Node + Status + Elapsed Clock + Cancel */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3.5 min-w-0">
          {/* Animated Agent Orbital Visual Core */}
          <div className="relative flex h-12 w-12 shrink-0 items-center justify-center">
            {isRunning && (
              <>
                <motion.span
                  aria-hidden="true"
                  className="absolute inset-0 rounded-2xl border border-blue-500/40 dark:border-blue-400/40"
                  animate={{ scale: [1, 1.22, 1], opacity: [0.65, 0, 0.65] }}
                  transition={{ duration: 1.9, repeat: Infinity, ease: 'easeInOut' }}
                />
                <motion.span
                  aria-hidden="true"
                  className="absolute inset-0.5 rounded-xl border-2 border-dashed border-blue-500/50 dark:border-cyan-400/50"
                  animate={{ rotate: 360 }}
                  transition={{ duration: 8, repeat: Infinity, ease: 'linear' }}
                />
              </>
            )}

            <div
              className={`relative z-10 flex h-10 w-10 items-center justify-center rounded-xl border shadow-sm ${
                isFailed
                  ? 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/60 text-red-600 dark:text-red-400'
                  : isCompleted
                    ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                    : 'border-blue-500/30 bg-slate-950 dark:bg-blue-600 text-cyan-300 dark:text-white'
              }`}
            >
              {isFailed ? (
                <AlertTriangle className="h-5 w-5" aria-hidden="true" />
              ) : isCompleted ? (
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Bot className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                {agentName}
              </span>
              <span
                data-testid={`${testId}-state-badge`}
                className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wide ${
                  isRunning
                    ? 'bg-blue-50 dark:bg-blue-950/80 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                    : isCompleted
                      ? 'bg-emerald-50 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                      : 'bg-red-50 dark:bg-red-950/80 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800'
                }`}
              >
                {isRunning && (
                  <span className="relative flex h-1.5 w-1.5">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-500 opacity-75" />
                    <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-blue-600 dark:bg-cyan-400" />
                  </span>
                )}
                {isRunning ? 'Live Runtime' : isCompleted ? 'Completed' : status}
              </span>
            </div>

            <h3 className="mt-1 text-sm sm:text-base font-bold text-slate-950 dark:text-white leading-snug">
              {headline}
            </h3>
            {substatus && (
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 truncate">
                {substatus}
              </p>
            )}
          </div>
        </div>

        {/* Right: Live Elapsed Clock + Done/Remaining Counts + Cancel */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            data-testid={`${testId}-clock`}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 font-mono text-xs font-semibold text-slate-800 dark:text-slate-200 tabular-nums"
          >
            <Clock className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <span>{elapsedFormatted}</span>
          </div>

          <div className="inline-flex min-h-[34px] items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 font-mono text-xs font-bold text-slate-900 dark:text-white tabular-nums">
            {pct}%
          </div>

          {onCancel && isRunning && (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
              Cancel
            </button>
          )}
        </div>
      </div>

      {/* Animated Progress Bar + Done / Active / Remaining Telemetry Strip */}
      <div className="space-y-2">
        <div
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${agentName} progress`}
          className="relative h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
        >
          <motion.div
            className={`relative h-full rounded-full ${
              isFailed
                ? 'bg-red-600'
                : isCompleted
                  ? 'bg-emerald-600'
                  : 'bg-gradient-to-r from-blue-600 via-blue-500 to-cyan-500'
            }`}
            initial={{ width: '4%' }}
            animate={{ width: `${pct}%` }}
            transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
          >
            {isRunning && (
              <motion.span
                aria-hidden="true"
                className="absolute inset-y-0 w-24 bg-gradient-to-r from-transparent via-white/45 to-transparent"
                animate={{ x: ['-100%', '450%'] }}
                transition={{ duration: 1.5, repeat: Infinity, ease: 'linear' }}
              />
            )}
          </motion.div>
        </div>

        {/* Done vs Active vs Remaining Step Counts */}
        <div
          data-testid={`${testId}-summary`}
          className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] tabular-nums"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-900">
              <Check className="h-3 w-3" aria-hidden="true" />
              {summary.doneCount} done
            </span>
            {summary.activeCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 dark:bg-blue-950/60 px-2 py-0.5 font-semibold text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-900">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                {summary.activeCount} running
              </span>
            )}
            <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
              <CircleDashed className="h-3 w-3" aria-hidden="true" />
              {summary.remainingCount} remaining
            </span>
          </div>

          {queueCounts && (
            <span className="text-slate-500 dark:text-slate-400">
              Queue: {queueCounts.done} done · {queueCounts.active} active · {queueCounts.remaining} queued
              {queueCounts.failed > 0 ? ` · ${queueCounts.failed} blocked` : ''}
            </span>
          )}
        </div>
      </div>

      {/* Pipeline Steps Grid (Clear Visual Breakdown: What's Done vs Active vs Remaining) */}
      <div
        data-testid={`${testId}-steps`}
        className={`grid gap-2.5 ${
          steps.length <= 2
            ? 'grid-cols-1 sm:grid-cols-2'
            : steps.length === 3
              ? 'grid-cols-1 sm:grid-cols-3'
              : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
        }`}
      >
        {steps.map((step, index) => {
          const stepDone = step.status === 'done';
          const stepActive = step.status === 'active';
          const stepFailed = step.status === 'failed';
          return (
            <div
              key={step.id}
              data-step-status={step.status}
              className={`relative rounded-xl border p-3 transition-all ${
                stepDone
                  ? 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/45 dark:bg-emerald-950/25'
                  : stepActive
                    ? 'border-blue-500/80 dark:border-blue-500/70 bg-blue-50/60 dark:bg-blue-950/35 shadow-[0_0_0_1px_rgba(37,99,235,0.12)]'
                    : stepFailed
                      ? 'border-red-300 dark:border-red-900 bg-red-50/50 dark:bg-red-950/30'
                      : 'border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 opacity-80'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-bold text-slate-400 dark:text-slate-500 tabular-nums">
                  0{index + 1}
                </span>

                {stepDone && (
                  <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase bg-emerald-100 dark:bg-emerald-900/70 text-emerald-800 dark:text-emerald-200">
                    <Check className="h-2.5 w-2.5" aria-hidden="true" />
                    Done
                  </span>
                )}
                {stepActive && (
                  <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase bg-blue-600 text-white">
                    <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                    Active
                  </span>
                )}
                {stepFailed && (
                  <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase bg-red-600 text-white">
                    Failed
                  </span>
                )}
                {step.status === 'remaining' && (
                  <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                    Remaining
                  </span>
                )}
              </div>

              <p
                className={`mt-2 text-xs font-bold leading-snug ${
                  stepDone
                    ? 'text-slate-950 dark:text-white'
                    : stepActive
                      ? 'text-blue-950 dark:text-white'
                      : stepFailed
                        ? 'text-red-900 dark:text-red-200'
                        : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {step.label}
              </p>

              {step.detail && (
                <p
                  className={`mt-1 truncate font-mono text-[11px] tabular-nums ${
                    stepDone
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : stepActive
                        ? 'text-blue-700 dark:text-cyan-300 font-medium'
                        : 'text-slate-500 dark:text-slate-500'
                  }`}
                >
                  {step.detail}
                </p>
              )}
            </div>
          );
        })}
      </div>

      {/* Live Item Queue Matrix (Individual Links / Files Completing in Real Time) */}
      {!compact && queueItems && queueItems.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {queueTitle} ({queueItems.length})
            </span>
          </div>
          <div className="grid max-h-36 grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
            {queueItems.map((item) => (
              <div
                key={item.id}
                className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${
                  item.status === 'done'
                    ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/25'
                    : item.status === 'active'
                      ? 'border-blue-300 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/35'
                      : item.status === 'failed'
                        ? 'border-red-200 dark:border-red-900/60 bg-red-50/40 dark:bg-red-950/25'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  {item.status === 'done' && (
                    <CheckCircle2
                      className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                      aria-hidden="true"
                    />
                  )}
                  {item.status === 'active' && (
                    <Loader2
                      className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-600 dark:text-cyan-400"
                      aria-hidden="true"
                    />
                  )}
                  {item.status === 'remaining' && (
                    <CircleDashed
                      className="h-3.5 w-3.5 shrink-0 text-slate-400"
                      aria-hidden="true"
                    />
                  )}
                  {item.status === 'failed' && (
                    <XCircle
                      className="h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400"
                      aria-hidden="true"
                    />
                  )}
                  <span className="truncate font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-100">
                    {item.label}
                  </span>
                </div>
                {item.metric && (
                  <span className="shrink-0 font-mono text-[10px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                    {item.metric}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Real-Time Agent Execution Log Console */}
      {logs && logs.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 p-3">
          <div className="flex items-center justify-between border-b border-slate-800 pb-1.5 mb-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-slate-400">
              <Terminal className="h-3 w-3 text-cyan-400" aria-hidden="true" />
              Real-Time Runtime Trace
            </span>
            <span className="font-mono text-[10px] text-slate-500 tabular-nums">
              {logs.length} event{logs.length === 1 ? '' : 's'}
            </span>
          </div>
          <div
            ref={logContainerRef}
            data-testid={`${testId}-logs`}
            className={`space-y-1 overflow-y-auto font-mono text-[11px] leading-relaxed ${
              compact ? 'max-h-24' : 'max-h-32'
            }`}
          >
            {logs.map((entry) => (
              <div key={entry.id} className="flex items-start gap-2">
                <span className="shrink-0 text-slate-500 tabular-nums">[{entry.ts}]</span>
                <span
                  className={
                    entry.level === 'done'
                      ? 'text-emerald-400'
                      : entry.level === 'warn'
                        ? 'text-amber-300'
                        : 'text-slate-200'
                  }
                >
                  {entry.message}
                </span>
              </div>
            ))}
            {isRunning && (
              <div className="flex items-center gap-2 text-cyan-400">
                <span className="text-slate-500 tabular-nums">[{elapsedFormatted}]</span>
                <span className="inline-flex items-center gap-1">
                  Awaiting next runtime event
                  <motion.span
                    aria-hidden="true"
                    animate={{ opacity: [1, 0, 1] }}
                    transition={{ duration: 0.85, repeat: Infinity }}
                  >
                    _
                  </motion.span>
                </span>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
