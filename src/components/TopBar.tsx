import { motion, useScroll, useSpring } from 'motion/react';
import { ArrowRight, Moon, RotateCcw, Sun } from 'lucide-react';
import type { AppTheme } from '../hooks/useTheme';

export type StudioTab =
  | 'player'
  | 'motion'
  | 'gallery'
  | 'clipper'
  | 'audio'
  | 'transcript'
  | 'scraper';

interface TopBarProps {
  activeView: 'landing' | 'studio';
  hasSession: boolean;
  theme: AppTheme;
  onToggleTheme: () => void;
  onGoLanding: () => void;
  onGoStudio: (tab?: StudioTab) => void;
  onResetSession: () => void;
}

export function TopBar({
  activeView,
  hasSession,
  theme,
  onToggleTheme,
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
    <header className="sticky top-0 z-30 h-14 border-b border-slate-200/90 dark:border-slate-800/90 bg-white/90 dark:bg-slate-950/90 backdrop-blur-xl pt-safe">
      <div className="mx-auto flex h-full max-w-7xl items-center justify-between gap-4 sm:gap-8 px-4 sm:px-6 lg:px-8">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            onGoLanding();
          }}
          className="text-base font-bold tracking-tight text-slate-950 dark:text-white whitespace-nowrap shrink-0"
        >
          Scene Extractor
        </a>

        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300"
        >
          {activeView === 'landing' ? (
            <>
              <a
                href="#workflow-showcase"
                className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Workflow
              </a>
              <a
                href="#capabilities"
                className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Features
              </a>
              <a
                href="#technical-specs"
                className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Specs
              </a>
              <a
                href="/studio?tab=player"
                onClick={(e) => {
                  e.preventDefault();
                  onGoStudio('player');
                }}
                className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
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
                className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Overview
              </a>
              <button
                type="button"
                onClick={() => onGoStudio('player')}
                className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Player &amp; Editor
              </button>
              <button
                type="button"
                onClick={() => onGoStudio('audio')}
                className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Audio
              </button>
              <button
                type="button"
                onClick={() => onGoStudio('transcript')}
                className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Subtitles
              </button>
              <button
                type="button"
                onClick={() => onGoStudio('scraper')}
                className="hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Media Scraper
              </button>
            </>
          )}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="theme-toggle-btn"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4 text-amber-400" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4 text-slate-700" aria-hidden="true" />
            )}
          </button>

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
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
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
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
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
