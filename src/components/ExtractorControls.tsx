import { useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import {
  Film,
  Link2,
  Minus,
  MonitorPlay,
  Plus,
  ScanLine,
  Square,
  Upload,
  X,
} from 'lucide-react';
import type { TabCaptureState } from '../hooks/useTabCapture';
import { formatTimestamp } from '../lib/youtube';
import type { ExtractionOptions, ExtractionSourceType } from '../types/extraction';

interface ExtractorControlsProps {
  sourceType: ExtractionSourceType;
  onSourceTypeChange: (type: ExtractionSourceType) => void;
  youtubeUrl: string;
  onYoutubeUrlChange: (url: string) => void;
  selectedFile: File | null;
  onFileSelect: (file: File | null) => void;
  options: ExtractionOptions;
  onOptionsChange: (next: ExtractionOptions) => void;
  isProcessing: boolean;
  onExtract: () => void;
  tabCapture?: TabCaptureState;
}

export function ExtractorControls({
  sourceType,
  onSourceTypeChange,
  youtubeUrl,
  onYoutubeUrlChange,
  selectedFile,
  onFileSelect,
  options,
  onOptionsChange,
  isProcessing,
  onExtract,
  tabCapture,
}: ExtractorControlsProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!isProcessing) {
      onExtract();
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    onFileSelect(file);
  };

  const adjustTargetCount = (delta: number) => {
    const next = Math.max(5, Math.min(80, options.targetSceneCount + delta));
    onOptionsChange({ ...options, targetSceneCount: next });
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!isProcessing) setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (isProcessing) return;
    const dropped = e.dataTransfer.files?.[0] ?? null;
    if (dropped) {
      onFileSelect(dropped);
    }
  };

  const isRecordingTab = Boolean(tabCapture?.isRecording);

  const canSubmit =
    !isProcessing &&
    !isRecordingTab &&
    (sourceType === 'youtube' ? youtubeUrl.trim().length > 0 : selectedFile !== null);

  return (
    <form
      id="source-panel"
      onSubmit={handleSubmit}
      className="scroll-mt-20 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
    >
      <div className="mb-5">
        <p className="font-mono text-[11px] font-semibold text-blue-600">
          01 · Input &amp; Capture Settings
        </p>
        <h2 className="mt-1 text-xl font-bold tracking-tight text-slate-950 text-balance">
          Extract &amp; animate tutorial scenes
        </h2>
        <p className="mt-1 text-xs text-slate-600 leading-relaxed">
          Capture crisp interfaces, code editors, and dashboards at original resolution.
        </p>
      </div>

      {/* Source mode segmented control */}
      <div
        role="tablist"
        aria-label="Video source mode"
        className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 mb-5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={sourceType === 'youtube'}
          onClick={() => onSourceTypeChange('youtube')}
          disabled={isProcessing}
          className={`min-h-[42px] flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-all whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
            sourceType === 'youtube'
              ? 'bg-slate-950 text-white'
              : 'text-slate-600 hover:text-slate-950'
          }`}
        >
          <Link2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          YouTube URL
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={sourceType === 'upload'}
          onClick={() => onSourceTypeChange('upload')}
          disabled={isProcessing}
          className={`min-h-[42px] flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-all whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
            sourceType === 'upload'
              ? 'bg-slate-950 text-white'
              : 'text-slate-600 hover:text-slate-950'
          }`}
        >
          <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Upload Video
        </button>
      </div>

      {/* Source input area */}
      {sourceType === 'youtube' ? (
        <div className="mb-5">
          <label
            htmlFor="youtube-url-input"
            className="block text-xs font-semibold text-slate-800 mb-1.5"
          >
            YouTube video link
          </label>
          <div className="relative">
            <input
              key="youtube-url"
              id="youtube-url-input"
              type="url"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={youtubeUrl}
              onChange={(e) => onYoutubeUrlChange(e.target.value)}
              disabled={isProcessing}
              placeholder="https://youtu.be/... or youtube.com/watch?v=..."
              className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white pl-3.5 pr-10 py-2.5 text-base sm:text-sm text-slate-950 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50 disabled:text-slate-500"
            />
            {youtubeUrl.length > 0 && !isProcessing && (
              <button
                type="button"
                aria-label="Clear YouTube URL"
                onClick={() => onYoutubeUrlChange('')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
          <p className="mt-2 text-xs text-slate-500 leading-relaxed">
            Audio is ignored during extraction. If YouTube blocks streaming, switch to Video Upload.
          </p>
        </div>
      ) : (
        <div className="mb-5">
          <span className="block text-xs font-semibold text-slate-800 mb-1.5">
            Local recording (MP4, MOV, WebM, MKV)
          </span>
          {tabCapture?.isRecording ? (
            <div className="rounded-xl border border-red-200 bg-red-50/70 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="h-2.5 w-2.5 rounded-full bg-red-600 animate-pulse shrink-0" />
                  <span className="text-sm font-semibold text-slate-900 truncate">
                    Recording {tabCapture.captureSurface ?? 'screen'}…
                  </span>
                </div>
                <span className="font-mono text-xs font-semibold tabular-nums text-slate-700">
                  {tabCapture.captureResolution
                    ? `${tabCapture.captureResolution.width}×${tabCapture.captureResolution.height} · `
                    : ''}
                  {formatTimestamp(tabCapture.elapsedSec * 1000)}
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Walk through the interface steps in your captured screen, window, or tab, then finish to extract crisp scenes.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={tabCapture.stopCapture}
                  className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-slate-950 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  Finish &amp; Extract Scenes
                </button>
                <button
                  type="button"
                  onClick={tabCapture.cancelCapture}
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : selectedFile ? (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-950 text-blue-400">
                  <Film className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-950">
                    {selectedFile.name}
                  </p>
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    {(selectedFile.size / (1024 * 1024)).toFixed(1)} MB
                  </p>
                </div>
              </div>
              {!isProcessing && (
                <button
                  type="button"
                  aria-label="Remove selected video file"
                  onClick={() => {
                    onFileSelect(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                  className="flex min-h-[42px] min-w-[42px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={`relative w-full min-h-[112px] flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-4 py-5 text-center transition-colors studio-grid-bg focus-within:ring-2 focus-within:ring-blue-600 ${
                  isDragging
                    ? 'border-blue-600 bg-blue-50/70'
                    : 'border-slate-300 bg-slate-50/80 hover:border-blue-500 hover:bg-blue-50/40'
                }`}
              >
                <input
                  key="video-file"
                  ref={fileInputRef}
                  id="video-file-input"
                  type="file"
                  accept="video/*"
                  onChange={handleFileChange}
                  disabled={isProcessing}
                  aria-label="Choose video from device or Files"
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                />
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-white border border-slate-200 text-slate-700 pointer-events-none">
                  <Upload className="h-4 w-4" aria-hidden="true" />
                </div>
                <span className="text-sm font-semibold text-slate-900 pointer-events-none">
                  Choose video from device or Files
                </span>
                <span className="text-xs text-slate-500 pointer-events-none">
                  Up to 500 MB · Analyzed locally and auto-cleaned
                </span>
              </div>

              {tabCapture?.isSupported && (
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => void tabCapture.startCapture()}
                  className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  <MonitorPlay className="h-4 w-4 shrink-0 text-blue-600" aria-hidden="true" />
                  Record Screen, Window, or Tab
                </button>
              )}

              {tabCapture?.captureError && (
                <p className="text-xs text-red-600">{tabCapture.captureError}</p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Extraction options */}
      <div
        id="extraction-options"
        className="space-y-4 border-t border-slate-100 pt-5 mb-6"
      >
        {/* Target scene count */}
        <div className="flex items-center justify-between gap-4">
          <div>
            <label
              htmlFor="target-scene-count"
              className="block text-sm font-semibold text-slate-900"
            >
              Target scene count
            </label>
            <p className="text-xs text-slate-500">
              Minimum 20 distinct scenes recommended
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              aria-label="Decrease target scene count"
              onClick={() => adjustTargetCount(-5)}
              disabled={isProcessing || options.targetSceneCount <= 5}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              <Minus className="h-4 w-4" aria-hidden="true" />
            </button>
            <input
              id="target-scene-count"
              type="number"
              min={5}
              max={80}
              value={options.targetSceneCount}
              disabled={isProcessing}
              onChange={(e) => {
                const n = Number.parseInt(e.target.value, 10);
                if (!Number.isNaN(n)) {
                  onOptionsChange({
                    ...options,
                    targetSceneCount: Math.max(5, Math.min(80, n)),
                  });
                }
              }}
              className="h-10 w-14 rounded-xl border border-slate-200 bg-slate-50 text-center font-mono text-sm font-semibold tabular-nums text-slate-950 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
            <button
              type="button"
              aria-label="Increase target scene count"
              onClick={() => adjustTargetCount(5)}
              disabled={isProcessing || options.targetSceneCount >= 80}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Skip human presenters toggle */}
        <div className="flex items-center justify-between gap-4 py-0.5">
          <div className="min-w-0">
            <span
              id="skip-presenters-label"
              className="block text-sm font-semibold text-slate-900"
            >
              Skip human presenters
            </span>
            <p className="text-xs text-slate-500">
              Skips talking heads; retains screens with corner overlays
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={options.skipPresenters}
            aria-labelledby="skip-presenters-label"
            disabled={isProcessing}
            onClick={() =>
              onOptionsChange({
                ...options,
                skipPresenters: !options.skipPresenters,
              })
            }
            className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:opacity-50 ${
              options.skipPresenters ? 'bg-blue-600' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                options.skipPresenters ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {/* Remove duplicate scenes toggle */}
        <div className="flex items-center justify-between gap-4 py-0.5">
          <div className="min-w-0">
            <span
              id="remove-duplicates-label"
              className="block text-sm font-semibold text-slate-900"
            >
              Remove duplicate scenes
            </span>
            <p className="text-xs text-slate-500">
              Suppresses repeated frames while keeping subtle UI edits
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={options.removeDuplicates}
            aria-labelledby="remove-duplicates-label"
            disabled={isProcessing}
            onClick={() =>
              onOptionsChange({
                ...options,
                removeDuplicates: !options.removeDuplicates,
              })
            }
            className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:opacity-50 ${
              options.removeDuplicates ? 'bg-blue-600' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                options.removeDuplicates ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {/* Create motion graphics video toggle */}
        <div className="flex items-center justify-between gap-4 border-t border-slate-100 pt-3.5">
          <div className="min-w-0">
            <span
              id="motion-video-label"
              className="block text-sm font-semibold text-slate-900"
            >
              Generate motion graphics video
            </span>
            <p className="text-xs text-slate-500">
              Animates screenshots with camera focus and transitions
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={options.autoGenerateMotionVideo}
            aria-labelledby="motion-video-label"
            disabled={isProcessing}
            onClick={() =>
              onOptionsChange({
                ...options,
                autoGenerateMotionVideo: !options.autoGenerateMotionVideo,
              })
            }
            className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:opacity-50 ${
              options.autoGenerateMotionVideo ? 'bg-blue-600' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                options.autoGenerateMotionVideo ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {options.autoGenerateMotionVideo && (
          <div className="flex items-center justify-between gap-4 py-0.5">
            <div className="min-w-0">
              <span
                id="voice-over-label"
                className="block text-sm font-semibold text-slate-900"
              >
                Synchronized AI voice-over
              </span>
              <p className="text-xs text-slate-500">
                Free local Piper neural voice synced per step
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={options.includeVoiceOver}
              aria-labelledby="voice-over-label"
              disabled={isProcessing}
              onClick={() =>
                onOptionsChange({
                  ...options,
                  includeVoiceOver: !options.includeVoiceOver,
                })
              }
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:opacity-50 ${
                options.includeVoiceOver ? 'bg-blue-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                  options.includeVoiceOver ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        )}
      </div>

      {/* Primary CTA */}
      <button
        type="submit"
        disabled={!canSubmit}
        className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700 active:scale-[0.99] transition-all disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
      >
        <ScanLine className="h-4 w-4 shrink-0" aria-hidden="true" />
        {isProcessing
          ? 'Processing Video…'
          : options.autoGenerateMotionVideo
            ? 'Extract & Animate Scenes'
            : 'Extract Scenes'}
      </button>
    </form>
  );
}
