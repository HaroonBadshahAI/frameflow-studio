import { Loader2, XCircle } from 'lucide-react';
import type { JobProgressEvent, JobStage } from '../types/extraction';

interface ProgressPanelProps {
  event: JobProgressEvent;
  onCancel: () => void;
}

const STAGE_LABELS: Record<JobStage, string> = {
  queued: 'Preparing job',
  acquiring: 'Acquiring video stream',
  probing: 'Inspecting resolution',
  analyzing: 'Analyzing low-res frames',
  selecting: 'Filtering presenters & duplicates',
  extracting: 'Capturing original-res PNGs',
  understanding: 'Understanding visual context',
  voicing: 'Generating voice-over',
  animating: 'Rendering motion graphics',
  clipping: 'Cutting video clips',
  cleaning: 'Cleaning temporary files',
  completed: 'Completed',
  failed: 'Stopped',
};

export function ProgressPanel({ event, onCancel }: ProgressPanelProps) {
  const pct = Math.max(2, Math.min(100, event.progress));

  return (
    <section
      aria-live="polite"
      className="rounded-2xl border border-slate-200/90 bg-white p-5 sm:p-6"
    >
      <div className="flex items-start justify-between gap-4 mb-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900">
              {STAGE_LABELS[event.stage]}
            </h2>
            <p className="text-sm text-slate-600 truncate">{event.message}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={onCancel}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
        >
          <XCircle className="h-4 w-4" aria-hidden="true" />
          Cancel
        </button>
      </div>

      {/* Progress bar */}
      <div
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Extraction progress"
        className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100"
      >
        <div
          className="h-full rounded-full bg-blue-600 transition-all duration-200"
          style={{ width: `${pct}%` }}
        />
      </div>

      {/* Metrics footer */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 font-mono tabular-nums">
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
