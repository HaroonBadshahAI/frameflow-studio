import { motion } from 'motion/react';
import { Loader2, XCircle } from 'lucide-react';
import type { JobProgressEvent, JobStage } from '../types/extraction';

interface ProgressPanelProps {
  event: JobProgressEvent;
  onCancel: () => void;
}

const STAGE_LABELS: Record<JobStage, string> = {
  queued: 'Preparing extraction job',
  acquiring: 'Acquiring source stream',
  probing: 'Inspecting video resolution',
  analyzing: 'Scanning frames for UI changes',
  selecting: 'Filtering presenters and duplicates',
  extracting: 'Capturing native-resolution PNGs',
  understanding: 'Detecting titles and visual focus',
  voicing: 'Synthesizing local neural voice-over',
  animating: 'Rendering motion graphics MP4',
  clipping: 'Cutting individual MP4 segments',
  cleaning: 'Cleaning temporary workspace files',
  completed: 'Completed',
  failed: 'Stopped',
};

const MILESTONE_ORDER: JobStage[] = [
  'acquiring',
  'analyzing',
  'extracting',
  'animating',
];

export function ProgressPanel({ event, onCancel }: ProgressPanelProps) {
  const pct = Math.max(2, Math.min(100, event.progress));

  const stageRank = (() => {
    switch (event.stage) {
      case 'queued':
      case 'acquiring':
      case 'probing':
        return 0;
      case 'analyzing':
      case 'selecting':
        return 1;
      case 'extracting':
      case 'understanding':
        return 2;
      default:
        return 3;
    }
  })();

  return (
    <section
      aria-live="polite"
      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-950 dark:bg-blue-600 text-blue-400 dark:text-white">
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-950 dark:text-white">
              {STAGE_LABELS[event.stage]}
            </h2>
            <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-300 truncate">{event.message}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={onCancel}
          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
        >
          <XCircle className="h-4 w-4" aria-hidden="true" />
          Cancel
        </button>
      </div>

      {/* Linear Progress Rail */}
      <div
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Extraction progress"
        className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
      >
        <motion.div
          className="h-full rounded-full bg-blue-600"
          initial={{ width: '2%' }}
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
        />
      </div>

      {/* Stage Milestones */}
      <div className="grid grid-cols-4 gap-2 pt-1">
        {MILESTONE_ORDER.map((key, idx) => {
          const labels = ['01 Acquire', '02 Analyze', '03 Extract', '04 Animate'];
          const isDone = idx < stageRank;
          const isActive = idx === stageRank;
          return (
            <div
              key={key}
              className={`border-t-2 pt-2 text-xs font-mono tabular-nums ${
                isDone
                  ? 'border-slate-900 dark:border-slate-200 text-slate-900 dark:text-slate-100 font-semibold'
                  : isActive
                    ? 'border-blue-600 text-blue-700 dark:text-blue-400 font-semibold'
                    : 'border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-500'
              }`}
            >
              {labels[idx]}
            </div>
          );
        })}
      </div>

      {/* Metrics Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800 pt-3 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
        <span>{pct}% complete</span>
        <div className="flex items-center gap-3">
          {typeof event.framesAnalyzed === 'number' && (
            <span>
              Frames: {event.framesAnalyzed}
              {event.totalFramesEstimated ? ` / ~${event.totalFramesEstimated}` : ''}
            </span>
          )}
          {typeof event.scenesExtracted === 'number' && (
            <span>
              Extracted: {event.scenesExtracted}
              {event.totalScenesTarget ? ` / ${event.totalScenesTarget}` : ''}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
