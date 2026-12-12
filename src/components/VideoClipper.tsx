import { useEffect, useMemo, useState } from 'react';
import {
  Download,
  FileArchive,
  Loader2,
  Plus,
  Scissors,
  Trash2,
} from 'lucide-react';
import {
  buildFixedClipRanges,
  buildSceneClipRanges,
  parseTimestampInputSec,
} from '../lib/sceneFilter';
import { formatTimestamp } from '../lib/youtube';
import type {
  ExtractedScene,
  MotionVideoInfo,
  VideoClipItem,
  VideoClipRange,
  VideoMetadata,
} from '../types/extraction';

interface VideoClipperProps {
  jobId: string;
  metadata?: VideoMetadata;
  scenes: ExtractedScene[];
  motionVideo?: MotionVideoInfo;
  canClipOriginalVideo?: boolean;
  clips: VideoClipItem[];
  onClipsUpdated: (clips: VideoClipItem[]) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function VideoClipper({
  jobId,
  metadata,
  scenes,
  motionVideo,
  canClipOriginalVideo,
  clips,
  onClipsUpdated,
}: VideoClipperProps) {
  const canUseOriginal = Boolean(canClipOriginalVideo);
  const canUseMotion = Boolean(motionVideo?.status === 'ready' && motionVideo.videoUrl);

  const [sourceMode, setSourceMode] = useState<'original' | 'motion'>(
    canUseOriginal ? 'original' : 'motion'
  );
  const [draftRanges, setDraftRanges] = useState<VideoClipRange[]>([]);
  const [customTitle, setCustomTitle] = useState('');
  const [customStart, setCustomStart] = useState('00:00');
  const [customEnd, setCustomEnd] = useState('00:05');
  const [formError, setFormError] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [deletingClipFilename, setDeletingClipFilename] = useState<string | null>(null);
  const [clipDeleteError, setClipDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (sourceMode === 'original' && !canUseOriginal && canUseMotion) {
      setSourceMode('motion');
    } else if (sourceMode === 'motion' && !canUseMotion && canUseOriginal) {
      setSourceMode('original');
    }
  }, [canUseMotion, canUseOriginal, sourceMode]);

  const activeDurationSec = useMemo(() => {
    if (sourceMode === 'motion' && motionVideo?.durationSec) {
      return motionVideo.durationSec;
    }
    return metadata?.durationSec ?? 0;
  }, [metadata?.durationSec, motionVideo?.durationSec, sourceMode]);

  useEffect(() => {
    if (activeDurationSec > 0 && draftRanges.length === 0) {
      const initial = canUseOriginal
        ? buildSceneClipRanges(scenes, activeDurationSec, 2.0, 12)
        : buildFixedClipRanges(activeDurationSec, Math.min(15, Math.max(4, activeDurationSec / 2)), 12);
      setDraftRanges(initial);
      const suggestedEnd = Math.min(activeDurationSec, 5);
      setCustomEnd(formatTimestamp(Math.round(suggestedEnd * 1000)));
    }
  }, [activeDurationSec, canUseOriginal, draftRanges.length, scenes]);

  const intervalOptions = useMemo(() => {
    const base = activeDurationSec <= 45 ? [5, 10, 15, 30] : [10, 15, 30, 60];
    return base.filter((sec) => sec < Math.max(6, activeDurationSec));
  }, [activeDurationSec]);

  if (!canUseOriginal && !canUseMotion) {
    return null;
  }

  const handleApplySceneSplit = () => {
    setFormError(null);
    const next = buildSceneClipRanges(scenes, activeDurationSec, 2.0, 16);
    setDraftRanges(next);
  };

  const handleApplyIntervalSplit = (seconds: number) => {
    setFormError(null);
    const next = buildFixedClipRanges(activeDurationSec, seconds, 16);
    setDraftRanges(next);
  };

  const handleAddCustomRange = () => {
    setFormError(null);
    const startSec = parseTimestampInputSec(customStart);
    const endSec = parseTimestampInputSec(customEnd);
    if (startSec === null || endSec === null) {
      setFormError('Enter valid timestamps like 00:05 or 12.5.');
      return;
    }
    if (endSec <= startSec + 0.35) {
      setFormError('End time must be at least 0.4s after start time.');
      return;
    }
    if (activeDurationSec > 0 && startSec >= activeDurationSec) {
      setFormError('Start time exceeds the video duration.');
      return;
    }

    const clampedEnd =
      activeDurationSec > 0 ? Math.min(activeDurationSec, endSec) : endSec;

    setDraftRanges((prev) => [
      ...prev.slice(0, 15),
      {
        title:
          customTitle.trim() ||
          `Clip ${String(prev.length + 1).padStart(2, '0')} (${formatTimestamp(Math.round(startSec * 1000))})`,
        startSec: Number(startSec.toFixed(2)),
        endSec: Number(clampedEnd.toFixed(2)),
      },
    ]);
    setCustomTitle('');
  };

  const removeRange = (idx: number) => {
    setDraftRanges((prev) => prev.filter((_, i) => i !== idx));
  };

  const updateRangeTitle = (idx: number, title: string) => {
    setDraftRanges((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, title } : item))
    );
  };

  const handleGenerateClips = async () => {
    if (draftRanges.length === 0 || isGenerating) return;
    setFormError(null);
    setIsGenerating(true);

    try {
      const res = await fetch(`/api/jobs/${jobId}/clips/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceMode,
          ranges: draftRanges,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        clips?: VideoClipItem[];
        error?: string;
      };

      if (!res.ok || !data.clips) {
        setFormError(data.error ?? 'Failed to cut video clips.');
      } else {
        setClipDeleteError(null);
        onClipsUpdated(data.clips);
      }
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Network error while creating clips.'
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDeleteGeneratedClip = async (clip: VideoClipItem) => {
    if (deletingClipFilename) return;
    setClipDeleteError(null);
    setDeletingClipFilename(clip.filename);

    try {
      const res = await fetch(
        `/api/jobs/${jobId}/clips/${encodeURIComponent(clip.filename)}`,
        { method: 'DELETE' }
      );
      const data = (await res.json().catch(() => ({}))) as {
        clips?: VideoClipItem[];
        error?: string;
      };
      if (!res.ok || !data.clips) {
        setClipDeleteError(data.error ?? 'Failed to delete video clip.');
      } else {
        onClipsUpdated(data.clips);
      }
    } catch (err) {
      setClipDeleteError(
        err instanceof Error ? err.message : 'Network error while deleting clip.'
      );
    } finally {
      setDeletingClipFilename(null);
    }
  };

  return (
    <section
      id="video-clipper"
      className="scroll-mt-20 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-5"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="font-mono text-[11px] font-semibold text-blue-600 dark:text-blue-400">
            Segment Splitter
          </p>
          <h2 className="mt-0.5 text-lg font-bold text-slate-950 dark:text-white">
            Video Clipper &amp; Short Segments
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Split a longer video into individual short MP4 clips by scene boundaries, fixed intervals, or custom time ranges.
          </p>
        </div>

        <div
          role="radiogroup"
          aria-label="Clip source video"
          className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 p-1 shrink-0"
        >
          <button
            type="button"
            role="radio"
            aria-checked={sourceMode === 'original'}
            disabled={!canUseOriginal}
            onClick={() => setSourceMode('original')}
            className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-all whitespace-nowrap disabled:opacity-40 ${
              sourceMode === 'original'
                ? 'bg-slate-950 dark:bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
            }`}
          >
            Original Video
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={sourceMode === 'motion'}
            disabled={!canUseMotion}
            onClick={() => setSourceMode('motion')}
            className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-all whitespace-nowrap disabled:opacity-40 ${
              sourceMode === 'motion'
                ? 'bg-slate-950 dark:bg-blue-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
            }`}
          >
            Motion Video
          </button>
        </div>
      </div>

      {/* Quick Split Presets & Custom Range */}
      <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Quick Split Presets ({formatTimestamp(Math.round(activeDurationSec * 1000))} total)
          </span>
          <div className="flex flex-wrap gap-1.5">
            {sourceMode === 'original' && scenes.length > 0 && (
              <button
                type="button"
                onClick={handleApplySceneSplit}
                className="min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                Split by Scenes
              </button>
            )}
            {intervalOptions.map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => handleApplyIntervalSplit(sec)}
                className="min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1 font-mono text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
              >
                Every {sec}s
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_110px_110px_auto]">
          <div>
            <label htmlFor="clip-custom-title" className="sr-only">
              Custom clip title
            </label>
            <input
              id="clip-custom-title"
              type="text"
              maxLength={60}
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              placeholder="Clip title (optional)"
              className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 px-3 py-1.5 text-sm text-slate-950 dark:text-slate-100 placeholder:text-slate-400 focus:bg-white dark:focus:bg-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="clip-custom-start" className="sr-only">
              Start timestamp
            </label>
            <input
              id="clip-custom-start"
              type="text"
              value={customStart}
              onChange={(e) => setCustomStart(e.target.value)}
              placeholder="Start 00:00"
              className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 px-3 py-1.5 font-mono text-xs tabular-nums text-slate-950 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="clip-custom-end" className="sr-only">
              End timestamp
            </label>
            <input
              id="clip-custom-end"
              type="text"
              value={customEnd}
              onChange={(e) => setCustomEnd(e.target.value)}
              placeholder="End 00:10"
              className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 px-3 py-1.5 font-mono text-xs tabular-nums text-slate-950 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={handleAddCustomRange}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add Clip
          </button>
        </div>

        {formError && (
          <p className="text-xs font-medium text-red-700 dark:text-red-400" role="alert">
            {formError}
          </p>
        )}
      </div>

      {/* Queued Clip Segments */}
      {draftRanges.length > 0 && (
        <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Clip Queue ({draftRanges.length} segments)
            </span>
            <button
              type="button"
              disabled={isGenerating || draftRanges.length === 0}
              onClick={() => void handleGenerateClips()}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              {isGenerating ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Scissors className="h-4 w-4" aria-hidden="true" />
              )}
              {isGenerating
                ? 'Cutting MP4 Clips…'
                : `Create ${draftRanges.length} Video Clip${draftRanges.length === 1 ? '' : 's'}`}
            </button>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-b border-slate-100 dark:border-slate-800">
            {draftRanges.map((range, idx) => (
              <div
                key={`${idx}-${range.startSec}-${range.endSec}`}
                className="flex flex-wrap items-center justify-between gap-3 py-2.5"
              >
                <div className="flex flex-1 items-center gap-2.5 min-w-[200px]">
                  <span className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                    #{String(idx + 1).padStart(2, '0')}
                  </span>
                  <input
                    type="text"
                    maxLength={60}
                    value={range.title}
                    onChange={(e) => updateRangeTitle(idx, e.target.value)}
                    aria-label={`Clip ${idx + 1} title`}
                    className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1 text-sm font-medium text-slate-950 dark:text-slate-100 hover:border-slate-200 dark:hover:border-slate-700 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                    {formatTimestamp(Math.round(range.startSec * 1000))} –{' '}
                    {formatTimestamp(Math.round(range.endSec * 1000))} ·{' '}
                    {(range.endSec - range.startSec).toFixed(1)}s
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove clip ${idx + 1}`}
                    onClick={() => removeRange(idx)}
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-red-600 dark:hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Generated Individual Clips Grid */}
      {clips.length > 0 && (
        <div
          data-testid="generated-clips-section"
          className="border-t border-slate-100 dark:border-slate-800 pt-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-950 dark:text-white">
                Ready Video Clips ({clips.length})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Preview or download any short clip individually, or export all as a ZIP.
              </p>
            </div>
            <a
              href={`/api/jobs/${jobId}/clips/download/zip`}
              download
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              <FileArchive className="h-4 w-4" aria-hidden="true" />
              Download All Clips (ZIP)
            </a>
          </div>

          {clipDeleteError && (
            <p className="text-xs font-medium text-red-700 dark:text-red-400" role="alert">
              {clipDeleteError}
            </p>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {clips.map((clip) => (
              <article
                key={clip.id}
                data-testid="generated-clip-card"
                className="flex flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
              >
                <div className="aspect-video w-full bg-slate-950">
                  <video
                    src={clip.url}
                    controls
                    playsInline
                    preload="metadata"
                    aria-label={clip.title}
                    className="h-full w-full bg-slate-950"
                  />
                </div>
                <div className="flex items-center justify-between gap-2.5 px-4 py-3">
                  <div className="min-w-0">
                    <p
                      title={clip.title}
                      className="truncate text-sm font-semibold text-slate-950 dark:text-white"
                    >
                      {clip.title}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      <span>
                        {formatTimestamp(Math.round(clip.startSec * 1000))}–
                        {formatTimestamp(Math.round(clip.endSec * 1000))}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{clip.durationSec.toFixed(1)}s</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatBytes(clip.fileSizeBytes)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <a
                      href={clip.downloadUrl}
                      download={clip.filename}
                      aria-label={`Download ${clip.title}`}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-slate-950 dark:bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      MP4
                    </a>
                    <button
                      type="button"
                      disabled={deletingClipFilename === clip.filename}
                      onClick={() => void handleDeleteGeneratedClip(clip)}
                      aria-label={`Delete ${clip.title}`}
                      title="Remove clip from downloads"
                      className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:border-red-200 dark:hover:border-red-800 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-40 transition-colors"
                    >
                      {deletingClipFilename === clip.filename ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
