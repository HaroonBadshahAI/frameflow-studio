import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { Player } from '@remotion/player';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clapperboard,
  Download,
  Film,
  GripVertical,
  PlayCircle,
  RefreshCw,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { reorderArray } from '../lib/sceneFilter';
import {
  REMOTION_FPS,
  TutorialComposition,
  computeRemotionTimeline,
} from '../remotion/TutorialComposition';
import type {
  CameraMotionPreset,
  CaptionStylePreset,
  CaptureFrameStyle,
  ExtractedScene,
  MotionGlobalSettings,
  MotionScenePlan,
  MotionVideoInfo,
  TransitionPreset,
} from '../types/extraction';

interface MotionStudioProps {
  videoTitle?: string;
  scenes: ExtractedScene[];
  motionVideo?: MotionVideoInfo;
  isProcessing: boolean;
  defaultIncludeVoiceOver: boolean;
  onGenerateMotion: (params: {
    includeVoiceOver: boolean;
    customScenes?: MotionScenePlan[];
    settings: MotionGlobalSettings;
  }) => void;
  onDeleteScene?: (scene: ExtractedScene) => Promise<void>;
}

function formatBytes(bytes: number | undefined): string {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const CAMERA_OPTIONS: Array<{ value: CameraMotionPreset; label: string }> = [
  { value: 'zoom_focus', label: 'Zoom to UI Focus' },
  { value: 'drift_highlight', label: 'Drift Highlight' },
  { value: 'pan_sweep', label: 'Horizontal Pan' },
  { value: 'pullback_overview', label: 'Pullback Overview' },
];

const TRANSITION_OPTIONS: Array<{ value: TransitionPreset; label: string }> = [
  { value: 'smoothleft', label: 'Smooth Slide' },
  { value: 'fadeblack', label: 'Chapter Fade' },
  { value: 'slideright', label: 'Slide Right' },
  { value: 'wipeleft', label: 'Editorial Wipe' },
  { value: 'dissolve', label: 'Cross Dissolve' },
];

const CAPTION_STYLE_OPTIONS: Array<{
  value: CaptionStylePreset;
  label: string;
  description: string;
}> = [
  {
    value: 'lower_third',
    label: 'Lower Third',
    description: 'Progress bar card',
  },
  {
    value: 'kinetic_highlight',
    label: 'Kinetic Word',
    description: 'Active word sweep',
  },
  {
    value: 'broadcast_bar',
    label: 'Broadcast Bar',
    description: 'Full-width editorial bar',
  },
  {
    value: 'minimal_glass',
    label: 'Minimal Overlay',
    description: 'Clean gradient caption',
  },
];

const FRAME_STYLE_OPTIONS: Array<{
  value: CaptureFrameStyle;
  label: string;
  description: string;
}> = [
  {
    value: 'browser_frame',
    label: 'Browser Window',
    description: 'Studio window bezel + step header',
  },
  {
    value: 'studio_tilt',
    label: '3D Perspective Stage',
    description: 'Dynamic SaaS entrance tilt',
  },
  {
    value: 'clean_canvas',
    label: 'Clean Canvas',
    description: 'Minimal frameless UI view',
  },
];

const SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2];

const DEFAULT_SETTINGS: MotionGlobalSettings = {
  transitionDurationSec: 0.45,
  playbackSpeed: 1,
  captionStyle: 'lower_third',
  frameStyle: 'browser_frame',
  showCursorFocus: true,
};

export function MotionStudio({
  videoTitle,
  scenes,
  motionVideo,
  isProcessing,
  defaultIncludeVoiceOver,
  onGenerateMotion,
  onDeleteScene,
}: MotionStudioProps) {
  const [editorOpen, setEditorOpen] = useState(false);
  const [draftScenes, setDraftScenes] = useState<MotionScenePlan[]>(
    motionVideo?.scenes ?? []
  );
  const [includeVoiceOver, setIncludeVoiceOver] = useState(
    motionVideo?.hasVoiceOver ?? defaultIncludeVoiceOver
  );
  const [settings, setSettings] = useState<MotionGlobalSettings>(
    motionVideo?.settings ?? DEFAULT_SETTINGS
  );
  const [previewMode, setPreviewMode] = useState<'remotion' | 'mp4'>(
    motionVideo?.status === 'ready' && motionVideo.videoUrl ? 'mp4' : 'remotion'
  );
  const [draggedIdx, setDraggedIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  useEffect(() => {
    if (motionVideo?.scenes) {
      setDraftScenes(motionVideo.scenes);
    }
    if (motionVideo?.settings) {
      setSettings(motionVideo.settings);
    }
    if (motionVideo?.status === 'ready') {
      setIncludeVoiceOver(motionVideo.hasVoiceOver);
      setPreviewMode(motionVideo.videoUrl ? 'mp4' : 'remotion');
    }
  }, [motionVideo]);

  const sceneUrlMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const s of scenes) {
      map[s.filename] = s.url;
    }
    return map;
  }, [scenes]);

  const remotionTimeline = useMemo(
    () => computeRemotionTimeline(draftScenes, settings, REMOTION_FPS),
    [draftScenes, settings]
  );

  const remotionDurationSec = remotionTimeline.totalFrames / REMOTION_FPS;

  const hasUnsavedPreviewEdits = useMemo(() => {
    if (!motionVideo || motionVideo.status !== 'ready') return false;
    const prev = motionVideo.settings ?? DEFAULT_SETTINGS;
    if (
      Math.abs(prev.playbackSpeed - settings.playbackSpeed) > 0.01 ||
      Math.abs(prev.transitionDurationSec - settings.transitionDurationSec) > 0.01 ||
      prev.captionStyle !== settings.captionStyle ||
      (prev.frameStyle ?? 'browser_frame') !== (settings.frameStyle ?? 'browser_frame') ||
      (prev.showCursorFocus ?? true) !== (settings.showCursorFocus ?? true)
    ) {
      return true;
    }
    if (draftScenes.length !== motionVideo.scenes.length) return true;
    for (let i = 0; i < draftScenes.length; i++) {
      const a = draftScenes[i];
      const b = motionVideo.scenes[i];
      if (
        a.sceneId !== b.sceneId ||
        a.stepTitle !== b.stepTitle ||
        a.caption !== b.caption ||
        a.cameraMotion !== b.cameraMotion ||
        a.transition !== b.transition ||
        a.durationSec !== b.durationSec ||
        (a.playbackRate ?? 1) !== (b.playbackRate ?? 1) ||
        (a.transitionDurationSec ?? settings.transitionDurationSec) !==
          (b.transitionDurationSec ?? prev.transitionDurationSec)
      ) {
        return true;
      }
    }
    return false;
  }, [draftScenes, motionVideo, settings]);

  const updateSettings = (patch: Partial<MotionGlobalSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
    setPreviewMode('remotion');
  };

  const updateDraftScene = (idx: number, patch: Partial<MotionScenePlan>) => {
    setDraftScenes((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, ...patch } : item))
    );
    setPreviewMode('remotion');
  };

  const moveTimelineScene = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx) return;
    setDraftScenes((prev) => {
      const reordered = reorderArray(prev, fromIdx, toIdx);
      return reordered.map((item, idx) => ({ ...item, sceneIndex: idx + 1 }));
    });
    setPreviewMode('remotion');
  };

  const handleTimelineDragStart = (e: DragEvent<HTMLElement>, idx: number) => {
    setDraggedIdx(idx);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(idx));
  };

  const handleTimelineDragOver = (e: DragEvent<HTMLElement>, idx: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverIdx !== idx) {
      setDragOverIdx(idx);
    }
  };

  const handleTimelineDrop = (e: DragEvent<HTMLElement>, toIdx: number) => {
    e.preventDefault();
    const rawFrom = e.dataTransfer.getData('text/plain');
    const fromIdx = draggedIdx !== null ? draggedIdx : Number.parseInt(rawFrom, 10);
    setDraggedIdx(null);
    setDragOverIdx(null);
    if (Number.isInteger(fromIdx) && fromIdx >= 0 && fromIdx < draftScenes.length) {
      moveTimelineScene(fromIdx, toIdx);
    }
  };

  const handleTimelineDragEnd = () => {
    setDraggedIdx(null);
    setDragOverIdx(null);
  };

  if (!motionVideo || motionVideo.status === 'idle') {
    return (
      <section
        id="motion-video"
        className="scroll-mt-20 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-mono text-[11px] font-semibold text-blue-600 dark:text-blue-400">
              Motion Graphics Studio
            </p>
            <h2 className="mt-1 text-lg font-bold text-slate-950 dark:text-white">
              Animate extracted scenes into a guided walkthrough
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Preview in real time with Remotion, customize captions and pacing, and render an MP4 with local voice-over.
            </p>
          </div>
          <button
            type="button"
            disabled={isProcessing || scenes.length === 0}
            onClick={() =>
              onGenerateMotion({
                includeVoiceOver: defaultIncludeVoiceOver,
                settings,
              })
            }
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <Clapperboard className="h-4 w-4 shrink-0" aria-hidden="true" />
            Generate Motion Video
          </button>
        </div>
      </section>
    );
  }

  return (
    <section
      id="motion-video"
      className="scroll-mt-20 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
    >
      {/* Dark Obsidian Stage Header + Player Frame */}
      <div className="bg-[#0B1120] p-5 sm:p-6 text-white space-y-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-white">
              Motion Graphics Studio
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400 font-mono tabular-nums">
              <span>{draftScenes.length} animated scenes</span>
              {motionVideo.width && motionVideo.height && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {motionVideo.width}×{motionVideo.height}
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>
                {previewMode === 'remotion'
                  ? `${remotionDurationSec.toFixed(1)}s live timeline`
                  : `${(motionVideo.durationSec ?? remotionDurationSec).toFixed(1)}s MP4`}
              </span>
              {typeof motionVideo.fileSizeBytes === 'number' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{formatBytes(motionVideo.fileSizeBytes)}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className="font-sans text-slate-300">
                {motionVideo.hasVoiceOver
                  ? motionVideo.voiceModelName || 'Neural voice-over synced'
                  : 'Visual motion & captions'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {motionVideo.status === 'ready' && motionVideo.downloadUrl && (
              <a
                href={motionVideo.downloadUrl}
                download
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-white px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-slate-100 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                Download MP4
              </a>
            )}
          </div>
        </div>

        {/* Preview Mode Switcher */}
        {draftScenes.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Motion preview mode"
              className="inline-flex rounded-xl border border-slate-800 bg-slate-900/90 p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={previewMode === 'remotion'}
                onClick={() => setPreviewMode('remotion')}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all whitespace-nowrap ${
                  previewMode === 'remotion'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
                Remotion Live Preview
              </button>
              <button
                type="button"
                role="tab"
                disabled={!motionVideo.videoUrl}
                aria-selected={previewMode === 'mp4'}
                onClick={() => setPreviewMode('mp4')}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all whitespace-nowrap disabled:opacity-40 ${
                  previewMode === 'mp4'
                    ? 'bg-white text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Film className="h-3.5 w-3.5" aria-hidden="true" />
                Rendered MP4
              </button>
            </div>

            {hasUnsavedPreviewEdits && (
              <span className="text-xs font-medium text-amber-300">
                Live preview updated — click Re-render MP4 to export changes
              </span>
            )}
          </div>
        )}

        {/* Video / Remotion Stage or Failure Banner */}
        {motionVideo.status === 'failed' ? (
          <div className="rounded-xl border border-red-500/40 bg-red-950/50 p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-red-200">
              {motionVideo.errorMessage ||
                'Motion video generation encountered an error.'}
            </p>
            <button
              type="button"
              disabled={isProcessing}
              onClick={() =>
                onGenerateMotion({
                  includeVoiceOver,
                  customScenes: draftScenes.length > 0 ? draftScenes : undefined,
                  settings,
                })
              }
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-white px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry Render
            </button>
          </div>
        ) : previewMode === 'remotion' && draftScenes.length > 0 ? (
          <div
            data-testid="remotion-player-container"
            className="overflow-hidden rounded-xl bg-slate-950 border border-slate-800"
          >
            <Player
              component={TutorialComposition}
              inputProps={{
                videoTitle: videoTitle || 'Technical Tutorial Walkthrough',
                scenes: draftScenes,
                sceneUrlMap,
                settings,
              }}
              durationInFrames={remotionTimeline.totalFrames}
              compositionWidth={1280}
              compositionHeight={720}
              fps={REMOTION_FPS}
              controls
              acknowledgeRemotionLicense
              style={{ width: '100%', aspectRatio: '16 / 9' }}
            />
          </div>
        ) : motionVideo.status === 'ready' && motionVideo.videoUrl ? (
          <div className="overflow-hidden rounded-xl bg-slate-950 border border-slate-800">
            <video
              key={motionVideo.videoUrl}
              src={motionVideo.videoUrl}
              poster={motionVideo.posterUrl}
              controls
              playsInline
              preload="metadata"
              aria-label="Generated motion graphics tutorial video"
              className="w-full aspect-video bg-slate-950"
            />
          </div>
        ) : (
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-6 text-center text-xs text-slate-300">
            No scenes remain in the storyboard. Run a new extraction to build a motion sequence.
          </div>
        )}
      </div>

      {/* Studio Control Deck */}
      {draftScenes.length > 0 && (
        <div className="p-5 sm:p-6 space-y-6">
          {/* Speed, Transition & Caption Controls */}
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              {/* Global Playback Speed */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="motion-playback-speed"
                    className="font-semibold text-slate-900 dark:text-slate-100"
                  >
                    Playback Speed
                  </label>
                  <span className="font-mono font-semibold text-slate-950 dark:text-white tabular-nums">
                    {settings.playbackSpeed.toFixed(2).replace(/\.00$/, '')}x
                  </span>
                </div>
                <input
                  id="motion-playback-speed"
                  type="range"
                  min={0.5}
                  max={2.5}
                  step={0.05}
                  value={settings.playbackSpeed}
                  onChange={(e) =>
                    updateSettings({ playbackSpeed: Number.parseFloat(e.target.value) })
                  }
                  className="w-full accent-blue-600 cursor-pointer"
                />
                <div className="grid grid-cols-6 gap-1.5">
                  {SPEED_PRESETS.map((speed) => {
                    const active = Math.abs(settings.playbackSpeed - speed) < 0.03;
                    return (
                      <button
                        key={speed}
                        type="button"
                        onClick={() => updateSettings({ playbackSpeed: speed })}
                        className={`min-h-[32px] rounded-lg border px-1.5 py-1 font-mono text-[11px] font-semibold tabular-nums transition-colors ${
                          active
                            ? 'border-slate-950 dark:border-blue-600 bg-slate-950 dark:bg-blue-600 text-white'
                            : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        {speed}x
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Transition Duration */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="motion-transition-duration"
                    className="font-semibold text-slate-900 dark:text-slate-100"
                  >
                    Transition Duration
                  </label>
                  <span className="font-mono font-semibold text-slate-950 dark:text-white tabular-nums">
                    {settings.transitionDurationSec.toFixed(2)}s
                  </span>
                </div>
                <input
                  id="motion-transition-duration"
                  type="range"
                  min={0.2}
                  max={1.5}
                  step={0.05}
                  value={settings.transitionDurationSec}
                  onChange={(e) =>
                    updateSettings({
                      transitionDurationSec: Number.parseFloat(e.target.value),
                    })
                  }
                  className="w-full accent-blue-600 cursor-pointer"
                />
                <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                  <span>0.20s Snappy</span>
                  <span>0.45s Balanced</span>
                  <span>1.50s Smooth</span>
                </div>
              </div>
            </div>

            {/* Caption Style Selector */}
            <div className="space-y-2.5 border-t border-slate-100 dark:border-slate-800 pt-4">
              <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100">
                Caption Style
              </span>
              <div
                role="radiogroup"
                aria-label="Caption animation style"
                className="grid grid-cols-2 gap-2.5 sm:grid-cols-4"
              >
                {CAPTION_STYLE_OPTIONS.map((opt) => {
                  const selected = settings.captionStyle === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => updateSettings({ captionStyle: opt.value })}
                      className={`flex flex-col items-start rounded-xl border p-3 text-left transition-all min-h-[56px] ${
                        selected
                          ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40 ring-1 ring-blue-600'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50/60 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span
                        className={`text-xs font-semibold ${
                          selected ? 'text-blue-700 dark:text-blue-300' : 'text-slate-950 dark:text-white'
                        }`}
                      >
                        {opt.label}
                      </span>
                      <span className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 leading-tight">
                        {opt.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Capture Framing & Cursor Focus Controls */}
            <div className="grid grid-cols-1 gap-4 border-t border-slate-100 dark:border-slate-800 pt-4 lg:grid-cols-[1fr_260px] lg:items-end">
              <div className="space-y-2">
                <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Capture Framing Style
                </span>
                <div
                  role="radiogroup"
                  aria-label="Capture framing style"
                  className="grid grid-cols-1 gap-2 sm:grid-cols-3"
                >
                  {FRAME_STYLE_OPTIONS.map((opt) => {
                    const activeFrameStyle = settings.frameStyle ?? 'browser_frame';
                    const selected = activeFrameStyle === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => updateSettings({ frameStyle: opt.value })}
                        className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition-all min-h-[52px] ${
                          selected
                            ? 'border-slate-950 dark:border-blue-600 bg-slate-950 dark:bg-blue-600 text-white'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50/60 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span
                          className={`text-xs font-semibold ${
                            selected ? 'text-white' : 'text-slate-950 dark:text-white'
                          }`}
                        >
                          {opt.label}
                        </span>
                        <span
                          className={`mt-0.5 text-[11px] leading-tight ${
                            selected ? 'text-slate-300 dark:text-blue-100' : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {opt.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 px-3.5 py-3">
                <div className="min-w-0">
                  <span
                    id="cursor-focus-label"
                    className="block text-xs font-semibold text-slate-900 dark:text-slate-100"
                  >
                    Animated Cursor &amp; Focus
                  </span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                    Pointer click &amp; spotlight box
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.showCursorFocus ?? true}
                  aria-labelledby="cursor-focus-label"
                  onClick={() =>
                    updateSettings({
                      showCursorFocus: !(settings.showCursorFocus ?? true),
                    })
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                    (settings.showCursorFocus ?? true) ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                      (settings.showCursorFocus ?? true) ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>
          </div>

          {/* Drag-and-Drop Motion Timeline Reorder Strip */}
          <div className="border-t border-slate-100 dark:border-slate-800 pt-5 space-y-3">
            <div className="flex flex-col gap-0.5 sm:flex-row sm:items-center sm:justify-between">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Motion Timeline Sequence ({draftScenes.length} steps)
              </h3>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Drag thumbnails or use arrows to reorder
              </span>
            </div>

            <div
              data-testid="motion-timeline"
              className="flex gap-3 overflow-x-auto pb-2"
            >
              {draftScenes.map((scene, idx) => {
                const imgUrl = sceneUrlMap[scene.filename];
                const isDragging = draggedIdx === idx;
                const isDropTarget = dragOverIdx === idx && draggedIdx !== idx;
                const effectiveSec =
                  scene.durationSec /
                  (Math.max(0.5, settings.playbackSpeed) * (scene.playbackRate ?? 1));

                return (
                  <div
                    key={`${scene.sceneId}-${idx}`}
                    data-testid="motion-timeline-item"
                    draggable
                    onDragStart={(e) => handleTimelineDragStart(e, idx)}
                    onDragOver={(e) => handleTimelineDragOver(e, idx)}
                    onDrop={(e) => handleTimelineDrop(e, idx)}
                    onDragEnd={handleTimelineDragEnd}
                    className={`w-44 shrink-0 rounded-xl border bg-slate-50/70 dark:bg-slate-800/70 p-2 transition-all ${
                      isDragging
                        ? 'opacity-50 border-blue-400 scale-[0.98]'
                        : isDropTarget
                          ? 'border-blue-600 ring-2 ring-blue-600/25'
                          : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-slate-950">
                      {imgUrl ? (
                        <img
                          src={imgUrl}
                          alt={scene.stepTitle}
                          draggable={false}
                          className="h-full w-full object-contain"
                        />
                      ) : null}
                      <span className="absolute left-1.5 top-1.5 rounded bg-slate-950/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <span className="absolute right-1.5 bottom-1.5 rounded bg-slate-950/90 px-1.5 py-0.5 font-mono text-[10px] text-slate-200 tabular-nums">
                        {effectiveSec.toFixed(1)}s
                      </span>
                    </div>

                    <p
                      title={scene.stepTitle}
                      className="mt-2 truncate text-xs font-semibold text-slate-950 dark:text-white"
                    >
                      {scene.stepTitle}
                    </p>

                    <div className="mt-1.5 flex items-center justify-between gap-1">
                      <span
                        title="Drag to reorder timeline step"
                        className="cursor-grab active:cursor-grabbing text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                      >
                        <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          aria-label={`Move timeline step ${idx + 1} earlier`}
                          onClick={() => moveTimelineScene(idx, idx - 1)}
                          className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-30"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === draftScenes.length - 1}
                          aria-label={`Move timeline step ${idx + 1} later`}
                          onClick={() => moveTimelineScene(idx, idx + 1)}
                          className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-30"
                        >
                          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        {onDeleteScene && (
                          <button
                            type="button"
                            data-testid="motion-delete-scene-btn"
                            aria-label={`Delete timeline scene ${idx + 1} (${scene.stepTitle})`}
                            title="Remove image from scene gallery and motion timeline"
                            onClick={() => {
                              const match = scenes.find((s) => s.id === scene.sceneId);
                              if (match) {
                                void onDeleteScene(match);
                              }
                            }}
                            className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-400 hover:border-red-200 dark:hover:border-red-800 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Storyboard Editor & Voice-over Customization */}
          <div className="border-t border-slate-100 dark:border-slate-800 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setEditorOpen((prev) => !prev)}
                aria-expanded={editorOpen}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                {editorOpen ? (
                  <ChevronUp className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                )}
                {editorOpen
                  ? 'Hide Storyboard & Scene Timing'
                  : `Edit Storyboard & Scene Timing (${draftScenes.length})`}
              </button>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  role="switch"
                  aria-checked={includeVoiceOver}
                  disabled={isProcessing}
                  onClick={() => setIncludeVoiceOver((v) => !v)}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  {includeVoiceOver ? (
                    <Volume2 className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                  ) : (
                    <VolumeX className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  )}
                  {includeVoiceOver ? 'Voice-Over On' : 'Voice-Over Off'}
                </button>

                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() =>
                    onGenerateMotion({
                      includeVoiceOver,
                      customScenes: draftScenes,
                      settings,
                    })
                  }
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Re-render MP4
                </button>
              </div>
            </div>

            {editorOpen && (
              <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
                {draftScenes.map((scene, idx) => (
                  <div key={`${scene.sceneId}-${idx}`} className="py-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      <span className="font-semibold text-slate-950 dark:text-white">
                        Step {String(idx + 1).padStart(2, '0')} · {scene.timestampFormatted}
                      </span>
                      <span className="font-sans">
                        Focus ({Math.round(scene.focusX * 100)}%, {Math.round(scene.focusY * 100)}%)
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Step Title
                        </label>
                        <input
                          type="text"
                          maxLength={56}
                          value={scene.stepTitle}
                          onChange={(e) =>
                            updateDraftScene(idx, { stepTitle: e.target.value })
                          }
                          className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm text-slate-950 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Animated Caption
                        </label>
                        <input
                          type="text"
                          maxLength={96}
                          value={scene.caption}
                          onChange={(e) =>
                            updateDraftScene(idx, { caption: e.target.value })
                          }
                          className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm text-slate-950 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                    </div>

                    {includeVoiceOver && (
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Voice-Over Narration
                        </label>
                        <input
                          type="text"
                          maxLength={220}
                          value={scene.narrationText}
                          onChange={(e) =>
                            updateDraftScene(idx, { narrationText: e.target.value })
                          }
                          className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm text-slate-950 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Camera Motion
                        </label>
                        <select
                          value={scene.cameraMotion}
                          onChange={(e) =>
                            updateDraftScene(idx, {
                              cameraMotion: e.target.value as CameraMotionPreset,
                            })
                          }
                          className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm text-slate-950 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                        >
                          {CAMERA_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Scene Transition
                        </label>
                        <select
                          value={scene.transition}
                          onChange={(e) =>
                            updateDraftScene(idx, {
                              transition: e.target.value as TransitionPreset,
                            })
                          }
                          className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm text-slate-950 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                        >
                          {TRANSITION_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 pt-1">
                      <div>
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="font-semibold text-slate-700 dark:text-slate-300">Scene Speed</span>
                          <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                            {(scene.playbackRate ?? 1).toFixed(2).replace(/\.00$/, '')}x
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.5}
                          max={2.0}
                          step={0.1}
                          value={scene.playbackRate ?? 1}
                          onChange={(e) =>
                            updateDraftScene(idx, {
                              playbackRate: Number.parseFloat(e.target.value),
                            })
                          }
                          className="w-full accent-blue-600"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="font-semibold text-slate-700 dark:text-slate-300">Base Duration</span>
                          <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                            {scene.durationSec.toFixed(1)}s
                          </span>
                        </div>
                        <input
                          type="range"
                          min={1.8}
                          max={10.0}
                          step={0.2}
                          value={scene.durationSec}
                          onChange={(e) =>
                            updateDraftScene(idx, {
                              durationSec: Number.parseFloat(e.target.value),
                            })
                          }
                          className="w-full accent-blue-600"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="font-semibold text-slate-700 dark:text-slate-300">Transition</span>
                          <span className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                            {(
                              scene.transitionDurationSec ?? settings.transitionDurationSec
                            ).toFixed(2)}
                            s
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.2}
                          max={1.5}
                          step={0.05}
                          value={
                            scene.transitionDurationSec ?? settings.transitionDurationSec
                          }
                          onChange={(e) =>
                            updateDraftScene(idx, {
                              transitionDurationSec: Number.parseFloat(e.target.value),
                            })
                          }
                          className="w-full accent-blue-600"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
