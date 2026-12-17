import { useMemo, useState, type DragEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Download,
  FileArchive,
  FileText,
  GripVertical,
  Loader2,
  Maximize2,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  filterExtractedScenes,
  parseTimestampInputSec,
  reorderArray,
} from '../lib/sceneFilter';
import { formatTimestamp } from '../lib/youtube';
import type { ExtractedScene, VideoMetadata } from '../types/extraction';

interface SceneGalleryProps {
  jobId: string;
  metadata?: VideoMetadata;
  scenes: ExtractedScene[];
  onPreviewScene: (sceneId: string) => void;
  onReorderScenes: (nextScenes: ExtractedScene[]) => void;
  onDeleteScene: (scene: ExtractedScene) => Promise<void>;
  onSyncOrderToMotion?: (orderedScenes: ExtractedScene[]) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function SceneGallery({
  jobId,
  metadata,
  scenes,
  onPreviewScene,
  onReorderScenes,
  onDeleteScene,
  onSyncOrderToMotion,
}: SceneGalleryProps) {
  const [keywordQuery, setKeywordQuery] = useState('');
  const [minTimeInput, setMinTimeInput] = useState('');
  const [maxTimeInput, setMaxTimeInput] = useState('');
  const [draggedSceneId, setDraggedSceneId] = useState<string | null>(null);
  const [dragOverSceneId, setDragOverSceneId] = useState<string | null>(null);
  const [deletingFilename, setDeletingFilename] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const minTimeSec = useMemo(() => parseTimestampInputSec(minTimeInput), [minTimeInput]);
  const maxTimeSec = useMemo(() => parseTimestampInputSec(maxTimeInput), [maxTimeInput]);

  const isFiltered =
    keywordQuery.trim().length > 0 ||
    minTimeInput.trim().length > 0 ||
    maxTimeInput.trim().length > 0;

  const minInputInvalid = minTimeInput.trim().length > 0 && minTimeSec === null;
  const maxInputInvalid = maxTimeInput.trim().length > 0 && maxTimeSec === null;

  const visibleScenes = useMemo(
    () =>
      filterExtractedScenes(scenes, {
        keyword: keywordQuery,
        minTimeSec,
        maxTimeSec,
      }),
    [scenes, keywordQuery, minTimeSec, maxTimeSec]
  );

  const orderParam = useMemo(
    () => encodeURIComponent(scenes.map((s) => s.filename).join(',')),
    [scenes]
  );
  const zipHref = `/api/jobs/${jobId}/download/zip?order=${orderParam}`;
  const pdfHref = `/api/jobs/${jobId}/download/pdf?order=${orderParam}`;

  const clearFilters = () => {
    setKeywordQuery('');
    setMinTimeInput('');
    setMaxTimeInput('');
  };

  const moveSceneById = (fromId: string, toId: string) => {
    const fromIdx = scenes.findIndex((s) => s.id === fromId);
    const toIdx = scenes.findIndex((s) => s.id === toId);
    if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
    const reordered = reorderArray(scenes, fromIdx, toIdx);
    onReorderScenes(reordered);
  };

  const shiftScene = (sceneId: string, delta: -1 | 1) => {
    const idx = scenes.findIndex((s) => s.id === sceneId);
    const target = idx + delta;
    if (idx === -1 || target < 0 || target >= scenes.length) return;
    onReorderScenes(reorderArray(scenes, idx, target));
  };

  const handleDragStart = (e: DragEvent<HTMLElement>, sceneId: string) => {
    setDraggedSceneId(sceneId);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', sceneId);
  };

  const handleDragOver = (e: DragEvent<HTMLElement>, targetId: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverSceneId !== targetId) {
      setDragOverSceneId(targetId);
    }
  };

  const handleDrop = (e: DragEvent<HTMLElement>, targetId: string) => {
    e.preventDefault();
    const sourceId = draggedSceneId || e.dataTransfer.getData('text/plain');
    setDraggedSceneId(null);
    setDragOverSceneId(null);
    if (sourceId && sourceId !== targetId) {
      moveSceneById(sourceId, targetId);
    }
  };

  const handleDragEnd = () => {
    setDraggedSceneId(null);
    setDragOverSceneId(null);
  };

  const restoreChronologicalOrder = () => {
    const sorted = [...scenes].sort((a, b) => a.timestampMs - b.timestampMs);
    onReorderScenes(sorted);
  };

  const handleDeleteClick = async (scene: ExtractedScene) => {
    if (deletingFilename) return;
    setDeleteError(null);
    setDeletingFilename(scene.filename);
    try {
      await onDeleteScene(scene);
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : 'Unable to delete scene image.'
      );
    } finally {
      setDeletingFilename(null);
    }
  };

  return (
    <section id="scene-gallery" className="scroll-mt-20 space-y-5">
      {/* Summary & Batch Export Toolbar */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="font-mono text-[11px] font-semibold text-blue-600 dark:text-blue-400">
              Extracted Scene Sequence
            </p>
            <h2 className="mt-0.5 text-lg font-bold text-slate-950 dark:text-white truncate">
              {metadata?.title || 'Extracted Technical Scenes'}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              <span>
                {isFiltered
                  ? `${visibleScenes.length} of ${scenes.length} scenes`
                  : `${scenes.length} scenes`}
              </span>
              {metadata && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {metadata.width}×{metadata.height}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {formatTimestamp(Math.round(metadata.durationSec * 1000))} duration
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {scenes.length > 0 ? (
              <>
                <a
                  href={zipHref}
                  download
                  className="inline-flex min-h-[42px] flex-1 sm:flex-initial items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 active:scale-[0.98] transition-all whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  <FileArchive className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Download ZIP
                </a>
                <a
                  href={pdfHref}
                  download
                  className="inline-flex min-h-[42px] flex-1 sm:flex-initial items-center justify-center gap-2 rounded-xl bg-slate-950 dark:bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-blue-500 active:scale-[0.98] transition-all whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Export PDF
                </a>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled
                  className="inline-flex min-h-[42px] flex-1 sm:flex-initial items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-4 py-2 text-xs font-semibold text-slate-400 cursor-not-allowed whitespace-nowrap"
                >
                  <FileArchive className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Download ZIP
                </button>
                <button
                  type="button"
                  disabled
                  className="inline-flex min-h-[42px] flex-1 sm:flex-initial items-center justify-center gap-2 rounded-xl bg-slate-200 dark:bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-500 cursor-not-allowed whitespace-nowrap"
                >
                  <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Export PDF
                </button>
              </>
            )}
          </div>
        </div>

        {deleteError && (
          <p className="text-xs font-medium text-red-700 dark:text-red-400" role="alert">
            {deleteError}
          </p>
        )}

        {/* Filter Bar */}
        <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-3">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_140px_140px]">
            <div className="relative">
              <label htmlFor="scene-keyword-filter" className="sr-only">
                Filter scenes by title keyword
              </label>
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                id="scene-keyword-filter"
                type="text"
                value={keywordQuery}
                onChange={(e) => setKeywordQuery(e.target.value)}
                placeholder="Filter by title keyword (e.g. API, Terminal, Settings)…"
                className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 pl-9 pr-9 py-2 text-sm text-slate-950 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-600 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
              {keywordQuery.length > 0 && (
                <button
                  type="button"
                  aria-label="Clear keyword filter"
                  onClick={() => setKeywordQuery('')}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="relative">
              <label htmlFor="scene-min-time" className="sr-only">
                From timestamp
              </label>
              <Clock
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                id="scene-min-time"
                type="text"
                inputMode="text"
                value={minTimeInput}
                onChange={(e) => setMinTimeInput(e.target.value)}
                placeholder="From 00:00"
                aria-invalid={minInputInvalid}
                className={`w-full min-h-[42px] rounded-xl border pl-8 pr-2.5 py-2 font-mono text-xs tabular-nums text-slate-950 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 ${
                  minInputInvalid
                    ? 'border-red-400 bg-red-50/40 dark:bg-red-950/30 focus:border-red-500 focus:ring-red-500/20'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 focus:border-blue-600 focus:ring-blue-600/20'
                }`}
              />
            </div>

            <div className="relative">
              <label htmlFor="scene-max-time" className="sr-only">
                To timestamp
              </label>
              <Clock
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                id="scene-max-time"
                type="text"
                inputMode="text"
                value={maxTimeInput}
                onChange={(e) => setMaxTimeInput(e.target.value)}
                placeholder={
                  metadata
                    ? `To ${formatTimestamp(Math.round(metadata.durationSec * 1000))}`
                    : 'To 05:00'
                }
                aria-invalid={maxInputInvalid}
                className={`w-full min-h-[42px] rounded-xl border pl-8 pr-2.5 py-2 font-mono text-xs tabular-nums text-slate-950 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-2 ${
                  maxInputInvalid
                    ? 'border-red-400 bg-red-50/40 dark:bg-red-950/30 focus:border-red-500 focus:ring-red-500/20'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 focus:border-blue-600 focus:ring-blue-600/20'
                }`}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>
              Drag cards or use arrows to reorder scenes for ZIP, PDF, and Motion Studio.
            </span>
            <div className="flex flex-wrap items-center gap-3">
              {isFiltered && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="inline-flex items-center gap-1 font-semibold text-blue-600 dark:text-blue-400 hover:text-blue-700 whitespace-nowrap"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  Clear filters
                </button>
              )}
              <button
                type="button"
                onClick={restoreChronologicalOrder}
                className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Sort by Time
              </button>
              {onSyncOrderToMotion && (
                <button
                  type="button"
                  onClick={() => onSyncOrderToMotion(scenes)}
                  className="inline-flex items-center gap-1 font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 whitespace-nowrap"
                >
                  Sync Order to Motion Timeline
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Empty State (all deleted vs. filtered) */}
      {scenes.length === 0 ? (
        <div
          data-testid="empty-scenes-state"
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center"
        >
          <p className="text-sm font-semibold text-slate-950 dark:text-white">
            All extracted images were removed
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Run a new extraction on the left to capture scenes again, or switch to Video Clipper to manage clips.
          </p>
        </div>
      ) : visibleScenes.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center">
          <p className="text-sm font-semibold text-slate-950 dark:text-white">
            No scenes match the current filters
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Try clearing the keyword or expanding the timestamp range.
          </p>
          <button
            type="button"
            onClick={clearFilters}
            className="mt-4 inline-flex min-h-[40px] items-center justify-center rounded-xl bg-slate-950 dark:bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-blue-500"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div data-testid="scene-grid" className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {visibleScenes.map((scene, visibleIdx) => {
            const masterIdx = scenes.findIndex((s) => s.id === scene.id);
            const isDraggingThis = draggedSceneId === scene.id;
            const isDropTarget =
              dragOverSceneId === scene.id && draggedSceneId !== scene.id;
            const displayTitle = scene.detectedTitle || scene.changeReason;

            return (
              <article
                key={scene.id}
                data-testid="scene-card"
                draggable
                onDragStart={(e) => handleDragStart(e, scene.id)}
                onDragOver={(e) => handleDragOver(e, scene.id)}
                onDrop={(e) => handleDrop(e, scene.id)}
                onDragEnd={handleDragEnd}
                className={`touch-pan-y flex flex-col overflow-hidden rounded-2xl border bg-white dark:bg-slate-900 transition-all shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${
                  isDraggingThis
                    ? 'opacity-50 border-blue-400 scale-[0.98]'
                    : isDropTarget
                      ? 'border-blue-600 ring-2 ring-blue-600/25'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onPreviewScene(scene.id)}
                  aria-label={`Preview scene ${visibleIdx + 1} (${displayTitle}) at ${scene.timestampFormatted}`}
                  className="touch-pan-y group relative w-full overflow-hidden bg-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600"
                  style={{ aspectRatio: `${scene.width} / ${scene.height}` }}
                >
                  <img
                    src={scene.url}
                    alt={`${displayTitle} at ${scene.timestampFormatted}`}
                    loading="lazy"
                    draggable={false}
                    className="h-full w-full object-contain transition-transform duration-200 group-hover:scale-[1.015]"
                  />
                  <span className="pointer-events-none absolute right-2.5 bottom-2.5 flex h-9 w-9 items-center justify-center rounded-lg bg-slate-950/80 text-white opacity-90 sm:opacity-0 transition-opacity group-hover:opacity-100">
                    <Maximize2 className="h-4 w-4" aria-hidden="true" />
                  </span>
                </button>

                <div className="flex items-center justify-between gap-2 px-4 py-3.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      title="Drag card to reorder"
                      className="cursor-grab active:cursor-grabbing text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
                    >
                      <GripVertical className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums whitespace-nowrap">
                        <span className="font-semibold text-slate-950 dark:text-white">
                          #{String(masterIdx + 1).padStart(2, '0')}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{scene.timestampFormatted}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatBytes(scene.fileSizeBytes)}</span>
                      </div>
                      <p
                        title={displayTitle}
                        className="mt-0.5 truncate text-xs font-semibold text-slate-900 dark:text-slate-100"
                      >
                        {displayTitle}
                      </p>
                      {scene.detectedTitle && scene.detectedTitle !== scene.changeReason && (
                        <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {scene.changeReason}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={masterIdx <= 0}
                      onClick={() => shiftScene(scene.id, -1)}
                      aria-label={`Move scene ${masterIdx + 1} earlier`}
                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-30"
                    >
                      <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={masterIdx >= scenes.length - 1}
                      onClick={() => shiftScene(scene.id, 1)}
                      aria-label={`Move scene ${masterIdx + 1} later`}
                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-30"
                    >
                      <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <a
                      href={`${scene.url}?download=1`}
                      download={scene.filename}
                      aria-label={`Download scene ${masterIdx + 1}`}
                      className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-950 dark:hover:text-white active:scale-[0.97] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                    <button
                      type="button"
                      disabled={deletingFilename === scene.filename}
                      onClick={() => void handleDeleteClick(scene)}
                      aria-label={`Delete scene ${masterIdx + 1}`}
                      title="Remove image from session and batch downloads"
                      className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-red-200 dark:hover:border-red-800 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-40 active:scale-[0.97] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                    >
                      {deletingFilename === scene.filename ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
