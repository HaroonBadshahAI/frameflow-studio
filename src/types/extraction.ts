export type ExtractionSourceType = 'youtube' | 'upload';

export type JobStage =
  | 'queued'
  | 'acquiring'
  | 'probing'
  | 'analyzing'
  | 'selecting'
  | 'extracting'
  | 'understanding'
  | 'voicing'
  | 'animating'
  | 'clipping'
  | 'cleaning'
  | 'completed'
  | 'failed';

export interface ExtractionOptions {
  targetSceneCount: number;
  skipPresenters: boolean;
  removeDuplicates: boolean;
  autoGenerateMotionVideo: boolean;
  includeVoiceOver: boolean;
}

export type CameraMotionPreset =
  | 'zoom_focus'
  | 'pullback_overview'
  | 'pan_sweep'
  | 'drift_highlight';

export type TransitionPreset =
  | 'smoothleft'
  | 'fadeblack'
  | 'slideright'
  | 'wipeleft'
  | 'dissolve';

export type CaptionStylePreset =
  | 'lower_third'
  | 'kinetic_highlight'
  | 'broadcast_bar'
  | 'minimal_glass';

export type CaptureFrameStyle =
  | 'browser_frame'
  | 'studio_tilt'
  | 'clean_canvas';

export type SceneRole =
  | 'overview'
  | 'code_editor'
  | 'terminal'
  | 'settings_panel'
  | 'dashboard'
  | 'workflow_step';

export interface MotionGlobalSettings {
  transitionDurationSec: number; // 0.2 .. 1.5
  playbackSpeed: number; // 0.5 .. 2.5
  captionStyle: CaptionStylePreset;
  frameStyle?: CaptureFrameStyle;
  showCursorFocus?: boolean;
}

export interface MotionScenePlan {
  sceneId: string;
  sceneIndex: number;
  filename: string;
  timestampFormatted: string;
  stepTitle: string;
  caption: string;
  narrationText: string;
  role: SceneRole;
  focusX: number; // 0..1 normalized
  focusY: number; // 0..1 normalized
  focusW: number; // 0..1 normalized
  focusH: number; // 0..1 normalized
  cameraMotion: CameraMotionPreset;
  transition: TransitionPreset;
  durationSec: number;
  playbackRate?: number; // 0.5 .. 2.0 per-scene multiplier
  transitionDurationSec?: number; // optional per-scene override
  detectedKeywords: string[];
}

export interface MotionVideoInfo {
  status: 'idle' | 'rendering' | 'ready' | 'failed';
  videoUrl?: string;
  posterUrl?: string;
  downloadUrl?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  fileSizeBytes?: number;
  hasVoiceOver: boolean;
  voiceModelName?: string;
  scenes: MotionScenePlan[];
  settings?: MotionGlobalSettings;
  errorMessage?: string;
}

export interface VideoMetadata {
  title?: string;
  author?: string;
  thumbnailUrl?: string;
  durationSec: number;
  width: number;
  height: number;
  sourceType: ExtractionSourceType;
  sourceLabel: string;
}

export interface ExtractedScene {
  id: string;
  index: number;
  filename: string;
  url: string;
  timestampMs: number;
  timestampFormatted: string;
  width: number;
  height: number;
  fileSizeBytes: number;
  technicalScore: number;
  changeReason: string;
  detectedTitle?: string;
  detectedKeywords?: string[];
  focusX?: number;
  focusY?: number;
}

export interface VideoClipRange {
  title: string;
  startSec: number;
  endSec: number;
}

export interface VideoClipItem {
  id: string;
  index: number;
  title: string;
  filename: string;
  sourceMode: 'original' | 'motion';
  startSec: number;
  endSec: number;
  durationSec: number;
  width: number;
  height: number;
  fileSizeBytes: number;
  url: string;
  downloadUrl: string;
}

export interface ExtractionErrorInfo {
  code:
    | 'INVALID_URL'
    | 'YOUTUBE_RESTRICTED'
    | 'DOWNLOAD_FAILED'
    | 'UNSUPPORTED_VIDEO'
    | 'INSUFFICIENT_SCENES'
    | 'PROCESSING_FAILED';
  message: string;
  detail?: string;
  canFallbackToUpload: boolean;
  partialMetadata?: {
    title?: string;
    author?: string;
    thumbnailUrl?: string;
  };
}

export interface AgentLogEntry {
  id: string;
  ts: string;
  level: 'info' | 'done' | 'warn';
  message: string;
}

export interface AgentStepItem {
  id: string;
  label: string;
  detail?: string;
  status: 'done' | 'active' | 'remaining' | 'failed';
}

export interface AgentQueueItem {
  id: string;
  label: string;
  sublabel?: string;
  metric?: string;
  status: 'done' | 'active' | 'remaining' | 'failed';
}

export interface JobProgressEvent {
  jobId: string;
  stage: JobStage;
  progress: number; // 0-100
  message: string;
  startedAt?: number;
  logs?: AgentLogEntry[];
  framesAnalyzed?: number;
  totalFramesEstimated?: number;
  scenesExtracted?: number;
  totalScenesTarget?: number;
  metadata?: VideoMetadata;
  scenes?: ExtractedScene[];
  motionVideo?: MotionVideoInfo;
  clips?: VideoClipItem[];
  canClipOriginalVideo?: boolean;
  error?: ExtractionErrorInfo;
}

export type AudioOutputFormat = 'mp3' | 'wav' | 'm4a' | 'aac' | 'flac' | 'ogg';

export type AudioBitrateOption =
  | 'auto'
  | '128k'
  | '192k'
  | '256k'
  | '320k'
  | 'lossless';

export interface AudioItemResult {
  id: string;
  originalName: string;
  outputFilename: string;
  outputFormat: AudioOutputFormat;
  bitrateOption: AudioBitrateOption;
  status: 'queued' | 'probing' | 'extracting' | 'ready' | 'failed';
  progress: number;
  streamCopied: boolean;
  sourceCodec?: string;
  outputCodec?: string;
  durationSec?: number;
  sampleRate?: number;
  channels?: number;
  fileSizeBytes?: number;
  previewUrl?: string;
  downloadUrl?: string;
  error?: string;
}

export interface AudioBatchJobEvent {
  jobId: string;
  stage: 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  message: string;
  startedAt?: number;
  logs?: AgentLogEntry[];
  items: AudioItemResult[];
  zipDownloadUrl?: string;
  error?: string;
}

export type TranscriptExportFormat =
  | 'txt'
  | 'md'
  | 'srt'
  | 'vtt'
  | 'ass'
  | 'csv'
  | 'json';

export interface TranscriptCueItem {
  id: string;
  startSec: number;
  endSec: number;
  text: string;
}

export interface TranscriptTrackItem {
  id: string;
  label: string;
  language: string;
  source: 'embedded' | 'whisper' | 'uploaded';
  cues: TranscriptCueItem[];
}

export interface TranscriptFileItem {
  id: string;
  originalName: string;
  mediaKind: 'video' | 'audio' | 'subtitle';
  status: 'queued' | 'probing' | 'transcribing' | 'ready' | 'failed';
  progress: number;
  message: string;
  detectedLanguage?: string;
  requestedLanguage: string;
  durationSec?: number;
  tracks: TranscriptTrackItem[];
  activeTrackId?: string;
  error?: string;
}

export interface TranscriptBatchJobEvent {
  jobId: string;
  stage: 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  message: string;
  startedAt?: number;
  logs?: AgentLogEntry[];
  items: TranscriptFileItem[];
  error?: string;
}

export type ScrapedMediaType = 'image' | 'video';

export type ScrapedMediaFormat =
  | 'jpg'
  | 'jpeg'
  | 'png'
  | 'webp'
  | 'gif'
  | 'svg'
  | 'mp4'
  | 'webm'
  | 'mov';

export interface ScrapedMediaAsset {
  id: string;
  url: string;
  thumbnailUrl: string;
  proxyUrl: string;
  mediaType: ScrapedMediaType;
  format: ScrapedMediaFormat;
  filename: string;
  alt?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  fileSizeBytes?: number;
  contentType?: string;
  sourceTag: 'img' | 'picture' | 'video' | 'meta' | 'link' | 'style';
  sourcePageUrl?: string;
  sourcePageTitle?: string;
}

export interface ScraperPageResult {
  url: string;
  finalUrl?: string;
  pageTitle?: string;
  status: 'queued' | 'scanning' | 'completed' | 'failed' | 'skipped';
  assetCount: number;
  discoveredLinksCount?: number;
  depth?: number;
  error?: string;
}

export interface ScraperJobOptions {
  crawlSubPages?: boolean;
  maxPages?: number;
  includeImages?: boolean;
  includeVideos?: boolean;
  deduplicateAcrossPages?: boolean;
}

export interface ScraperJobEvent {
  jobId: string;
  stage:
    | 'queued'
    | 'validating'
    | 'fetching'
    | 'parsing'
    | 'probing'
    | 'completed'
    | 'failed'
    | 'cancelled';
  progress: number;
  message: string;
  targetUrl: string;
  targetUrls: string[];
  finalUrl?: string;
  pageTitle?: string;
  crawlSubPages?: boolean;
  totalPages: number;
  completedPages: number;
  probedCount?: number;
  totalRawAssetsBeforeDedup?: number;
  startedAt?: number;
  logs?: AgentLogEntry[];
  pages: ScraperPageResult[];
  assets: ScrapedMediaAsset[];
  error?: string;
}

