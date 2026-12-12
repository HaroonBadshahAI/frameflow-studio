import { useRef, useState } from 'react';
import {
  motion,
  useScroll,
  useTransform,
} from 'motion/react';
import {
  ArrowRight,
  Clapperboard,
  FileArchive,
  Film,
  Layers,
  Mic,
  Monitor,
  Play,
  ScanLine,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import heroMotionStudioImg from '../assets/images/hero_motion_studio_1796825124075.jpg';
import featureSceneCaptureImg from '../assets/images/feature_scene_capture_1796825125384.jpg';
import featureClipExportImg from '../assets/images/feature_clip_export_1796825124968.jpg';
import type { CaptionStylePreset, ExtractionSourceType } from '../types/extraction';
import type { StudioTab } from './TopBar';

interface LandingShowcaseProps {
  onOpenStudio: (opts?: { sourceMode?: ExtractionSourceType; tab?: StudioTab }) => void;
}

const PIPELINE_STEPS = [
  {
    id: 'analyze',
    step: '01',
    title: 'Intelligent Frame Scanning',
    summary:
      'Ingest YouTube tutorials, local MP4/MOV recordings, or live screen captures. Detects UI transitions, code changes, and modals while filtering blur and talking heads.',
    metric: 'Grid-diff + blur guard',
    output: 'Clean chronological anchors',
  },
  {
    id: 'ocr',
    step: '02',
    title: 'OCR Search, Filter & Reordering',
    summary:
      'Automatically reads UI headings to generate searchable scene titles. Filter by keyword or timestamp range and drag-and-drop cards into any custom sequence.',
    metric: 'OCR titles + drag-and-drop',
    output: 'ZIP & PDF export sequence',
  },
  {
    id: 'motion',
    step: '03',
    title: 'Remotion & Voice-Over Studio',
    summary:
      'Preview animations live in Remotion with drag-reorder timeline tracks, 0.5x–2.5x playback speed, custom transitions, four caption presets, and Piper voice-over.',
    metric: '0.5x–2.5x speed · 4 caption modes',
    output: 'Synchronized 1080p/720p MP4',
  },
  {
    id: 'clip',
    step: '04',
    title: 'Precision Video Clipping',
    summary:
      'Split long source videos or rendered walkthroughs into short individual MP4 clips by scene boundaries, fixed 5s–60s intervals, or custom start/end ranges.',
    metric: 'Scene, interval, or custom cuts',
    output: 'Individual MP4s + batch ZIP',
  },
] as const;

const CAPTION_DEMOS: Array<{
  id: CaptionStylePreset;
  label: string;
  headline: string;
  caption: string;
}> = [
  {
    id: 'lower_third',
    label: 'Lower Third',
    headline: 'Configure Webhook Endpoint',
    caption: 'Paste the signing secret and verify delivery status.',
  },
  {
    id: 'kinetic_highlight',
    label: 'Kinetic Word',
    headline: 'Run Production Build',
    caption: 'Execute npm run build before pushing container artifacts.',
  },
  {
    id: 'broadcast_bar',
    label: 'Broadcast Bar',
    headline: 'Analytics Dashboard Overview',
    caption: 'Compare weekly retention across active workspaces.',
  },
  {
    id: 'minimal_glass',
    label: 'Minimal Overlay',
    headline: 'Export Final Scene Sequence',
    caption: 'Download full-resolution PNGs, PDF handoff, or MP4 clips.',
  },
];

export function LandingShowcase({ onOpenStudio }: LandingShowcaseProps) {
  const heroRef = useRef<HTMLElement>(null);
  const pipelineRef = useRef<HTMLElement>(null);

  const [activePipelineIdx, setActivePipelineIdx] = useState(0);
  const [previewCaptionIdx, setPreviewCaptionIdx] = useState(1);

  const { scrollYProgress: heroScroll } = useScroll({
    target: heroRef,
    offset: ['start start', 'end start'],
  });
  const heroImageY = useTransform(heroScroll, [0, 1], [0, 48]);
  const heroOverlayY = useTransform(heroScroll, [0, 1], [0, -28]);
  const heroOpacity = useTransform(heroScroll, [0, 0.9], [1, 0.65]);

  const { scrollYProgress: pipelineScroll } = useScroll({
    target: pipelineRef,
    offset: ['start end', 'end start'],
  });
  const pipelineTrackX = useTransform(pipelineScroll, [0, 1], [-16, 16]);
  const pipelineFrameScale = useTransform(pipelineScroll, [0.1, 0.5, 0.9], [0.97, 1, 0.985]);

  const activeCaption = CAPTION_DEMOS[previewCaptionIdx];

  return (
    <div className="bg-white dark:bg-slate-950">
      {/* SECTION 1: Editorial Hero (Light & Dark Adaptive) */}
      <section
        ref={heroRef}
        className="relative overflow-hidden bg-slate-50 text-slate-950 dark:bg-[#080C16] dark:text-white studio-dark-grid border-b border-slate-200 dark:border-slate-900 transition-colors"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 -top-40 h-96 bg-radial from-blue-500/10 via-blue-400/5 to-transparent dark:from-blue-600/20 dark:via-blue-900/5"
        />

        <div className="mx-auto max-w-7xl px-4 pt-12 pb-16 sm:px-6 sm:pt-16 sm:pb-20 lg:px-8 lg:pt-20 lg:pb-24">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-stretch lg:gap-12">
            {/* Hero Left Column */}
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
              className="flex flex-col justify-between lg:col-span-6"
            >
              <div>
                <p className="text-xs font-semibold tracking-wide text-blue-600 dark:text-blue-400 font-mono">
                  100% Free Local Video Production Suite
                </p>

                <h1
                  className="mt-4 font-bold tracking-tight text-slate-950 dark:text-white text-balance"
                  style={{ fontSize: 'clamp(2.25rem, 4.1vw, 3.65rem)', lineHeight: 1.08 }}
                >
                  Turn tutorial videos into crisp screenshots, motion graphics, and short clips
                </h1>

                <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-600 dark:text-slate-300">
                  Extract clean, full-resolution UI steps from local recordings, YouTube links, or live screen capture. Search and reorder scenes, animate them in Remotion with synchronized local voice-over, and split long tutorials into ready-to-share MP4 clips.
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onOpenStudio({ tab: 'player' })}
                    className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-blue-600 px-6 py-3 text-sm font-semibold text-white hover:bg-blue-500 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                  >
                    Open Player &amp; Editor
                    <Play className="h-4 w-4" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenStudio({ sourceMode: 'upload', tab: 'motion' })}
                    className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-900 hover:bg-slate-100 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-900/70 dark:text-slate-100 dark:hover:bg-slate-800 dark:hover:border-slate-600 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
                  >
                    Scene Extractor Studio
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="mt-10 border-t border-slate-200 dark:border-slate-800/90 pt-5 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                <span>Zero API keys or subscriptions</span>
                <span aria-hidden="true">·</span>
                <span>Native PNG + ZIP + PDF</span>
                <span aria-hidden="true">·</span>
                <span>Remotion &amp; Piper TTS</span>
                <span aria-hidden="true">·</span>
                <span>MP4 multi-clip splitter</span>
              </div>
            </motion.div>

            {/* Hero Right Column: Parallax Studio Workstation Visual */}
            <motion.div
              style={{ opacity: heroOpacity }}
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
              className="relative flex flex-col lg:col-span-6"
            >
              <div className="relative flex-1 overflow-hidden rounded-2xl border border-slate-200 bg-slate-950 shadow-xl shadow-slate-900/10 dark:border-slate-800 dark:shadow-none min-h-[300px] sm:min-h-[380px]">
                <motion.img
                  style={{ y: heroImageY }}
                  src={heroMotionStudioImg}
                  alt="Scene Extractor motion graphics workstation showing software frames and timeline tracks"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover scale-105"
                />
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-t from-[#080C16] via-[#080C16]/35 to-transparent"
                />

                <motion.div
                  style={{ y: heroOverlayY }}
                  className="absolute inset-x-4 bottom-4 rounded-xl border border-white/15 bg-slate-950/90 backdrop-blur-md p-4"
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-300 font-mono tabular-nums">
                    <span className="font-semibold text-white">
                      Automated Walkthrough Timeline
                    </span>
                    <span>4 scenes · 14.7s · 30 fps</span>
                  </div>
                  <div className="mt-3 grid grid-cols-4 gap-2">
                    {[
                      { code: '01', name: 'Dashboard', dur: '3.4s', accent: 'bg-blue-500' },
                      { code: '02', name: 'API Keys', dur: '3.8s', accent: 'bg-sky-400' },
                      { code: '03', name: 'Terminal', dur: '4.1s', accent: 'bg-indigo-400' },
                      { code: '04', name: 'Short Clips', dur: '3.4s', accent: 'bg-emerald-400' },
                    ].map((block) => (
                      <div
                        key={block.code}
                        className="rounded-lg border border-slate-800 bg-slate-900/90 p-2"
                      >
                        <div className={`h-1 w-full rounded-full ${block.accent} mb-1.5`} />
                        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400">
                          <span>{block.code}</span>
                          <span>{block.dur}</span>
                        </div>
                        <p className="mt-0.5 truncate text-xs font-medium text-white">
                          {block.name}
                        </p>
                      </div>
                    ))}
                  </div>
                </motion.div>
              </div>
            </motion.div>
          </div>
        </div>
      </section>

      {/* SECTION 2: Scroll-Linked Pipeline Architecture Showcase */}
      <section
        ref={pipelineRef}
        id="workflow-showcase"
        className="scroll-mt-20 mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24 lg:px-8"
      >
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
          className="max-w-2xl"
        >
          <p className="text-xs font-semibold text-blue-600 dark:text-blue-400 font-mono">
            End-to-End Studio Pipeline
          </p>
          <h2
            className="mt-2 font-bold tracking-tight text-slate-950 dark:text-white text-balance"
            style={{ fontSize: 'clamp(1.6rem, 2.8vw, 2.35rem)', lineHeight: 1.15 }}
          >
            Every studio tool built into one automated creative flow
          </h2>
        </motion.div>

        <div className="mt-10 grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
          {/* Interactive Step Selector Column */}
          <div className="space-y-3 lg:col-span-5">
            {PIPELINE_STEPS.map((item, idx) => {
              const isActive = activePipelineIdx === idx;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActivePipelineIdx(idx)}
                  className={`w-full rounded-xl border p-4 text-left transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                    isActive
                      ? 'border-slate-950 dark:border-blue-500 bg-slate-950 dark:bg-blue-600/20 text-white'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-950 dark:text-slate-100 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/80'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-sm font-bold ${
                        isActive ? 'text-white' : 'text-slate-950 dark:text-white'
                      }`}
                    >
                      {item.step}. {item.title}
                    </span>
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        isActive ? 'text-blue-300' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {item.metric}
                    </span>
                  </div>
                  <p
                    className={`mt-1.5 text-xs leading-relaxed ${
                      isActive ? 'text-slate-300' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {item.summary}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Scroll-Scaled Live Interactive Stage Preview */}
          <motion.div
            style={{ scale: pipelineFrameScale }}
            className="lg:col-span-7 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-[#0B1120] text-white"
          >
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5 text-xs font-mono text-slate-400">
              <span>
                Stage {PIPELINE_STEPS[activePipelineIdx].step} ·{' '}
                {PIPELINE_STEPS[activePipelineIdx].title}
              </span>
              <span className="text-slate-300">
                {PIPELINE_STEPS[activePipelineIdx].output}
              </span>
            </div>

            <div className="p-5 sm:p-6 space-y-5 studio-dark-grid">
              {activePipelineIdx === 0 && (
                <div className="space-y-4">
                  <div className="grid grid-cols-3 gap-3">
                    {[
                      { label: '00:02 · Kept', desc: 'Dashboard loaded', keep: true },
                      { label: '00:05 · Dropped', desc: 'Mid-fade / blurry', keep: false },
                      { label: '00:09 · Kept', desc: 'API panel opened', keep: true },
                    ].map((frame) => (
                      <div
                        key={frame.label}
                        className={`rounded-xl border p-3 ${
                          frame.keep
                            ? 'border-blue-500/60 bg-slate-900/90'
                            : 'border-slate-800 bg-slate-950/60 opacity-55'
                        }`}
                      >
                        <div className="aspect-video rounded-lg bg-slate-800/80 mb-2 flex items-center justify-center">
                          <Monitor
                            className={`h-5 w-5 ${
                              frame.keep ? 'text-blue-400' : 'text-slate-500'
                            }`}
                            aria-hidden="true"
                          />
                        </div>
                        <p className="font-mono text-[11px] font-semibold text-slate-200">
                          {frame.label}
                        </p>
                        <p className="text-[11px] text-slate-400 truncate">{frame.desc}</p>
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Regional 4×4 pixel-grid analysis isolates subtle modal popups and code edits inside static layouts while preserving exact source resolution.
                  </p>
                </div>
              )}

              {activePipelineIdx === 1 && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-slate-400">
                      <span>Search: &quot;Settings&quot; · Range 00:02 – 00:45</span>
                      <span className="text-amber-400">Drag-and-drop synced</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="rounded-lg border border-blue-500/50 bg-slate-950 p-3">
                        <p className="font-mono text-[11px] text-blue-400">#01 · 00:08</p>
                        <p className="mt-1 text-xs font-semibold text-white">
                          Settings and API Keys
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-700 bg-slate-950 p-3">
                        <p className="font-mono text-[11px] text-slate-400">#02 · 00:21</p>
                        <p className="mt-1 text-xs font-semibold text-white">
                          Webhook Configuration
                        </p>
                      </div>
                    </div>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Filter scenes by OCR-detected headings or timestamp windows, reorder cards interactively, and export custom-ordered ZIP or PDF packages.
                  </p>
                </div>
              )}

              {activePipelineIdx === 2 && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-4 space-y-3">
                    <div className="flex items-center justify-between text-xs font-mono text-slate-300">
                      <span>Remotion Player · 30 fps</span>
                      <span>Speed: 1.25x · Transition: 0.45s</span>
                    </div>
                    <div className="rounded-lg border border-slate-700 bg-slate-950 p-4">
                      <div className="h-1 w-24 rounded-full bg-blue-500 mb-2" />
                      <p className="text-sm font-bold text-white">
                        {activeCaption.headline}
                      </p>
                      <p className="mt-1 text-xs text-slate-300">{activeCaption.caption}</p>
                    </div>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Reorder steps on the timeline, tune playback rate and transition timings in real time, and render crisp MP4 exports with Piper neural voice-over.
                  </p>
                </div>
              )}

              {activePipelineIdx === 3 && (
                <div className="space-y-4">
                  <motion.div style={{ x: pipelineTrackX }} className="grid grid-cols-3 gap-3">
                    {[
                      { name: 'Clip 01', range: '00:00 – 00:15', dur: '15.0s' },
                      { name: 'Clip 02', range: '00:15 – 00:30', dur: '15.0s' },
                      { name: 'Clip 03', range: '00:30 – 00:42', dur: '12.0s' },
                    ].map((clip) => (
                      <div
                        key={clip.name}
                        className="rounded-xl border border-slate-800 bg-slate-900/90 p-3"
                      >
                        <div className="flex items-center justify-between text-xs font-mono text-blue-400">
                          <span>{clip.name}</span>
                          <span>{clip.dur}</span>
                        </div>
                        <p className="mt-1.5 font-mono text-[11px] text-slate-300">
                          {clip.range}
                        </p>
                        <p className="mt-1 text-[11px] text-slate-400">Ready MP4 segment</p>
                      </div>
                    ))}
                  </motion.div>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Split long source recordings or rendered walkthroughs by scene boundaries, fixed intervals, or custom time ranges and download individually or as a ZIP.
                  </p>
                </div>
              )}

              <div className="flex items-center justify-between border-t border-slate-800 pt-4">
                <span className="text-xs text-slate-400">
                  All four tools run directly inside the dedicated Studio workspace.
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onOpenStudio({
                      tab:
                        activePipelineIdx === 3
                          ? 'clipper'
                          : activePipelineIdx === 1
                            ? 'gallery'
                            : 'motion',
                    })
                  }
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 transition-colors whitespace-nowrap"
                >
                  Open in Studio
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* SECTION 3: Asymmetric Bento Feature Showcase */}
      <section
        id="capabilities"
        className="scroll-mt-20 border-t border-slate-200/80 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/40"
      >
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24 lg:px-8">
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
            className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"
          >
            <div className="max-w-2xl">
              <p className="text-xs font-semibold text-blue-600 dark:text-blue-400 font-mono">
                Complete Studio Feature Set
              </p>
              <h2
                className="mt-2 font-bold tracking-tight text-slate-950 dark:text-white text-balance"
                style={{ fontSize: 'clamp(1.6rem, 2.8vw, 2.35rem)', lineHeight: 1.15 }}
              >
                Built for crisp UI capture, motion animation, filtering, and short-clip export
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onOpenStudio({ sourceMode: 'youtube' })}
              className="inline-flex min-h-[42px] items-center gap-2 self-start sm:self-auto rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Try with YouTube URL
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </motion.div>

          <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-12">
            {/* Marquee Card 1 (7 cols) */}
            <motion.article
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              className="md:col-span-7 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between"
            >
              <div className="p-6 pb-4">
                <div className="flex items-center justify-between gap-2 text-xs font-mono text-slate-500 dark:text-slate-400">
                  <span>01 · Smart Frame Selection &amp; OCR Filtering</span>
                  <span>Original aspect ratio · PNG</span>
                </div>
                <h3 className="mt-2 text-xl font-bold text-slate-950 dark:text-white">
                  Captures complete UI states while discarding blur, fades, and talking heads
                </h3>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  Filters out crossfade ghosts and duplicates, indexes OCR titles for keyword and timestamp filtering, and supports drag-and-drop gallery reordering before ZIP or PDF export.
                </p>
              </div>
              <div className="px-6 pb-6">
                <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 aspect-[16/9] bg-slate-950">
                  <img
                    src={featureSceneCaptureImg}
                    alt="Layered sharp technical UI frames captured at original resolution"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </div>
              </div>
            </motion.article>

            {/* Companion Card 2 (5 cols): Interactive Remotion Caption Style Preview */}
            <motion.article
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.45, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
              className="md:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between gap-2 text-xs font-mono text-slate-500 dark:text-slate-400">
                  <span>02 · Remotion Motion Studio</span>
                  <span>30 FPS interactive</span>
                </div>
                <h3 className="mt-2 text-xl font-bold text-slate-950 dark:text-white">
                  Four animated caption styles with live timeline speed control
                </h3>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  Adjust global playback speed (0.5x–2.5x), customize transition durations, drag timeline thumbnails, and switch caption presets live.
                </p>
              </div>

              <div className="mt-5 space-y-3">
                <div className="grid grid-cols-2 gap-1.5">
                  {CAPTION_DEMOS.map((demo, idx) => (
                    <button
                      key={demo.id}
                      type="button"
                      onClick={() => setPreviewCaptionIdx(idx)}
                      className={`min-h-[36px] rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors duration-100 whitespace-nowrap ${
                        previewCaptionIdx === idx
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      {demo.label}
                    </button>
                  ))}
                </div>

                <div className="rounded-xl bg-[#0B1120] p-4 text-white border border-slate-800">
                  {activeCaption.id === 'kinetic_highlight' ? (
                    <div className="text-center space-y-1.5">
                      <p className="font-mono text-[11px] text-blue-300">
                        02 / 04 · {activeCaption.headline}
                      </p>
                      <p className="text-sm font-bold leading-snug">
                        Execute{' '}
                        <span className="rounded bg-blue-600 px-1.5 py-0.5 text-white">
                          npm run build
                        </span>{' '}
                        before pushing container artifacts.
                      </p>
                    </div>
                  ) : activeCaption.id === 'broadcast_bar' ? (
                    <div className="border-t-2 border-blue-600 pt-2.5 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-bold truncate">{activeCaption.headline}</p>
                        <p className="text-xs text-slate-300 truncate">
                          {activeCaption.caption}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] text-blue-400 shrink-0">
                        STEP 03
                      </span>
                    </div>
                  ) : activeCaption.id === 'minimal_glass' ? (
                    <div className="bg-gradient-to-t from-black/60 to-transparent pt-3">
                      <p className="text-sm font-bold">{activeCaption.headline}</p>
                      <p className="text-xs text-slate-300 mt-0.5">{activeCaption.caption}</p>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <div className="h-1 w-24 rounded-full bg-blue-600" />
                      <p className="text-sm font-bold">{activeCaption.headline}</p>
                      <p className="text-xs text-slate-300">{activeCaption.caption}</p>
                    </div>
                  )}
                </div>
              </div>
            </motion.article>

            {/* Companion Card 3 (5 cols): Free Voice-Over, Timing & Search */}
            <motion.article
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              className="md:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between gap-2 text-xs font-mono text-slate-500 dark:text-slate-400">
                  <span>03 · Voice-Over, Speed &amp; Filtering</span>
                  <span>Piper Neural TTS</span>
                </div>
                <h3 className="mt-2 text-xl font-bold text-slate-950 dark:text-white">
                  Free synchronized narration and granular timing controls
                </h3>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  Writes step captions and renders local Piper TTS narration automatically, scaling voice tempo smoothly across global or per-scene speed adjustments.
                </p>
              </div>

              <div className="mt-6 divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800 text-xs">
                <div className="flex items-center justify-between py-2.5">
                  <span className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-300">
                    <Mic className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                    Voice synthesis model
                  </span>
                  <span className="font-mono text-slate-900 dark:text-slate-100">en_US-lessac-medium</span>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <span className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-300">
                    <SlidersHorizontal className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                    Speed scaling range
                  </span>
                  <span className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">0.50x – 2.50x</span>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <span className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-300">
                    <Clapperboard className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                    Transition window
                  </span>
                  <span className="font-mono text-slate-900 dark:text-slate-100 tabular-nums">0.20s – 1.50s</span>
                </div>
                <div className="flex items-center justify-between py-2.5">
                  <span className="flex items-center gap-2 font-medium text-slate-700 dark:text-slate-300">
                    <Search className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                    Scene title search &amp; range
                  </span>
                  <span className="font-mono text-slate-900 dark:text-slate-100">OCR + From/To</span>
                </div>
              </div>
            </motion.article>

            {/* Marquee Card 4 (7 cols): Video Clipper */}
            <motion.article
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.45, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
              className="md:col-span-7 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col justify-between"
            >
              <div className="p-6 pb-4">
                <div className="flex items-center justify-between gap-2 text-xs font-mono text-slate-500 dark:text-slate-400">
                  <span>04 · Multi-Segment Video Clipper</span>
                  <span>MP4 · Batch ZIP</span>
                </div>
                <h3 className="mt-2 text-xl font-bold text-slate-950 dark:text-white">
                  Turn long tutorials into short individual clips in seconds
                </h3>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  Split either your uploaded source video or your rendered motion walkthrough by detected scene boundaries, fixed 5s–60s intervals, or custom start/end timestamps—with instant browser playback and per-clip MP4 downloads.
                </p>
              </div>
              <div className="px-6 pb-6">
                <div className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 aspect-[16/9] bg-slate-950">
                  <img
                    src={featureClipExportImg}
                    alt="Modular film reel segments representing fast multi-clip MP4 video splitting"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </div>
              </div>
            </motion.article>
          </div>
        </div>
      </section>

      {/* SECTION 4: Numbered Architecture Proof Strip + Studio Launch Callout */}
      <section
        id="technical-specs"
        className="scroll-mt-20 border-t border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-950"
      >
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 space-y-14">
          <div className="grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                num: '01',
                icon: ScanLine,
                title: 'Lossless Frame Extraction',
                detail: 'FFmpeg captures original-resolution PNGs directly from exact keyframes without upscaling.',
              },
              {
                num: '02',
                icon: Layers,
                title: 'Interactive Reordering',
                detail: 'Drag-and-drop cards in both the Scene Gallery and Motion Timeline stay synced for ZIP and PDF exports.',
              },
              {
                num: '03',
                icon: Film,
                title: 'Open-Source Remotion',
                detail: 'Spring-based camera zooms, pans, focus reticles, and instant client playback before server MP4 rendering.',
              },
              {
                num: '04',
                icon: FileArchive,
                title: '100% Free Self-Contained',
                detail: 'Automatic temporary file cleanup, no subscriptions, and no external paid API keys required.',
              },
            ].map((spec, idx) => {
              const Icon = spec.icon;
              return (
                <motion.div
                  key={spec.num}
                  initial={{ opacity: 0, y: 14 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.25 }}
                  transition={{ duration: 0.35, delay: idx * 0.06 }}
                  className="border-t border-slate-200 dark:border-slate-800 pt-4"
                >
                  <div className="flex items-center justify-between text-xs font-mono text-slate-500 dark:text-slate-400">
                    <span>{spec.num}</span>
                    <Icon className="h-4 w-4 text-slate-700 dark:text-slate-300" aria-hidden="true" />
                  </div>
                  <h3 className="mt-2.5 text-sm font-bold text-slate-950 dark:text-white">
                    {spec.title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {spec.detail}
                  </p>
                </motion.div>
              );
            })}
          </div>

          {/* Dedicated Studio Launch Banner */}
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
            className="rounded-2xl bg-slate-50 text-slate-950 dark:bg-[#080C16] dark:text-white studio-dark-grid border border-slate-200 dark:border-slate-800 p-8 sm:p-10 flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between transition-colors"
          >
            <div className="max-w-2xl">
              <p className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
                Ready to Create
              </p>
              <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-950 dark:text-white text-balance">
                Open the dedicated production studio and process your first video
              </h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Upload a recording up to 500 MB, paste a YouTube tutorial link, or record a browser tab directly inside the studio workspace.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => onOpenStudio({ sourceMode: 'upload' })}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-blue-600 px-6 py-3 text-sm font-semibold text-white hover:bg-blue-500 active:scale-[0.98] transition-all whitespace-nowrap"
              >
                Open Studio Workspace
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onOpenStudio({ sourceMode: 'youtube' })}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-900 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                Use YouTube Link
              </button>
            </div>
          </motion.div>
        </div>
      </section>
    </div>
  );
}
