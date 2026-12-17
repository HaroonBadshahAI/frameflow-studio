import { useEffect } from 'react';
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react';
import type { ExtractedScene } from '../types/extraction';

interface LightboxModalProps {
  scenes: ExtractedScene[];
  activeIndex: number | null;
  onClose: () => void;
  onNavigate: (nextIndex: number) => void;
}

export function LightboxModal({
  scenes,
  activeIndex,
  onClose,
  onNavigate,
}: LightboxModalProps) {
  const isOpen = activeIndex !== null && activeIndex >= 0 && activeIndex < scenes.length;
  const scene = isOpen ? scenes[activeIndex] : null;

  useEffect(() => {
    if (!isOpen || activeIndex === null) return;

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowLeft' && activeIndex > 0) {
        onNavigate(activeIndex - 1);
      } else if (e.key === 'ArrowRight' && activeIndex < scenes.length - 1) {
        onNavigate(activeIndex + 1);
      }
    };

    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, activeIndex, scenes.length, onClose, onNavigate]);

  if (!scene || activeIndex === null) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Scene ${scene.index} preview`}
      className="fixed inset-0 z-50 flex flex-col bg-slate-950/95 text-white backdrop-blur-sm"
    >
      {/* Top bar */}
      <div className="flex items-center justify-between gap-4 border-b border-white/10 px-4 py-3 pt-safe">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-white truncate">
            Scene #{String(activeIndex + 1).padStart(2, '0')} · {scene.timestampFormatted}
            {scene.detectedTitle ? ` · ${scene.detectedTitle}` : ''}
          </p>
          <p className="text-xs text-slate-300 font-mono tabular-nums">
            {scene.width}×{scene.height} · {scene.changeReason}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <a
            href={`${scene.url}?download=1`}
            download={scene.filename}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Download PNG
          </a>
          <button
            type="button"
            aria-label="Close preview"
            onClick={onClose}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-white/10 text-white hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Image viewport */}
      <div className="relative flex flex-1 min-h-0 items-center justify-center overflow-hidden p-3 sm:p-6">
        <img
          src={scene.url}
          alt={`Scene ${scene.index} at ${scene.timestampFormatted}`}
          draggable={false}
          className="max-h-full max-w-full object-contain rounded-lg"
        />
      </div>

      {/* Bottom navigation */}
      <div className="flex items-center justify-between gap-4 border-t border-white/10 px-4 py-3 pb-safe">
        <button
          type="button"
          onClick={() => onNavigate(activeIndex - 1)}
          disabled={activeIndex <= 0}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold text-white hover:bg-white/20 disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          Previous
        </button>

        <span className="text-xs text-slate-300 font-mono tabular-nums">
          {activeIndex + 1} / {scenes.length}
        </span>

        <button
          type="button"
          onClick={() => onNavigate(activeIndex + 1)}
          disabled={activeIndex >= scenes.length - 1}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold text-white hover:bg-white/20 disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          Next
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
