import { useState } from 'react';
import {
  Clapperboard,
  Film,
  Globe,
  Images,
  Layers,
  LayoutGrid,
  Link2,
  Monitor,
  MonitorPlay,
  Music,
  Play,
  Scissors,
  ShieldCheck,
  Subtitles,
  Upload,
} from 'lucide-react';
import type { TabCaptureState } from '../hooks/useTabCapture';
import { formatTimestamp } from '../lib/youtube';
import type {
  ExtractionErrorInfo,
  ExtractionOptions,
  ExtractionSourceType,
  ExtractedScene,
  JobProgressEvent,
  MotionGlobalSettings,
  MotionScenePlan,
  MotionVideoInfo,
  VideoClipItem,
  VideoMetadata,
} from '../types/extraction';
import { AudioExtractorStudio } from './AudioExtractorStudio';
import { ErrorNotice } from './ErrorNotice';
import { ExtractorControls } from './ExtractorControls';
import { MediaScraperStudio } from './MediaScraperStudio';
import { MotionStudio } from './MotionStudio';
import { PlayerStudio } from './PlayerStudio';
import { ProgressPanel } from './ProgressPanel';
import { SceneGallery } from './SceneGallery';
import type { StudioTab } from './TopBar';
import { TranscriptStudio } from './TranscriptStudio';
import { VideoClipper } from './VideoClipper';

interface StudioWorkspaceProps {
  sourceType: ExtractionSourceType;
  onSourceTypeChange: (next: ExtractionSourceType) => void;
  youtubeUrl: string;
  onYoutubeUrlChange: (url: string) => void;
  selectedFile: File | null;
  onFileSelect: (file: File | null) => void;
  options: ExtractionOptions;
  onOptionsChange: (next: ExtractionOptions) => void;
  isProcessing: boolean;
  onExtract: () => void;
  tabCapture: TabCaptureState;
  progressEvent: JobProgressEvent | null;
  onCancel: () => void;
  errorInfo: ExtractionErrorInfo | null;
  onSwitchToUpload: () => void;
  onStartTabCapture: () => void;
  jobId: string | null;
  metadata?: VideoMetadata;
  scenes: ExtractedScene[];
  motionVideo?: MotionVideoInfo;
  clips: VideoClipItem[];
  canClipOriginalVideo: boolean;
  activeTab: StudioTab;
  onTabChange: (tab: StudioTab) => void;
  onPreviewScene: (sceneId: string) => void;
  onReorderScenes: (nextScenes: ExtractedScene[]) => void;
  onDeleteScene: (scene: ExtractedScene) => Promise<void>;
  onSyncOrderToMotion: (orderedScenes: ExtractedScene[]) => void;
  onGenerateMotion: (params: {
    includeVoiceOver: boolean;
    customScenes?: MotionScenePlan[];
    settings: MotionGlobalSettings;
  }) => void;
  onClipsUpdated: (clips: VideoClipItem[]) => void;
  showMobileExportBar: boolean;
}

export function StudioWorkspace({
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
  progressEvent,
  onCancel,
  errorInfo,
  onSwitchToUpload,
  onStartTabCapture,
  jobId,
  metadata,
  scenes,
  motionVideo,
  clips,
  canClipOriginalVideo,
  activeTab,
  onTabChange,
  onPreviewScene,
  onReorderScenes,
  onDeleteScene,
  onSyncOrderToMotion,
  onGenerateMotion,
  onClipsUpdated,
  showMobileExportBar,
}: StudioWorkspaceProps) {
  const [showAllTools, setShowAllTools] = useState(false);

  const hasResults =
    !isProcessing &&
    !errorInfo &&
    jobId !== null &&
    (scenes.length > 0 || clips.length > 0 || progressEvent?.stage === 'completed');
  const canUseClipper =
    canClipOriginalVideo || Boolean(motionVideo?.status === 'ready' && motionVideo.videoUrl);

  const triggerQuickUpload = () => {
    onSourceTypeChange('upload');
    requestAnimationFrame(() => {
      const input = document.getElementById('video-file-input') as HTMLInputElement | null;
      input?.click();
    });
  };

  const triggerQuickYouTube = () => {
    onSourceTypeChange('youtube');
    requestAnimationFrame(() => {
      const input = document.getElementById('youtube-url-input') as HTMLInputElement | null;
      input?.focus();
    });
  };

  const hasSessionOutput = Boolean(hasResults || isProcessing || errorInfo);

  return (
    <main
      id="studio-workspace"
      className={`mx-auto w-full max-w-7xl flex-1 px-4 py-4 sm:px-6 sm:py-6 lg:px-8 ${
        showMobileExportBar ? 'pb-24 md:pb-10' : ''
      }`}
    >
      {/* Compact Studio Context Strip */}
      <div className="mb-5 flex flex-col gap-3 border-b border-slate-200/80 dark:border-slate-800/80 pb-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 min-w-0">
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-950 dark:text-white">
            {activeTab === 'player'
              ? 'Play video, edit frame screenshots, and crop clips in one place'
              : activeTab === 'audio'
                ? 'Extract lossless and compressed audio tracks from videos'
                : activeTab === 'transcript'
                  ? 'Extract embedded subtitles or transcribe speech offline'
                  : activeTab === 'scraper'
                    ? 'Extract publicly accessible images and videos from any webpage'
                    : hasResults
                      ? 'Edit motion scenes, inspect screenshots, or export clips'
                      : isProcessing
                        ? 'Analyzing frames and building your studio workspace'
                        : 'Load a tutorial video to launch extraction and motion tools'}
          </h1>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 shrink-0">
            <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
              Production Studio
            </span>
            {metadata?.title && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                  ·
                </span>
                <span className="truncate max-w-xs sm:max-w-md text-xs font-medium text-slate-600 dark:text-slate-300">
                  {metadata.title}
                </span>
              </>
            )}
            {metadata?.durationSec ? (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                  ·
                </span>
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {formatTimestamp(Math.round(metadata.durationSec * 1000))}
                </span>
              </>
            ) : null}
          </div>
        </div>

        {/* Always-Accessible Unified Studio Mode Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Studio workspace tools"
            className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!showAllTools && activeTab === 'player'}
              onClick={() => {
                setShowAllTools(false);
                onTabChange('player');
              }}
              className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                !showAllTools && activeTab === 'player'
                  ? 'bg-slate-950 dark:bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              Player &amp; Editor
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={!showAllTools && activeTab === 'motion'}
              onClick={() => {
                setShowAllTools(false);
                onTabChange('motion');
              }}
              className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                !showAllTools && activeTab === 'motion'
                  ? 'bg-slate-950 dark:bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              <Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />
              {hasResults ? 'Motion Studio' : 'Scene Extractor'}
            </button>

            {hasResults && (
              <>
                <button
                  type="button"
                  role="tab"
                  aria-selected={!showAllTools && activeTab === 'gallery'}
                  onClick={() => {
                    setShowAllTools(false);
                    onTabChange('gallery');
                  }}
                  className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                    !showAllTools && activeTab === 'gallery'
                      ? 'bg-slate-950 dark:bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  <Images className="h-3.5 w-3.5" aria-hidden="true" />
                  Scene Gallery · {scenes.length}
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={!showAllTools && activeTab === 'clipper'}
                  onClick={() => {
                    setShowAllTools(false);
                    onTabChange('clipper');
                  }}
                  className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap tabular-nums ${
                    !showAllTools && activeTab === 'clipper'
                      ? 'bg-slate-950 dark:bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
                  Video Clipper{clips.length > 0 ? ` · ${clips.length}` : ''}
                </button>
              </>
            )}

            <button
              type="button"
              role="tab"
              aria-selected={!showAllTools && activeTab === 'audio'}
              onClick={() => {
                setShowAllTools(false);
                onTabChange('audio');
              }}
              className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                !showAllTools && activeTab === 'audio'
                  ? 'bg-slate-950 dark:bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              <Music className="h-3.5 w-3.5" aria-hidden="true" />
              Audio Extractor
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={!showAllTools && activeTab === 'transcript'}
              onClick={() => {
                setShowAllTools(false);
                onTabChange('transcript');
              }}
              className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                !showAllTools && activeTab === 'transcript'
                  ? 'bg-slate-950 dark:bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              <Subtitles className="h-3.5 w-3.5" aria-hidden="true" />
              Subtitles &amp; Transcripts
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={!showAllTools && activeTab === 'scraper'}
              onClick={() => {
                setShowAllTools(false);
                onTabChange('scraper');
              }}
              className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                !showAllTools && activeTab === 'scraper'
                  ? 'bg-slate-950 dark:bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              <Globe className="h-3.5 w-3.5" aria-hidden="true" />
              Media Scraper
            </button>
          </div>

          {hasResults && (
            <button
              type="button"
              onClick={() => setShowAllTools((prev) => !prev)}
              className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                showAllTools
                  ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
              {showAllTools ? 'Focused View' : 'Stack All Tools'}
            </button>
          )}
        </div>
      </div>

      {/* Full-Width Tool Workspaces */}
      {!showAllTools && activeTab === 'player' ? (
        <PlayerStudio
          videoFile={selectedFile}
          onSelectVideoFile={onFileSelect}
          onRunSceneExtraction={
            selectedFile
              ? () => {
                  onSourceTypeChange('upload');
                  onTabChange('motion');
                  onExtract();
                }
              : undefined
          }
        />
      ) : !showAllTools && activeTab === 'audio' ? (
        <AudioExtractorStudio initialVideoFile={selectedFile} />
      ) : !showAllTools && activeTab === 'transcript' ? (
        <TranscriptStudio initialVideoFile={selectedFile} />
      ) : !showAllTools && activeTab === 'scraper' ? (
        <MediaScraperStudio />
      ) : (
      /* Main Two-Column Creative Extraction Workstation */
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[380px_minmax(0,1fr)] lg:items-start">
        {/* Left Source & Settings Rail (no nested scroll container so page scrolling never traps) */}
        <div
          className={
            hasSessionOutput
              ? 'order-2 lg:order-1 [@media(min-height:820px)]:lg:sticky [@media(min-height:820px)]:lg:top-20'
              : ''
          }
        >
          <ExtractorControls
            sourceType={sourceType}
            onSourceTypeChange={onSourceTypeChange}
            youtubeUrl={youtubeUrl}
            onYoutubeUrlChange={onYoutubeUrlChange}
            selectedFile={selectedFile}
            onFileSelect={onFileSelect}
            options={options}
            onOptionsChange={onOptionsChange}
            isProcessing={isProcessing}
            onExtract={onExtract}
            tabCapture={tabCapture}
          />
        </div>

        {/* Right Primary Creative Canvas */}
        <div
          className={`min-w-0 space-y-6 ${
            hasSessionOutput ? 'order-1 lg:order-2' : ''
          }`}
        >
          {isProcessing && progressEvent && (
            <ProgressPanel event={progressEvent} onCancel={onCancel} />
          )}

          {!isProcessing && errorInfo && (
            <ErrorNotice
              error={errorInfo}
              onSwitchToUpload={onSwitchToUpload}
              canRecordTab={tabCapture.isSupported}
              onStartTabCapture={onStartTabCapture}
              captureError={tabCapture.captureError}
            />
          )}

          {hasResults && (
            <>
              {(showAllTools || activeTab === 'motion') && (
                <MotionStudio
                  videoTitle={metadata?.title}
                  scenes={scenes}
                  motionVideo={motionVideo}
                  isProcessing={isProcessing}
                  defaultIncludeVoiceOver={options.includeVoiceOver}
                  onGenerateMotion={onGenerateMotion}
                  onDeleteScene={onDeleteScene}
                />
              )}

              {(showAllTools || activeTab === 'gallery') && (
                <SceneGallery
                  jobId={jobId}
                  metadata={metadata}
                  scenes={scenes}
                  onPreviewScene={onPreviewScene}
                  onReorderScenes={onReorderScenes}
                  onDeleteScene={onDeleteScene}
                  onSyncOrderToMotion={
                    motionVideo && motionVideo.scenes.length > 0
                      ? onSyncOrderToMotion
                      : undefined
                  }
                />
              )}

              {(showAllTools || activeTab === 'clipper') &&
                (canUseClipper ? (
                  <VideoClipper
                    jobId={jobId}
                    metadata={metadata}
                    scenes={scenes}
                    motionVideo={motionVideo}
                    canClipOriginalVideo={canClipOriginalVideo}
                    clips={clips}
                    onClipsUpdated={onClipsUpdated}
                  />
                ) : (
                  <section
                    id="video-clipper"
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
                  >
                    <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
                      <Scissors className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <h2 className="mt-3 text-base font-bold text-slate-950 dark:text-white">
                      Generate or upload a video stream to split into clips
                    </h2>
                    <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      Switch to Motion Studio to render an animated walkthrough MP4 first, or upload a local video file directly to split original scenes into short clips.
                    </p>
                    <button
                      type="button"
                      onClick={() => onTabChange('motion')}
                      className="mt-4 inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                    >
                      <Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />
                      Open Motion Studio
                    </button>
                  </section>
                ))}
            </>
          )}

          {/* Creative Studio Idle Workspace */}
          {!isProcessing && !errorInfo && !hasResults && (
            <div className="space-y-6">
              {/* Quick-Start Source Launcher Cards */}
              <section
                aria-label="Quick start video sources"
                className="grid grid-cols-1 gap-3.5 sm:grid-cols-3"
              >
                <button
                  type="button"
                  onClick={triggerQuickUpload}
                  className={`group rounded-2xl border p-4 text-left transition-colors ${
                    sourceType === 'upload'
                      ? 'border-blue-600 bg-blue-50/40 dark:bg-blue-950/30'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-950 dark:bg-blue-600 text-white">
                      <Upload className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">MP4 · MOV · WebM</span>
                  </div>
                  <h2 className="mt-3 text-sm font-bold text-slate-950 dark:text-white">
                    Upload Local Video
                  </h2>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Highest accuracy for scene detection and original-stream clipping.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={triggerQuickYouTube}
                  className={`group rounded-2xl border p-4 text-left transition-colors ${
                    sourceType === 'youtube'
                      ? 'border-blue-600 bg-blue-50/40 dark:bg-blue-950/30'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100">
                      <Link2 className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">URL Stream</span>
                  </div>
                  <h2 className="mt-3 text-sm font-bold text-slate-950 dark:text-white">
                    Paste YouTube Link
                  </h2>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Extract storyboard frames and tutorial UI transitions straight from URL.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={onStartTabCapture}
                  disabled={!tabCapture.isSupported}
                  className="group rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-left transition-colors hover:border-slate-300 dark:hover:border-slate-700 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-blue-600 dark:text-blue-400">
                      <MonitorPlay className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {tabCapture.isSupported ? 'Live Capture' : 'Desktop Only'}
                    </span>
                  </div>
                  <h2 className="mt-3 text-sm font-bold text-slate-950 dark:text-white">
                    Record Screen / Tab
                  </h2>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Capture a live product demo window directly in your browser.
                  </p>
                </button>
              </section>

              {/* Active Pipeline Blueprint Card */}
              <section
                aria-label="Configured studio pipeline"
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-7 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
                  <div>
                    <p className="font-mono text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                      Active Studio Pipeline Blueprint
                    </p>
                    <h2 className="mt-1 text-lg font-bold text-slate-950 dark:text-white">
                      What unlocks right after extraction
                    </h2>
                  </div>
                  <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                    Target: {options.targetSceneCount} scenes
                  </span>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  <div className="flex items-start gap-4 py-4">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-950 dark:bg-blue-600 text-white">
                      <Monitor className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-slate-950 dark:text-white">
                          01. Crisp UI Capture &amp; Presenter Filtering
                        </h3>
                        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                          {options.skipPresenters ? 'Presenters skipped' : 'Keep all frames'}
                        </span>
                      </div>
                      <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        Detects dialogs, code edits, and dashboard transitions with regional blur rejection while skipping full-screen talking heads.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-4 py-4">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
                      <Layers className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-slate-950 dark:text-white">
                          02. OCR Search, Timestamp Filters &amp; Drag Reorder
                        </h3>
                        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                          {options.removeDuplicates ? 'Deduplication active' : 'Raw transitions'}
                        </span>
                      </div>
                      <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        Filter scenes by detected heading keyword or time window, rearrange sequence order visually, and download ordered ZIP or PDF packets.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-4 py-4">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
                      <Film className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-slate-950 dark:text-white">
                          03. Remotion Motion Studio &amp; Multi-Clip MP4 Splitter
                        </h3>
                        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                          {options.autoGenerateMotionVideo
                            ? options.includeVoiceOver
                              ? 'Auto MP4 + Piper TTS'
                              : 'Auto visual MP4'
                            : 'Manual render'}
                        </span>
                      </div>
                      <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        Customize four caption styles, playback rate (0.5x–2.5x), transitions, and Piper narration—or cut long tutorials into short downloadable MP4 clips.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-4 pt-4">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
                      <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-slate-950 dark:text-white">
                        04. 100% Free Local Processing
                      </h3>
                      <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        Zero API keys or subscriptions. Native aspect ratio is preserved and temporary project files clear automatically after completion.
                      </p>
                    </div>
                  </div>
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
      )}
    </main>
  );
}
