import { AlertTriangle, MonitorPlay, Upload } from 'lucide-react';
import type { ExtractionErrorInfo } from '../types/extraction';

interface ErrorNoticeProps {
  error: ExtractionErrorInfo;
  onSwitchToUpload: () => void;
  canRecordTab?: boolean;
  onStartTabCapture?: () => void;
  captureError?: string | null;
}

export function ErrorNotice({
  error,
  onSwitchToUpload,
  canRecordTab = false,
  onStartTabCapture,
  captureError,
}: ErrorNoticeProps) {
  return (
    <section
      role="alert"
      className="rounded-2xl border border-red-200 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
    >
      <div className="flex items-start gap-4">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-600 border border-red-100">
          <AlertTriangle className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="font-mono text-xs font-semibold text-red-700">
            Extraction Interrupted
          </p>
          <h2 className="mt-1 text-base font-bold text-slate-950">{error.message}</h2>
          {error.detail && (
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              {error.detail}
            </p>
          )}

          {error.partialMetadata?.title && (
            <div className="mt-4 flex items-center gap-3.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3">
              {error.partialMetadata.thumbnailUrl && (
                <img
                  src={error.partialMetadata.thumbnailUrl}
                  alt={error.partialMetadata.title}
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                  className="h-14 w-24 shrink-0 rounded-lg object-cover bg-slate-200"
                />
              )}
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-slate-950">
                  {error.partialMetadata.title}
                </p>
                {error.partialMetadata.author && (
                  <p className="truncate text-xs text-slate-500">
                    {error.partialMetadata.author}
                  </p>
                )}
              </div>
            </div>
          )}

          {error.canFallbackToUpload && (
            <div className="mt-5 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2.5">
                {canRecordTab && onStartTabCapture && (
                  <button
                    type="button"
                    onClick={onStartTabCapture}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 active:scale-[0.98] transition-all whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                  >
                    <MonitorPlay className="h-4 w-4 shrink-0" aria-hidden="true" />
                    Record Screen, Window, or Tab
                  </button>
                )}
                <button
                  type="button"
                  onClick={onSwitchToUpload}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 active:scale-[0.98] transition-all whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Switch to Video Upload Fallback
                </button>
              </div>
              {captureError && (
                <p className="text-xs text-red-600">{captureError}</p>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
