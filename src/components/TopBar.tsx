import { motion, useScroll, useSpring } from 'motion/react';
import { ArrowRight, RotateCcw } from 'lucide-react';

export type StudioTab = 'player' | 'motion' | 'gallery' | 'clipper';

interface TopBarProps {
  activeView: 'landing' | 'studio';
  hasSession: boolean;
  onGoLanding: () => void;
  onGoStudio: (tab?: StudioTab) => void;
  onResetSession: () => void;
}

export function TopBar({
  activeView,
  hasSession,
  onGoLanding,
  onGoStudio,
  onResetSession,
}: TopBarProps) {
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
          onClick={(e) => {
            e.preventDefault();
            onGoLanding();
          }}
          className="text-base font-bold tracking-tight text-slate-950 whitespace-nowrap shrink-0"
        >
          Scene Extractor
        </a>

        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
        >
          {activeView === 'landing' ? (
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
                Features
              </a>
              <a
                href="#technical-specs"
                className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
              >
                Specs
              </a>
              <a
                href="/studio?tab=player"
                onClick={(e) => {
                  e.preventDefault();
                  onGoStudio('player');
                }}
                className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
              >
                Player &amp; Editor
              </a>
            </>
          ) : (
            <>
              <a
                href="/"
                onClick={(e) => {
                  e.preventDefault();
                  onGoLanding();
                }}
                className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
              >
                Overview
              </a>
              <button
                type="button"
                onClick={() => onGoStudio('player')}
                className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
              >
                Player &amp; Editor
              </button>
              <button
                type="button"
                onClick={() => onGoStudio('motion')}
                className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
              >
                Motion Studio
              </button>
              <button
                type="button"
                onClick={() => onGoStudio('gallery')}
                className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
              >
                Scene Gallery
              </button>
              <button
                type="button"
                onClick={() => onGoStudio('clipper')}
                className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
              >
                Video Clipper
              </button>
            </>
          )}
        </nav>

        <div className="flex items-center shrink-0">
          {activeView === 'landing' ? (
            <a
              href="/studio"
              onClick={(e) => {
                e.preventDefault();
                onGoStudio();
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              Launch Studio
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          ) : hasSession ? (
            <button
              type="button"
              onClick={onResetSession}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              New Project
            </button>
          ) : (
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onGoLanding();
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              Back to Home
            </a>
          )}
        </div>
      </div>

      {activeView === 'landing' && (
        <motion.div
          aria-hidden="true"
          style={{ scaleX: smoothProgress, transformOrigin: '0% 50%' }}
          className="h-[2px] w-full bg-blue-600"
        />
      )}
    </header>
  );
}
