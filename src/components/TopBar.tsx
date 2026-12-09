import { motion, useScroll, useSpring } from 'motion/react';
import { ArrowDown, RotateCcw } from 'lucide-react';

interface TopBarProps {
  hasSession: boolean;
  onReset: () => void;
}

export function TopBar({ hasSession, onReset }: TopBarProps) {
  const { scrollYProgress } = useScroll();
  const smoothProgress = useSpring(scrollYProgress, {
    stiffness: 240,
    damping: 32,
    restDelta: 0.001,
  });

  return (
    <header className="sticky top-0 z-30 h-14 border-b border-slate-200/90 bg-white/90 backdrop-blur-xl pt-safe">
      <div className="mx-auto flex h-full max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
        <a
          href="/"
          className="text-base font-bold tracking-tight text-slate-950 whitespace-nowrap shrink-0"
        >
          Scene Extractor
        </a>

        <nav
          aria-label="Primary sections"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
        >
          {hasSession ? (
            <>
              <a
                href="#source-panel"
                className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
              >
                Source
              </a>
              <a
                href="#motion-video"
                className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
              >
                Motion
              </a>
              <a
                href="#scene-gallery"
                className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
              >
                Scenes
              </a>
              <a
                href="#video-clipper"
                className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
              >
                Clips
              </a>
            </>
          ) : (
            <>
              <a
                href="#workflow-showcase"
                className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
              >
                Workflow
              </a>
              <a
                href="#capabilities"
                className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
              >
                Capabilities
              </a>
              <a
                href="#technical-specs"
                className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
              >
                Architecture
              </a>
              <a
                href="#studio-workspace"
                className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
              >
                Studio
              </a>
            </>
          )}
        </nav>

        <div className="flex items-center shrink-0">
          {hasSession ? (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              New Extraction
            </button>
          ) : (
            <a
              href="#studio-workspace"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-slate-950 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              Open Studio
              <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>

      {/* Subtle scroll progress hairline */}
      <motion.div
        aria-hidden="true"
        style={{ scaleX: smoothProgress, transformOrigin: '0% 50%' }}
        className="h-[2px] w-full bg-blue-600"
      />
    </header>
  );
}
