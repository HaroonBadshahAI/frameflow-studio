import { RotateCcw } from 'lucide-react';

interface TopBarProps {
  hasSession: boolean;
  onReset: () => void;
}

export function TopBar({ hasSession, onReset }: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 h-14 border-b border-slate-200/90 bg-white/90 backdrop-blur-md pt-safe">
      <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-8 px-4 sm:px-6">
        <a
          href="/"
          className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          Scene Extractor
        </a>

        <nav
          aria-label="Primary sections"
          className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600"
        >
          <a
            href="#source-panel"
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            Source
          </a>
          <a
            href="#extraction-options"
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            Filters
          </a>
          <a
            href="#motion-video"
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            Motion
          </a>
          <a
            href="#scene-gallery"
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            Scenes
          </a>
          <a
            href="#video-clipper"
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            Clips
          </a>
        </nav>

        <div className="flex items-center shrink-0">
          {hasSession ? (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              New Extraction
            </button>
          ) : (
            <a
              href="#source-panel"
              className="inline-flex min-h-[40px] items-center rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              Get Started
            </a>
          )}
        </div>
      </div>
    </header>
  );
}
