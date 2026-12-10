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

export interface JobProgressEvent {
  jobId: string;
  stage: JobStage;
  progress: number; // 0-100
  message: string;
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
