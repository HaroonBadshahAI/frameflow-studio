import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Camera,
  Captions,
  Check,
  Crop,
  Download,
  Film,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Scissors,
  Sparkles,
  StepBack,
  StepForward,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  applyAspectPresetToRect,
  buildTrimExportFilename,
  clampNormalizedRect,
  clampVideoTrimRange,
  formatTrimTimeInput,
  FULL_NORMALIZED_RECT,
  HttpStatusError,
  isFullCropRect,
  isRecoverableFetchFailure,
  parseTrimTimeInput,
  toPixelCropRect,
  type CropAspectPreset,
  type NormalizedRect,
} from '../lib/imageEditor';
import { appendAgentLog } from '../lib/agentRuntime';
import {
  findActiveSubtitleCues,
  parseSubtitleText,
  type SubtitleCue,
  type SubtitleTrack,
} from '../lib/subtitles';
import { formatTimestamp } from '../lib/youtube';
import type { AgentLogEntry, AgentStepItem } from '../types/extraction';
import { AgentRuntimePanel } from './AgentRuntimePanel';
import { ImageEditorModal, type CapturedFrameItem } from './ImageEditorModal';

interface PlayerStudioProps {
  videoFile: File | null;
  onSelectVideoFile: (file: File | null) => void;
  onRunSceneExtraction?: () => void;
}

interface ExportedCroppedVideo {
  url: string;
  filename: string;
  width: number;
  height: number;
  durationSec: number;
  fileSizeBytes: number;
  engine: 'ffmpeg-mp4' | 'browser-webm';
}

const SPEED_OPTIONS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];

function formatPreciseTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00.0';
  const whole = Math.floor(sec);
  const tenths = Math.floor((sec - whole) * 10);
  return `${formatTimestamp(whole * 1000)}.${tenths}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function PlayerStudio({
  videoFile,
  onSelectVideoFile,
  onRunSceneExtraction,
}: PlayerStudioProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoContainerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const subtitleInputRef = useRef<HTMLInputElement | null>(null);
  const subtitleProbeAbortRef = useRef<AbortController | null>(null);

  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // Playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [videoDims, setVideoDims] = useState({ width: 1280, height: 720 });
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Zoom & Pan state
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panDrag, setPanDrag] = useState<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  // Subtitle / Caption state
  const [subtitleTracks, setSubtitleTracks] = useState<SubtitleTrack[]>([]);
  const [activeTrackId, setActiveTrackId] = useState<string | null>(null);
  const [captionsEnabled, setCaptionsEnabled] = useState(true);
  const [nativeCueText, setNativeCueText] = useState<string>('');
  const [subtitleError, setSubtitleError] = useState<string | null>(null);

  // Screenshot & Built-in Image Editor state
  const [capturedFrames, setCapturedFrames] = useState<CapturedFrameItem[]>([]);
  const [editingFrameId, setEditingFrameId] = useState<string | null>(null);

  // Video Trim & Crop state (independent & composable)
  const trimBarRef = useRef<HTMLDivElement | null>(null);
  const [trimMode, setTrimMode] = useState(false);
  const [cropMode, setCropMode] = useState(false);
  const [cropAspect, setCropAspect] = useState<CropAspectPreset>('free');
  const [cropRect, setCropRect] = useState<NormalizedRect>({
    x: 0.1,
    y: 0.1,
    width: 0.8,
    height: 0.8,
  });
  const [appliedCropRect, setAppliedCropRect] = useState<NormalizedRect | null>(null);
  const [cropDrag, setCropDrag] = useState<{
    mode: 'move' | 'nw' | 'ne' | 'sw' | 'se';
    startX: number;
    startY: number;
    origRect: NormalizedRect;
  } | null>(null);
  const [trimStartSec, setTrimStartSec] = useState(0);
  const [trimEndSec, setTrimEndSec] = useState(0);
  const [trimStartText, setTrimStartText] = useState('00:00.0');
  const [trimEndText, setTrimEndText] = useState('00:00.0');
  const [trimTextError, setTrimTextError] = useState<string | null>(null);
  const [trimDrag, setTrimDrag] = useState<{
    mode: 'start' | 'end' | 'window';
    startClientX: number;
    origStart: number;
    origEnd: number;
  } | null>(null);
  const [isPreviewingTrim, setIsPreviewingTrim] = useState(false);
  const [cropEngine, setCropEngine] = useState<'ffmpeg-mp4' | 'browser-webm'>('ffmpeg-mp4');
  const [isExportingCrop, setIsExportingCrop] = useState(false);
  const [cropExportStatus, setCropExportStatus] = useState<string | null>(null);
  const [cropExportPct, setCropExportPct] = useState(0);
  const [cropExportStepIdx, setCropExportStepIdx] = useState(0);
  const [cropExportStartAt, setCropExportStartAt] = useState<number | undefined>(undefined);
  const [cropExportLogs, setCropExportLogs] = useState<AgentLogEntry[]>([]);
  const [cropExportError, setCropExportError] = useState<string | null>(null);
  const [exportedVideo, setExportedVideo] = useState<ExportedCroppedVideo | null>(null);
  const cropExportAnchorRef = useRef<number>(Date.now());

  const updateCropTelemetry = useCallback(
    (msg: string, pct: number, stepIdx: number, level: AgentLogEntry['level'] = 'info') => {
      setCropExportStatus(msg);
      setCropExportPct(pct);
      setCropExportStepIdx(stepIdx);
      const elapsed = Math.max(0, Date.now() - cropExportAnchorRef.current);
      setCropExportLogs((prev) => appendAgentLog(prev, msg, level, elapsed));
    },
    []
  );

  // Manage object URL for selected local video file
  useEffect(() => {
    if (!videoFile) {
      setVideoUrl(null);
      setIsPlaying(false);
      setCurrentTimeSec(0);
      setDurationSec(0);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setSubtitleTracks([]);
      setActiveTrackId(null);
      setCapturedFrames([]);
      setTrimMode(false);
      setCropMode(false);
      setAppliedCropRect(null);
      setExportedVideo((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return null;
      });
      return;
    }

    const nextUrl = URL.createObjectURL(videoFile);
    setVideoUrl(nextUrl);
    setIsPlaying(false);
    setCurrentTimeSec(0);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setTrimMode(false);
    setCropMode(false);
    setAppliedCropRect(null);
    setCropAspect('free');
    setCropRect({ x: 0.1, y: 0.1, width: 0.8, height: 0.8 });
    setTrimTextError(null);
    setSubtitleTracks([]);
    setActiveTrackId(null);
    setSubtitleError(null);
    setCapturedFrames([]);
    setCropExportError(null);
    setExportedVideo((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });

    // Silently probe embedded container subtitles only for small files (<= 4 MB)
    // so large uploads never hit proxy limits or stall trim/save requests.
    const controller = new AbortController();
    subtitleProbeAbortRef.current = controller;
    if (videoFile.size <= 4 * 1024 * 1024) {
      const form = new FormData();
      form.append('video', videoFile);
      void fetch('/api/video/subtitles', {
        method: 'POST',
        body: form,
        signal: controller.signal,
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((payload: { tracks?: Array<{ id: string; label: string; language: string; cues: SubtitleCue[] }> } | null) => {
          if (!payload?.tracks || payload.tracks.length === 0) return;
          const embedded: SubtitleTrack[] = payload.tracks.map((t) => ({
            id: t.id,
            label: `${t.label} (${t.language})`,
            language: t.language,
            source: 'embedded',
            cues: t.cues,
          }));
          setSubtitleTracks((prev) => [...prev, ...embedded]);
          setActiveTrackId((prev) => prev ?? embedded[0].id);
        })
        .catch(() => {
          // Embedded probe is best-effort
        });
    }

    return () => {
      controller.abort();
      if (subtitleProbeAbortRef.current === controller) {
        subtitleProbeAbortRef.current = null;
      }
      URL.revokeObjectURL(nextUrl);
    };
  }, [videoFile]);

  // Listen to browser fullscreen changes
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Sync playback speed & volume onto HTMLVideoElement
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackSpeed;
    }
  }, [playbackSpeed]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.volume = volume;
      videoRef.current.muted = isMuted;
    }
  }, [isMuted, volume]);

  const applyTrimBounds = useCallback(
    (nextStart: number, nextEnd: number) => {
      const safeDur = durationSec > 0.4 ? durationSec : Math.max(nextEnd, 0.4);
      const clamped = clampVideoTrimRange(nextStart, nextEnd, safeDur, 0.4);
      setTrimStartSec(clamped.startSec);
      setTrimEndSec(clamped.endSec);
      setTrimStartText(formatTrimTimeInput(clamped.startSec));
      setTrimEndText(formatTrimTimeInput(clamped.endSec));
      setTrimTextError(null);
      return clamped;
    },
    [durationSec]
  );

  const handleVideoLoadedMetadata = () => {
    const vid = videoRef.current;
    if (!vid) return;
    const dur = Number.isFinite(vid.duration) ? vid.duration : 0;
    setDurationSec(dur);
    const roundedDur = Number(dur.toFixed(2));
    setTrimStartSec(0);
    setTrimEndSec(roundedDur);
    setTrimStartText(formatTrimTimeInput(0));
    setTrimEndText(formatTrimTimeInput(roundedDur));
    if (vid.videoWidth && vid.videoHeight) {
      setVideoDims({ width: vid.videoWidth, height: vid.videoHeight });
    }

    // Also attach native TextTracks if the browser surfaced embedded tracks
    if (vid.textTracks && vid.textTracks.length > 0) {
      for (let i = 0; i < vid.textTracks.length; i++) {
        const track = vid.textTracks[i];
        track.mode = 'hidden';
        track.oncuechange = () => {
          const active = track.activeCues;
          if (!active || active.length === 0) {
            setNativeCueText('');
          } else {
            const lines: string[] = [];
            for (let j = 0; j < active.length; j++) {
              const cue = active[j] as VTTCue;
              if (cue && typeof cue.text === 'string') lines.push(cue.text);
            }
            setNativeCueText(lines.join('\n'));
          }
        };
      }
    }
  };

  const togglePlayPause = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      void vid.play().catch(() => {});
    } else {
      vid.pause();
      setIsPreviewingTrim(false);
    }
  }, []);

  const seekTo = useCallback(
    (nextSec: number) => {
      const vid = videoRef.current;
      if (!vid) return;
      const clamped = Math.max(0, Math.min(durationSec || vid.duration || 0, nextSec));
      vid.currentTime = clamped;
      setCurrentTimeSec(clamped);
    },
    [durationSec]
  );

  // Keyboard shortcuts when video is active and no editor/input is focused
  useEffect(() => {
    if (!videoUrl || editingFrameId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlayPause();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekTo((videoRef.current?.currentTime ?? 0) - 5);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekTo((videoRef.current?.currentTime ?? 0) + 5);
      } else if (e.key.toLowerCase() === 'm') {
        setIsMuted((m) => !m);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingFrameId, seekTo, togglePlayPause, videoUrl]);

  const handleTimeUpdate = () => {
    const vid = videoRef.current;
    if (!vid) return;
    const t = vid.currentTime;
    setCurrentTimeSec(t);

    if (isPreviewingTrim && t >= trimEndSec) {
      vid.pause();
      setIsPreviewingTrim(false);
    }
  };

  const handleZoomChange = (delta: number) => {
    setZoom((prev) => {
      const next = Math.max(1, Math.min(3, Number((prev + delta).toFixed(2))));
      if (next === 1) setPan({ x: 0, y: 0 });
      return next;
    });
  };

  const resetZoom = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const toggleFullscreen = () => {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else if (el.requestFullscreen) {
      void el.requestFullscreen().catch(() => {});
    }
  };

  const handleSubtitleUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setSubtitleError(null);
    try {
      const text = await file.text();
      const cues = parseSubtitleText(text);
      if (cues.length === 0) {
        setSubtitleError('No valid cues found in subtitle file. Supported formats: .srt and .vtt.');
        return;
      }
      const newTrack: SubtitleTrack = {
        id: `uploaded-${Date.now()}`,
        label: file.name,
        language: 'custom',
        source: 'uploaded',
        cues,
      };
      setSubtitleTracks((prev) => [...prev, newTrack]);
      setActiveTrackId(newTrack.id);
      setCaptionsEnabled(true);
    } catch {
      setSubtitleError('Could not read the subtitle file.');
    }
  };

  const activeTrack = useMemo(
    () => subtitleTracks.find((t) => t.id === activeTrackId) ?? null,
    [activeTrackId, subtitleTracks]
  );

  const activeCaptionText = useMemo(() => {
    if (!captionsEnabled) return '';
    if (activeTrack) {
      const matched = findActiveSubtitleCues(activeTrack.cues, currentTimeSec);
      if (matched.length > 0) {
        return matched.map((c) => c.text).join('\n');
      }
    }
    return nativeCueText;
  }, [activeTrack, captionsEnabled, currentTimeSec, nativeCueText]);

  const handleCaptureScreenshot = (openEditorImmediately = false) => {
    const vid = videoRef.current;
    if (!vid || !vid.videoWidth || !vid.videoHeight) return;

    if (!vid.paused && openEditorImmediately) {
      vid.pause();
    }

    const activeRect = !cropMode && appliedCropRect ? appliedCropRect : FULL_NORMALIZED_RECT;
    const px = isFullCropRect(activeRect)
      ? { x: 0, y: 0, width: vid.videoWidth, height: vid.videoHeight }
      : toPixelCropRect(activeRect, vid.videoWidth, vid.videoHeight, false);

    const canvas = document.createElement('canvas');
    canvas.width = px.width;
    canvas.height = px.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(vid, px.x, px.y, px.width, px.height, 0, 0, px.width, px.height);
    const dataUrl = canvas.toDataURL('image/png');
    const id = `cap-${Date.now()}-${Math.round(Math.random() * 1000)}`;
    const newFrame: CapturedFrameItem = {
      id,
      dataUrl,
      timestampSec: vid.currentTime,
      timestampFormatted: formatPreciseTime(vid.currentTime),
      width: px.width,
      height: px.height,
    };

    setCapturedFrames((prev) => [newFrame, ...prev]);
    if (openEditorImmediately) {
      setEditingFrameId(id);
    }
  };

  const handleSaveEditedFrame = (
    frameId: string,
    newDataUrl: string,
    width: number,
    height: number
  ) => {
    setCapturedFrames((prev) =>
      prev.map((item) =>
        item.id === frameId ? { ...item, dataUrl: newDataUrl, width, height } : item
      )
    );
  };

  const handleFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onSelectVideoFile(file);
  };

  const handleDropVideo = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onSelectVideoFile(file);
  };

  // Panning zoomed video stage when crop mode is OFF
  const handleStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (cropMode || zoom <= 1) return;
    setPanDrag({
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    });
  };

  const handleStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!panDrag) return;
    setPan({
      x: panDrag.origX + (e.clientX - panDrag.startX),
      y: panDrag.origY + (e.clientY - panDrag.startY),
    });
  };

  const handleStagePointerUp = () => {
    setPanDrag(null);
  };

  // Interactive crop box dragging over exact video frame container
  const getCropNormalizedPt = (e: ReactPointerEvent<HTMLElement>) => {
    const box = videoContainerRef.current;
    if (!box) return { x: 0.5, y: 0.5 };
    const rect = box.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height))),
    };
  };

  const handleCropPointerDown = (
    e: ReactPointerEvent<HTMLElement>,
    mode: 'move' | 'nw' | 'ne' | 'sw' | 'se'
  ) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getCropNormalizedPt(e);
    setCropDrag({
      mode,
      startX: pt.x,
      startY: pt.y,
      origRect: cropRect,
    });
  };

  const handleCropPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    if (!cropDrag) return;
    const pt = getCropNormalizedPt(e);
    const dx = pt.x - cropDrag.startX;
    const dy = pt.y - cropDrag.startY;
    const o = cropDrag.origRect;

    if (cropDrag.mode === 'move') {
      setCropRect(
        clampNormalizedRect({
          ...o,
          x: o.x + dx,
          y: o.y + dy,
        })
      );
      return;
    }

    let nextX = o.x;
    let nextY = o.y;
    let nextW = o.width;
    let nextH = o.height;

    if (cropDrag.mode === 'se') {
      nextW = Math.max(0.1, o.width + dx);
      nextH = Math.max(0.1, o.height + dy);
    } else if (cropDrag.mode === 'nw') {
      nextX = Math.min(o.x + o.width - 0.1, o.x + dx);
      nextY = Math.min(o.y + o.height - 0.1, o.y + dy);
      nextW = o.x + o.width - nextX;
      nextH = o.y + o.height - nextY;
    } else if (cropDrag.mode === 'ne') {
      nextY = Math.min(o.y + o.height - 0.1, o.y + dy);
      nextW = Math.max(0.1, o.width + dx);
      nextH = o.y + o.height - nextY;
    } else if (cropDrag.mode === 'sw') {
      nextX = Math.min(o.x + o.width - 0.1, o.x + dx);
      nextW = o.x + o.width - nextX;
      nextH = Math.max(0.1, o.height + dy);
    }

    setCropRect(
      clampNormalizedRect({ x: nextX, y: nextY, width: nextW, height: nextH })
    );
  };

  const handleCropPointerUp = () => {
    setCropDrag(null);
  };

  const activeCropRect: NormalizedRect = useMemo(() => {
    if (cropMode) return cropRect;
    if (appliedCropRect) return appliedCropRect;
    return FULL_NORMALIZED_RECT;
  }, [appliedCropRect, cropMode, cropRect]);

  const hasCropSelection = !isFullCropRect(activeCropRect);
  const hasTrimSelection =
    durationSec > 0.5 && (trimStartSec > 0.05 || trimEndSec < durationSec - 0.05);

  const cropPixelDims = useMemo(
    () => toPixelCropRect(activeCropRect, videoDims.width, videoDims.height, true),
    [activeCropRect, videoDims.height, videoDims.width]
  );

  // Visual Trim Timeline dragging handlers
  const handleTrimPointerDown = (
    e: ReactPointerEvent<HTMLElement>,
    mode: 'start' | 'end' | 'window'
  ) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setTrimDrag({
      mode,
      startClientX: e.clientX,
      origStart: trimStartSec,
      origEnd: trimEndSec,
    });
  };

  const handleTrimPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    if (!trimDrag || !trimBarRef.current || durationSec <= 0.4) return;
    const barRect = trimBarRef.current.getBoundingClientRect();
    const deltaSec = ((e.clientX - trimDrag.startClientX) / Math.max(1, barRect.width)) * durationSec;

    if (trimDrag.mode === 'start') {
      const clamped = applyTrimBounds(trimDrag.origStart + deltaSec, trimDrag.origEnd);
      seekTo(clamped.startSec);
    } else if (trimDrag.mode === 'end') {
      const clamped = applyTrimBounds(trimDrag.origStart, trimDrag.origEnd + deltaSec);
      seekTo(clamped.endSec);
    } else {
      const span = Math.max(0.4, trimDrag.origEnd - trimDrag.origStart);
      const nextStart = Math.max(0, Math.min(durationSec - span, trimDrag.origStart + deltaSec));
      applyTrimBounds(nextStart, nextStart + span);
    }
  };

  const handleTrimPointerUp = () => {
    setTrimDrag(null);
  };

  const handleCommitTrimText = (which: 'start' | 'end') => {
    const parsed = parseTrimTimeInput(which === 'start' ? trimStartText : trimEndText);
    if (parsed === null) {
      setTrimTextError('Enter time as MM:SS.s (e.g. 00:04.5) or seconds (e.g. 4.5).');
      return;
    }
    if (which === 'start') {
      const clamped = applyTrimBounds(parsed, trimEndSec);
      seekTo(clamped.startSec);
    } else {
      const clamped = applyTrimBounds(trimStartSec, parsed);
      seekTo(clamped.endSec);
    }
  };

  const exportCroppedClientWebm = async (
    trim: { startSec: number; endSec: number },
    px: { x: number; y: number; width: number; height: number }
  ): Promise<ExportedCroppedVideo> => {
    if (!videoUrl) {
      throw new Error('No video source loaded.');
    }

    const hiddenVid = document.createElement('video');
    hiddenVid.src = videoUrl;
    hiddenVid.muted = true;
    hiddenVid.playsInline = true;
    hiddenVid.preload = 'auto';

    await new Promise<void>((resolve, reject) => {
      if (hiddenVid.readyState >= 2) {
        resolve();
        return;
      }
      hiddenVid.oncanplay = () => resolve();
      hiddenVid.onerror = () => reject(new Error('Could not decode video for browser export.'));
    });

    const canvas = document.createElement('canvas');
    canvas.width = px.width;
    canvas.height = px.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');

    // Seek only when needed (setting currentTime = 0 when already 0 never fires seeked)
    if (Math.abs(hiddenVid.currentTime - trim.startSec) > 0.02) {
      await new Promise<void>((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        hiddenVid.onseeked = done;
        setTimeout(done, 1500);
        hiddenVid.currentTime = trim.startSec;
      });
    }

    try {
      await hiddenVid.play();
    } catch {
      // Continue timer-driven frame capture even if autoplay policy pauses hidden playback
    }

    // Paint initial frame, then use manual frame pushing (captureStream(0) + requestFrame)
    // so headless/offscreen canvases never miss MediaRecorder compositor ticks.
    ctx.drawImage(hiddenVid, px.x, px.y, px.width, px.height, 0, 0, px.width, px.height);

    const probeStream = canvas.captureStream(0);
    const probeTrack = probeStream.getVideoTracks()[0] as
      | (MediaStreamTrack & { requestFrame?: () => void })
      | undefined;
    const supportsRequestFrame = typeof probeTrack?.requestFrame === 'function';
    const stream = supportsRequestFrame ? probeStream : canvas.captureStream(30);
    if (!supportsRequestFrame) {
      probeStream.getTracks().forEach((t) => t.stop());
    }
    const videoTrack = stream.getVideoTracks()[0] as
      | (MediaStreamTrack & { requestFrame?: () => void })
      | undefined;

    const candidateMimes = [
      'video/webm;codecs=vp8',
      'video/webm;codecs=vp9',
      'video/webm',
    ];
    const mimeType = candidateMimes.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
    const recorder = new MediaRecorder(
      stream,
      mimeType ? { mimeType } : undefined
    );
    const chunks: Blob[] = [];
    let gotFirstCluster = false;
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
        if (ev.data.size > 10) gotFirstCluster = true;
      }
    };

    const finishedPromise = new Promise<Blob>((resolve, reject) => {
      recorder.onerror = () => reject(new Error('Browser video recorder encountered an encoding error.'));
      recorder.onstop = () => {
        resolve(new Blob(chunks, { type: mimeType || 'video/webm' }));
      };
    });

    recorder.start(200);

    const expectedDuration = Math.max(0.4, trim.endSec - trim.startSec);
    const startedAtMs = performance.now();

    await new Promise<void>((resolve) => {
      let finished = false;
      let frameCount = 0;
      let lastStatusUpdateMs = 0;

      const drawTick = () => {
        if (finished) return;
        ctx.drawImage(
          hiddenVid,
          px.x,
          px.y,
          px.width,
          px.height,
          0,
          0,
          px.width,
          px.height
        );
        if (supportsRequestFrame) {
          videoTrack?.requestFrame?.();
        }
        frameCount += 1;

        const nowMs = performance.now();
        const elapsedWallSec = (nowMs - startedAtMs) / 1000;
        const vidProgressSec = Math.max(0, hiddenVid.currentTime - trim.startSec);
        if (nowMs - lastStatusUpdateMs >= 150) {
          lastStatusUpdateMs = nowMs;
          const pct = Math.min(
            99,
            Math.max(5, Math.round((Math.max(vidProgressSec, elapsedWallSec) / expectedDuration) * 100))
          );
          updateCropTelemetry(
            gotFirstCluster || elapsedWallSec < expectedDuration
              ? `Rendering browser WebM clip (${pct}%)…`
              : 'Finalizing browser WebM clip…',
            Math.min(92, 20 + Math.round(pct * 0.72)),
            2
          );
        }

        const reachedEnd =
          hiddenVid.currentTime >= trim.endSec ||
          hiddenVid.ended ||
          elapsedWallSec >= expectedDuration + 1.5;

        if (reachedEnd && !hiddenVid.paused) {
          hiddenVid.pause();
        }

        const readyToStop =
          reachedEnd &&
          frameCount >= 2 &&
          (gotFirstCluster || elapsedWallSec >= Math.max(expectedDuration + 2.5, 4.0));

        if (readyToStop) {
          finished = true;
          clearInterval(intervalId);
          if (recorder.state !== 'inactive') {
            recorder.stop();
          }
          resolve();
        }
      };

      const intervalId = window.setInterval(drawTick, 33);
      drawTick();
    });

    const blob = await finishedPromise;
    stream.getTracks().forEach((t) => t.stop());
    hiddenVid.src = '';

    if (blob.size < 64) {
      throw new Error(
        'Browser WebM recorder produced an empty file. Switch to MP4 (FFmpeg) for guaranteed frame & audio export.'
      );
    }

    const url = URL.createObjectURL(blob);
    const filename = buildTrimExportFilename(videoFile?.name || 'video', {
      trimApplied: hasTrimSelection,
      cropApplied: hasCropSelection,
      width: px.width,
      height: px.height,
      ext: 'webm',
    });
    return {
      url,
      filename,
      width: px.width,
      height: px.height,
      durationSec: Number((trim.endSec - trim.startSec).toFixed(2)),
      fileSizeBytes: blob.size,
      engine: 'browser-webm',
    };
  };

  const fetchWithRetry = async (
    url: string,
    init: RequestInit,
    maxAttempts = 3
  ): Promise<Response> => {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const res = await fetch(url, init);
        if (res.status >= 500 && attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 400 * attempt));
          continue;
        }
        return res;
      } catch (err) {
        lastError = err;
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 400 * attempt));
          continue;
        }
      }
    }
    throw lastError instanceof Error ? lastError : new TypeError('Failed to fetch');
  };

  const parseErrorMessage = async (res: Response, fallback: string): Promise<Error> => {
    const text = await res.text().catch(() => '');
    let errMessage = fallback;
    try {
      const parsed = JSON.parse(text) as { error?: string | { message?: string } };
      if (typeof parsed.error === 'string' && parsed.error) {
        errMessage = parsed.error;
      } else if (parsed.error && typeof parsed.error === 'object' && parsed.error.message) {
        errMessage = parsed.error.message;
      }
    } catch {
      if (res.status === 413) {
        errMessage = 'Upload payload exceeded proxy request limit.';
      }
    }
    return new HttpStatusError(res.status, errMessage);
  };

  const triggerBrowserDownload = (url: string, filename: string) => {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    window.setTimeout(() => {
      link.remove();
    }, 1000);
  };

  const uploadInChunksForCropJob = async (
    file: File,
    rect: NormalizedRect,
    trim: { startSec: number; endSec: number }
  ): Promise<string> => {
    const initRes = await fetchWithRetry('/api/extract/upload/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: file.name, totalSize: file.size }),
    });
    if (!initRes.ok) {
      throw await parseErrorMessage(initRes, 'Could not initialize chunked video upload.');
    }
    const { uploadId } = (await initRes.json()) as { uploadId: string };

    const chunkSize = 2 * 1024 * 1024;
    const totalChunks = Math.ceil(file.size / chunkSize);
    for (let i = 0; i < totalChunks; i++) {
      updateCropTelemetry(
        `Uploading video chunk ${i + 1}/${totalChunks}…`,
        Math.min(42, Math.round(((i + 1) / totalChunks) * 40)),
        0
      );
      const slice = file.slice(i * chunkSize, Math.min(file.size, (i + 1) * chunkSize));
      const chunkRes = await fetchWithRetry(
        `/api/extract/upload/${uploadId}/chunk?index=${i}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: slice,
        }
      );
      if (!chunkRes.ok) {
        throw await parseErrorMessage(chunkRes, `Upload failed at chunk ${i + 1}.`);
      }
    }

    updateCropTelemetry('Trimming & encoding MP4 with FFmpeg…', 48, 1);
    const startRes = await fetchWithRetry(`/api/video/crop/jobs/chunked/${uploadId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cropX: rect.x,
        cropY: rect.y,
        cropW: rect.width,
        cropH: rect.height,
        startSec: trim.startSec,
        endSec: trim.endSec,
      }),
    });
    if (!startRes.ok) {
      throw await parseErrorMessage(startRes, 'Could not start trim & crop job.');
    }
    const { cropJobId } = (await startRes.json()) as { cropJobId: string };
    return cropJobId;
  };

  const exportCroppedServerMp4 = async (
    file: File,
    rect: NormalizedRect,
    trim: { startSec: number; endSec: number },
    pxToExport: { x: number; y: number; width: number; height: number },
    effectiveDurationSec: number
  ): Promise<ExportedCroppedVideo> => {
    let cropJobId: string;

    if (file.size > 2 * 1024 * 1024) {
      cropJobId = await uploadInChunksForCropJob(file, rect, trim);
    } else {
      updateCropTelemetry('Uploading clip & dispatching FFmpeg render…', 28, 0);
      const form = new FormData();
      form.append('video', file);
      form.append('cropX', String(rect.x));
      form.append('cropY', String(rect.y));
      form.append('cropW', String(rect.width));
      form.append('cropH', String(rect.height));
      form.append('startSec', String(trim.startSec));
      form.append('endSec', String(trim.endSec));

      const startRes = await fetchWithRetry('/api/video/crop/jobs/start', {
        method: 'POST',
        body: form,
      });
      if (!startRes.ok) {
        throw await parseErrorMessage(startRes, 'Could not start trim & crop job.');
      }
      const payload = (await startRes.json()) as { cropJobId: string };
      cropJobId = payload.cropJobId;
    }

    // Poll async job status (never holds a single HTTP request open across proxy timeouts)
    let jobResult: {
      status: 'processing' | 'ready' | 'failed';
      width?: number;
      height?: number;
      durationSec?: number;
      filename?: string;
      error?: string;
    } | null = null;

    let consecutivePollErrors = 0;
    const deadlineMs = Date.now() + 180000;
    updateCropTelemetry('FFmpeg applying trim range & crop geometry…', 62, 1);
    while (Date.now() < deadlineMs) {
      await new Promise((r) => setTimeout(r, 400));
      try {
        const statusRes = await fetch(`/api/video/crop/jobs/${cropJobId}`);
        if (!statusRes.ok) {
          if (statusRes.status >= 500 && consecutivePollErrors < 4) {
            consecutivePollErrors++;
            continue;
          }
          throw await parseErrorMessage(statusRes, `Export status failed (${statusRes.status}).`);
        }
        consecutivePollErrors = 0;
        const statusData = (await statusRes.json()) as {
          status: 'processing' | 'ready' | 'failed';
          width?: number;
          height?: number;
          durationSec?: number;
          filename?: string;
          error?: string;
        };
        if (statusData.status === 'failed') {
          throw new Error(statusData.error || 'Unable to trim or crop video with FFmpeg.');
        }
        if (statusData.status === 'ready') {
          jobResult = statusData;
          updateCropTelemetry('✓ Encoded MP4 clip ready for download', 86, 2, 'done');
          break;
        }
      } catch (pollErr) {
        if (pollErr instanceof HttpStatusError && pollErr.status < 500) {
          throw pollErr;
        }
        consecutivePollErrors++;
        if (consecutivePollErrors >= 5) {
          throw pollErr;
        }
      }
    }

    if (!jobResult) {
      throw new HttpStatusError(504, 'Video trim export timed out while encoding.');
    }

    updateCropTelemetry('Downloading saved clip to browser…', 94, 3);
    const fileRes = await fetchWithRetry(`/api/video/crop/jobs/${cropJobId}/file`, {
      method: 'GET',
    });
    if (!fileRes.ok) {
      throw await parseErrorMessage(fileRes, `Download failed (${fileRes.status}).`);
    }

    const blob = await fileRes.blob();
    if (blob.size < 64) {
      throw new Error('Export returned an empty video file.');
    }

    const url = URL.createObjectURL(blob);
    const w = Number(fileRes.headers.get('X-Cropped-Width')) || jobResult.width || pxToExport.width;
    const h = Number(fileRes.headers.get('X-Cropped-Height')) || jobResult.height || pxToExport.height;
    const dur =
      Number(fileRes.headers.get('X-Cropped-Duration')) ||
      jobResult.durationSec ||
      Number((trim.endSec - trim.startSec).toFixed(2));
    const cropApplied = !isFullCropRect(rect);
    const trimApplied =
      effectiveDurationSec > 0.5 &&
      (trim.startSec > 0.05 || trim.endSec < effectiveDurationSec - 0.05);
    const filename = buildTrimExportFilename(file.name, {
      trimApplied,
      cropApplied,
      width: w,
      height: h,
      ext: 'mp4',
    });

    return {
      url,
      filename,
      width: w,
      height: h,
      durationSec: dur,
      fileSizeBytes: blob.size,
      engine: 'ffmpeg-mp4',
    };
  };

  const handleExportCroppedVideo = async () => {
    if (!videoFile || isExportingCrop) return;
    const started = Date.now();
    cropExportAnchorRef.current = started;
    setCropExportStartAt(started);
    setCropExportLogs(appendAgentLog([], 'Initializing video trim & crop pipeline…', 'info', 0));
    setCropExportPct(8);
    setCropExportStepIdx(0);
    setCropExportError(null);
    setIsExportingCrop(true);

    // Abort any background subtitle probe so uploads have full connection capacity
    subtitleProbeAbortRef.current?.abort();

    const vidDur =
      durationSec > 0.4
        ? durationSec
        : Number.isFinite(videoRef.current?.duration) && (videoRef.current?.duration ?? 0) > 0.4
          ? videoRef.current!.duration
          : 1;
    const trim = clampVideoTrimRange(trimStartSec, trimEndSec, vidDur, 0.4);
    const rectToExport = activeCropRect;
    const pxToExport = toPixelCropRect(rectToExport, videoDims.width, videoDims.height, true);

    try {
      let nextExport: ExportedCroppedVideo;

      if (cropEngine === 'browser-webm') {
        updateCropTelemetry('Preparing browser-side Canvas & WebM export…', 18, 1);
        nextExport = await exportCroppedClientWebm(trim, pxToExport);
      } else {
        try {
          nextExport = await exportCroppedServerMp4(
            videoFile,
            rectToExport,
            trim,
            pxToExport,
            vidDur
          );
        } catch (serverErr) {
          // If server/network failed (e.g. Failed to fetch, offline proxy, 502/504),
          // fall back seamlessly to pure browser-side trimmed/cropped export so save succeeds.
          if (!isRecoverableFetchFailure(serverErr)) {
            throw serverErr;
          }
          updateCropTelemetry(
            'Server unavailable — saving trimmed clip directly in browser (WebM)…',
            24,
            1,
            'warn'
          );
          nextExport = await exportCroppedClientWebm(trim, pxToExport);
        }
      }

      setExportedVideo((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return nextExport;
      });
      setCropExportStatus(null);
      triggerBrowserDownload(nextExport.url, nextExport.filename);
    } catch (err) {
      setCropExportError(
        err instanceof Error ? err.message : 'Unable to save or export video.'
      );
      setCropExportStatus(null);
    } finally {
      setIsExportingCrop(false);
    }
  };

  const cropRuntimeSteps = useMemo<AgentStepItem[]>(() => {
    const stepLabels = [
      { id: 'prep', label: 'Prepare Range & Source', detail: 'Validating trim & crop box' },
      { id: 'render', label: 'Apply Trim & Crop Matrix', detail: `${cropPixelDims.width}×${cropPixelDims.height} px` },
      { id: 'encode', label: 'Encode Output Video', detail: cropEngine === 'ffmpeg-mp4' ? 'H.264 MP4 container' : 'Browser WebM VP8/9' },
      { id: 'save', label: 'Package & Download Clip', detail: 'Original player remains intact' },
    ];
    return stepLabels.map((s, idx) => ({
      ...s,
      status:
        idx < cropExportStepIdx
          ? 'done'
          : idx === cropExportStepIdx
            ? 'active'
            : 'remaining',
    }));
  }, [cropEngine, cropExportStepIdx, cropPixelDims.height, cropPixelDims.width]);

  const editingFrame = useMemo(
    () => capturedFrames.find((f) => f.id === editingFrameId) ?? null,
    [capturedFrames, editingFrameId]
  );

  return (
    <section id="player-studio" className="space-y-6">
      <input
        ref={fileInputRef}
        id="player-video-upload-input"
        type="file"
        accept="video/mp4,video/quicktime,video/webm,video/x-matroska,video/*"
        onChange={handleFileInput}
        className="hidden"
      />
      <input
        ref={subtitleInputRef}
        id="player-subtitle-upload-input"
        type="file"
        accept=".vtt,.srt,text/vtt,application/x-subrip"
        onChange={(e) => void handleSubtitleUpload(e)}
        className="hidden"
      />

      {!videoUrl ? (
        /* Instant Local Video Dropzone */
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingFile(true);
          }}
          onDragLeave={() => setIsDraggingFile(false)}
          onDrop={handleDropVideo}
          className={`rounded-2xl border-2 border-dashed bg-white dark:bg-slate-900 p-8 sm:p-12 text-center transition-colors ${
            isDraggingFile
              ? 'border-blue-600 bg-blue-50/40 dark:bg-blue-950/30'
              : 'border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600'
          }`}
        >
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-950 dark:bg-blue-600 text-white">
            <Film className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-xl font-bold tracking-tight text-slate-950 dark:text-white">
            Upload a video to play, annotate frames, and crop
          </h2>
          <p className="mx-auto mt-2 max-w-xl text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Your video loads instantaneously in the browser—scrub frame-by-frame, zoom and pan up to 3x, display SRT/VTT captions, capture and edit screenshots with built-in drawing tools, or crop and trim clips without leaving the page.
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-blue-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 active:scale-[0.98] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              Choose Video File
            </button>
          </div>
          <p className="mt-3 font-mono text-xs text-slate-500 dark:text-slate-400">
            MP4 · WebM · MOV · MKV · Client-side HTML5 playback + Canvas &amp; FFmpeg export
          </p>
        </div>
      ) : (
        /* Unified Interactive Video Player & Editor Workspace */
        <div className="space-y-6">
          <div className="overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            {/* Top Context Header inside Player Card */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-4 py-3 sm:px-6">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
                <span className="font-semibold text-sm text-slate-950 dark:text-white truncate max-w-xs sm:max-w-md">
                  {videoFile?.name}
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                  ·
                </span>
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {videoDims.width}×{videoDims.height}
                </span>
                {videoFile && (
                  <>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                      ·
                    </span>
                    <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {formatBytes(videoFile.size)}
                    </span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  Replace Video
                </button>
                {onRunSceneExtraction && (
                  <button
                    type="button"
                    onClick={onRunSceneExtraction}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-slate-950 dark:bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-blue-500 whitespace-nowrap"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-blue-400 dark:text-blue-100" aria-hidden="true" />
                    Auto-Extract Scenes
                  </button>
                )}
              </div>
            </div>

            {/* Dark Cinema Stage (Fullscreen target so captions & zoom persist in fullscreen) */}
            <div
              ref={stageRef}
              onPointerDown={handleStagePointerDown}
              onPointerMove={handleStagePointerMove}
              onPointerUp={handleStagePointerUp}
              className={`relative flex items-center justify-center overflow-hidden bg-[#0B1120] select-none ${
                isFullscreen ? 'h-screen w-screen' : 'h-[230px] sm:h-[380px] lg:h-[440px]'
              } ${zoom > 1 && !cropMode ? 'cursor-grab active:cursor-grabbing' : ''}`}
            >
              {/* Zoom & Pan Container */}
              <div
                className="flex h-full w-full items-center justify-center p-2 transition-transform duration-75 will-change-transform"
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                  transformOrigin: 'center center',
                }}
              >
                {/* Exact Video Aspect Container (renders live applied crop or full video for 1:1 crop coords) */}
                <div
                  className="relative flex h-full w-full items-center justify-center"
                  style={{ containerType: 'size' }}
                >
                  {(() => {
                    const previewCropped = !cropMode && appliedCropRect && !isFullCropRect(appliedCropRect);
                    const stageAspectW = previewCropped
                      ? appliedCropRect.width * videoDims.width
                      : videoDims.width;
                    const stageAspectH = previewCropped
                      ? appliedCropRect.height * videoDims.height
                      : videoDims.height;
                    const aspectRatioVal = stageAspectW / Math.max(1, stageAspectH);

                    return (
                      <div
                        ref={videoContainerRef}
                        data-testid={previewCropped ? 'live-cropped-video-view' : 'live-full-video-view'}
                        className="relative flex max-h-full max-w-full items-center justify-center overflow-hidden rounded-sm bg-black"
                        style={
                          previewCropped
                            ? {
                                width: `min(100cqw, calc(100cqh * ${aspectRatioVal}))`,
                                height: `min(100cqh, calc(100cqw / ${aspectRatioVal}))`,
                              }
                            : { aspectRatio: `${stageAspectW} / ${stageAspectH}` }
                        }
                      >
                      <video
                        ref={videoRef}
                        src={videoUrl}
                        playsInline
                        onLoadedMetadata={handleVideoLoadedMetadata}
                        onTimeUpdate={handleTimeUpdate}
                        onPlay={() => setIsPlaying(true)}
                        onPause={() => setIsPlaying(false)}
                        onEnded={() => {
                          setIsPlaying(false);
                          setIsPreviewingTrim(false);
                        }}
                        onClick={() => {
                          if (!cropMode && zoom === 1) togglePlayPause();
                        }}
                        style={
                          previewCropped
                            ? {
                                position: 'absolute',
                                width: `${100 / appliedCropRect.width}%`,
                                height: `${100 / appliedCropRect.height}%`,
                                left: `-${(appliedCropRect.x / appliedCropRect.width) * 100}%`,
                                top: `-${(appliedCropRect.y / appliedCropRect.height) * 100}%`,
                                maxWidth: 'none',
                                maxHeight: 'none',
                              }
                            : undefined
                        }
                        className={
                          previewCropped
                            ? 'block object-fill'
                            : 'block h-full w-full bg-black object-contain'
                        }
                      />

                  {/* Visual Video Crop Overlay directly on Video Surface */}
                  {cropMode && (
                    <div
                      data-testid="video-crop-overlay"
                      onPointerMove={handleCropPointerMove}
                      onPointerUp={handleCropPointerUp}
                      className="absolute inset-0 overflow-hidden"
                    >
                      <div
                        data-testid="video-crop-box"
                        onPointerDown={(e) => handleCropPointerDown(e, 'move')}
                        className="absolute cursor-move border-2 border-blue-400"
                        style={{
                          left: `${cropRect.x * 100}%`,
                          top: `${cropRect.y * 100}%`,
                          width: `${cropRect.width * 100}%`,
                          height: `${cropRect.height * 100}%`,
                          boxShadow: '0 0 0 9999px rgba(8, 12, 22, 0.64)',
                        }}
                      >
                        {/* Rule-of-thirds guides */}
                        <div className="pointer-events-none absolute inset-x-0 top-1/3 h-px bg-white/25" />
                        <div className="pointer-events-none absolute inset-x-0 top-2/3 h-px bg-white/25" />
                        <div className="pointer-events-none absolute inset-y-0 left-1/3 w-px bg-white/25" />
                        <div className="pointer-events-none absolute inset-y-0 left-2/3 w-px bg-white/25" />

                        {/* Pixel Dimension Readout */}
                        <span className="pointer-events-none absolute left-2 top-2 rounded bg-slate-950/90 px-2 py-0.5 font-mono text-[11px] font-semibold text-white tabular-nums">
                          {cropPixelDims.width}×{cropPixelDims.height}
                        </span>

                        {/* Corner Resize Handles */}
                        <div
                          onPointerDown={(e) => handleCropPointerDown(e, 'nw')}
                          className="absolute -left-2 -top-2 h-4 w-4 cursor-nwse-resize rounded-sm border border-slate-900 bg-white"
                        />
                        <div
                          onPointerDown={(e) => handleCropPointerDown(e, 'ne')}
                          className="absolute -right-2 -top-2 h-4 w-4 cursor-nesw-resize rounded-sm border border-slate-900 bg-white"
                        />
                        <div
                          onPointerDown={(e) => handleCropPointerDown(e, 'sw')}
                          className="absolute -left-2 -bottom-2 h-4 w-4 cursor-nesw-resize rounded-sm border border-slate-900 bg-white"
                        />
                        <div
                          onPointerDown={(e) => handleCropPointerDown(e, 'se')}
                          className="absolute -right-2 -bottom-2 h-4 w-4 cursor-nwse-resize rounded-sm border border-slate-900 bg-white"
                        />
                      </div>
                    </div>
                  )}
                    </div>
                  );
                })()}
                </div>
              </div>

              {/* Live Subtitle / Caption Overlay */}
              {captionsEnabled && activeCaptionText && (
                <div
                  data-testid="live-subtitle-overlay"
                  className="pointer-events-none absolute inset-x-4 bottom-5 flex justify-center"
                >
                  <p className="max-w-2xl whitespace-pre-line rounded-lg bg-slate-950/88 px-4 py-2 text-center text-sm sm:text-base font-medium leading-snug text-white shadow-lg">
                    {activeCaptionText}
                  </p>
                </div>
              )}

              {/* Fullscreen quick controls bar */}
              {isFullscreen && (
                <div className="absolute top-3 right-3 flex items-center gap-2 rounded-xl bg-slate-950/85 px-3 py-1.5 text-white backdrop-blur">
                  <button
                    type="button"
                    onClick={togglePlayPause}
                    aria-label={isPlaying ? 'Pause' : 'Play'}
                    className="p-1.5 hover:text-blue-400"
                  >
                    {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    aria-label="Exit fullscreen"
                    className="p-1.5 hover:text-blue-400"
                  >
                    <Minimize className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>

            {/* Unified Playback & Editing Control Deck */}
            <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:px-6 space-y-3.5">
              {/* Scrubber Bar */}
              <div className="flex items-center gap-3">
                <span className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-200 tabular-nums w-16 shrink-0">
                  {formatPreciseTime(currentTimeSec)}
                </span>
                <div className="relative flex-1 flex items-center">
                  {cropMode && durationSec > 0 && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute h-2 rounded-full bg-blue-500/35"
                      style={{
                        left: `${(trimStartSec / durationSec) * 100}%`,
                        width: `${Math.max(1, ((trimEndSec - trimStartSec) / durationSec) * 100)}%`,
                      }}
                    />
                  )}
                  <input
                    aria-label="Seek video timeline"
                    type="range"
                    min={0}
                    max={Math.max(0.1, durationSec)}
                    step={0.05}
                    value={Math.min(currentTimeSec, durationSec || 0.1)}
                    onChange={(e) => seekTo(Number.parseFloat(e.target.value))}
                    className="relative z-10 w-full accent-blue-600 cursor-pointer"
                  />
                </div>
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums w-16 text-right shrink-0">
                  {formatPreciseTime(durationSec)}
                </span>
              </div>

              {/* Action Controls Row */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                {/* Transport & Volume */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={togglePlayPause}
                    aria-label={isPlaying ? 'Pause video' : 'Play video'}
                    className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl bg-slate-950 dark:bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-blue-500 whitespace-nowrap"
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="h-4 w-4 mr-1.5" aria-hidden="true" />
                        Pause
                      </>
                    ) : (
                      <>
                        <Play className="h-4 w-4 mr-1.5" aria-hidden="true" />
                        Play
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => seekTo(currentTimeSec - 1 / 30)}
                    aria-label="Previous frame"
                    title="Step back 1 frame"
                    className="flex min-h-[40px] min-w-[36px] items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <StepBack className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => seekTo(currentTimeSec + 1 / 30)}
                    aria-label="Next frame"
                    title="Step forward 1 frame"
                    className="flex min-h-[40px] min-w-[36px] items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <StepForward className="h-4 w-4" aria-hidden="true" />
                  </button>

                  <div className="ml-0.5 flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-2 min-h-[40px]">
                    <button
                      type="button"
                      onClick={() => setIsMuted((m) => !m)}
                      aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                      className="text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white"
                    >
                      {isMuted || volume === 0 ? (
                        <VolumeX className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Volume2 className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                    <input
                      aria-label="Audio volume"
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={isMuted ? 0 : volume}
                      onChange={(e) => {
                        const next = Number.parseFloat(e.target.value);
                        setVolume(next);
                        setIsMuted(next === 0);
                      }}
                      className="w-14 accent-blue-600 cursor-pointer"
                    />
                  </div>
                </div>

                {/* Speed, Zoom, Subtitles, Fullscreen */}
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="player-speed-select" className="sr-only">
                    Playback speed
                  </label>
                  <select
                    id="player-speed-select"
                    aria-label="Playback speed"
                    value={playbackSpeed}
                    onChange={(e) => setPlaybackSpeed(Number.parseFloat(e.target.value))}
                    className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 font-mono text-xs font-semibold text-slate-800 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                  >
                    {SPEED_OPTIONS.map((spd) => (
                      <option key={spd} value={spd}>
                        {spd}x
                      </option>
                    ))}
                  </select>

                  {/* Zoom Controls */}
                  <div className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-0.5">
                    <button
                      type="button"
                      aria-label="Zoom out"
                      disabled={zoom <= 1}
                      onClick={() => handleZoomChange(-0.25)}
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-35"
                    >
                      <ZoomOut className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={resetZoom}
                      title="Reset zoom to 100%"
                      className="min-w-[48px] px-1.5 font-mono text-xs font-semibold text-slate-800 dark:text-slate-100 tabular-nums hover:text-blue-600 dark:hover:text-blue-400"
                    >
                      {Math.round(zoom * 100)}%
                    </button>
                    <button
                      type="button"
                      aria-label="Zoom in"
                      disabled={zoom >= 3}
                      onClick={() => handleZoomChange(0.25)}
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-35"
                    >
                      <ZoomIn className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  {/* Captions / Subtitles */}
                  <div className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-0.5">
                    <button
                      type="button"
                      aria-pressed={captionsEnabled}
                      onClick={() => setCaptionsEnabled((v) => !v)}
                      className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                        captionsEnabled && (subtitleTracks.length > 0 || nativeCueText)
                          ? 'bg-slate-950 dark:bg-blue-600 text-white'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      <Captions className="h-4 w-4" aria-hidden="true" />
                      CC
                    </button>
                    <button
                      type="button"
                      onClick={() => subtitleInputRef.current?.click()}
                      className="h-9 rounded-lg px-2.5 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 whitespace-nowrap"
                    >
                      + Subtitle (.srt/.vtt)
                    </button>
                  </div>

                  {subtitleTracks.length > 0 && (
                    <select
                      aria-label="Active subtitle track"
                      value={activeTrackId ?? ''}
                      onChange={(e) => {
                        setActiveTrackId(e.target.value);
                        setCaptionsEnabled(true);
                      }}
                      className="min-h-[40px] max-w-[128px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 text-xs font-medium text-slate-800 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                    >
                      {subtitleTracks.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  )}

                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                    className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {isFullscreen ? (
                      <Minimize className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Maximize className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>

                {/* Primary Screenshot, Trim & Crop Triggers */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCaptureScreenshot(false)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                  >
                    <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                    Capture Screenshot
                  </button>
                  <button
                    type="button"
                    aria-pressed={trimMode}
                    onClick={() => setTrimMode((v) => !v)}
                    className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
                      trimMode || hasTrimSelection
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700'
                    }`}
                  >
                    <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
                    {trimMode ? 'Hide Trim' : 'Trim'}
                  </button>
                  <button
                    type="button"
                    aria-pressed={cropMode}
                    onClick={() => {
                      setCropMode((prev) => {
                        const next = !prev;
                        if (next && appliedCropRect) {
                          setCropRect(appliedCropRect);
                        }
                        return next;
                      });
                    }}
                    className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
                      cropMode || (appliedCropRect && !isFullCropRect(appliedCropRect))
                        ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700'
                    }`}
                  >
                    <Crop className="h-3.5 w-3.5" aria-hidden="true" />
                    {cropMode ? 'Hide Crop' : 'Crop'}
                  </button>
                </div>
              </div>

              {subtitleError && (
                <p className="text-xs font-medium text-red-700 dark:text-red-400" role="alert">
                  {subtitleError}
                </p>
              )}
            </div>
          </div>

          {/* Applied Crop Active Banner when Crop editor overlay is closed */}
          {!cropMode && appliedCropRect && !isFullCropRect(appliedCropRect) && (
            <div
              data-testid="applied-crop-banner"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/50 dark:bg-blue-950/30 px-4 py-2.5 text-xs"
            >
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                Crop Applied: {cropPixelDims.width}×{cropPixelDims.height} px (at {cropPixelDims.x},{' '}
                {cropPixelDims.y})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCropRect(appliedCropRect);
                    setCropMode(true);
                  }}
                  className="min-h-[32px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  Edit Crop
                </button>
                <button
                  type="button"
                  onClick={() => setAppliedCropRect(null)}
                  className="min-h-[32px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 font-semibold text-slate-600 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400"
                >
                  Clear Crop
                </button>
              </div>
            </div>
          )}

          {/* Dedicated Trim Panel: Interactive Dual-Handle Timeline + Start/End Inputs + Preview */}
          {trimMode && (
            <section
              data-testid="video-trim-panel"
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-mono text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                    Trim Range
                  </p>
                  <h3 className="mt-0.5 text-base font-bold text-slate-950 dark:text-white">
                    Select the start and end portion of the video to keep
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const vid = videoRef.current;
                      if (!vid) return;
                      if (isPreviewingTrim) {
                        vid.pause();
                        setIsPreviewingTrim(false);
                        return;
                      }
                      vid.currentTime = trimStartSec;
                      setCurrentTimeSec(trimStartSec);
                      setIsPreviewingTrim(true);
                      void vid.play().catch(() => {});
                    }}
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold whitespace-nowrap ${
                      isPreviewingTrim
                        ? 'bg-slate-950 dark:bg-blue-600 text-white'
                        : 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700'
                    }`}
                  >
                    {isPreviewingTrim ? (
                      <>
                        <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                        Stop Preview
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        Preview Trim
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => applyTrimBounds(0, durationSec || 0.4)}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Reset Trim
                  </button>
                </div>
              </div>

              {/* Interactive Draggable Trim Range Timeline */}
              {durationSec > 0 && (
                <div className="space-y-2">
                  <div
                    ref={trimBarRef}
                    data-testid="trim-timeline-bar"
                    onPointerMove={handleTrimPointerMove}
                    onPointerUp={handleTrimPointerUp}
                    className="relative h-11 w-full select-none rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 overflow-hidden touch-none"
                  >
                    {/* Dimmed trimmed-out left region */}
                    <div
                      aria-hidden="true"
                      className="absolute inset-y-0 left-0 bg-slate-900/15 dark:bg-slate-950/60"
                      style={{ width: `${(trimStartSec / durationSec) * 100}%` }}
                    />
                    {/* Dimmed trimmed-out right region */}
                    <div
                      aria-hidden="true"
                      className="absolute inset-y-0 right-0 bg-slate-900/15 dark:bg-slate-950/60"
                      style={{ width: `${Math.max(0, 100 - (trimEndSec / durationSec) * 100)}%` }}
                    />

                    {/* Draggable Kept Window */}
                    <div
                      onPointerDown={(e) => handleTrimPointerDown(e, 'window')}
                      title="Drag to shift trim window"
                      className="absolute inset-y-0 cursor-grab active:cursor-grabbing border-y-2 border-blue-600 bg-blue-600/15"
                      style={{
                        left: `${(trimStartSec / durationSec) * 100}%`,
                        width: `${Math.max(1, ((trimEndSec - trimStartSec) / durationSec) * 100)}%`,
                      }}
                    />

                    {/* Start Handle */}
                    <div
                      role="slider"
                      tabIndex={0}
                      aria-label="Trim start handle"
                      aria-valuemin={0}
                      aria-valuemax={Math.max(0, Number((trimEndSec - 0.4).toFixed(2)))}
                      aria-valuenow={trimStartSec}
                      onPointerDown={(e) => handleTrimPointerDown(e, 'start')}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowLeft') applyTrimBounds(trimStartSec - 0.2, trimEndSec);
                        if (e.key === 'ArrowRight') applyTrimBounds(trimStartSec + 0.2, trimEndSec);
                      }}
                      className="absolute inset-y-0 z-10 w-3.5 -translate-x-1/2 cursor-ew-resize rounded bg-blue-600 shadow flex items-center justify-center"
                      style={{ left: `${(trimStartSec / durationSec) * 100}%` }}
                    >
                      <span className="h-4 w-0.5 rounded-full bg-white" />
                    </div>

                    {/* End Handle */}
                    <div
                      role="slider"
                      tabIndex={0}
                      aria-label="Trim end handle"
                      aria-valuemin={Math.min(durationSec, Number((trimStartSec + 0.4).toFixed(2)))}
                      aria-valuemax={durationSec}
                      aria-valuenow={trimEndSec}
                      onPointerDown={(e) => handleTrimPointerDown(e, 'end')}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowLeft') applyTrimBounds(trimStartSec, trimEndSec - 0.2);
                        if (e.key === 'ArrowRight') applyTrimBounds(trimStartSec, trimEndSec + 0.2);
                      }}
                      className="absolute inset-y-0 z-10 w-3.5 -translate-x-1/2 cursor-ew-resize rounded bg-blue-600 shadow flex items-center justify-center"
                      style={{ left: `${(trimEndSec / durationSec) * 100}%` }}
                    >
                      <span className="h-4 w-0.5 rounded-full bg-white" />
                    </div>

                    {/* Playhead Needle */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 z-20 w-0.5 bg-slate-950 dark:bg-white"
                      style={{ left: `${Math.min(100, (currentTimeSec / durationSec) * 100)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                    <span>Keep: {formatPreciseTime(trimStartSec)} – {formatPreciseTime(trimEndSec)}</span>
                    <span>Selected Duration: {(trimEndSec - trimStartSec).toFixed(1)}s</span>
                  </div>
                </div>
              )}

              {/* Clear Start & End Inputs + Playhead Snap */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <label htmlFor="trim-start-input" className="font-semibold text-slate-800 dark:text-slate-100">
                      Start Time
                    </label>
                    <button
                      type="button"
                      onClick={() => applyTrimBounds(currentTimeSec, trimEndSec)}
                      className="font-semibold text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
                    >
                      Set to Playhead
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      id="trim-start-input"
                      type="text"
                      value={trimStartText}
                      onChange={(e) => setTrimStartText(e.target.value)}
                      onBlur={() => handleCommitTrimText('start')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleCommitTrimText('start');
                      }}
                      aria-label="Trim start timestamp"
                      className="w-28 min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 font-mono text-xs tabular-nums text-slate-950 dark:text-white focus:border-blue-600 focus:outline-none"
                    />
                    <input
                      id="trim-start-range"
                      aria-label="Trim start slider"
                      type="range"
                      min={0}
                      max={Math.max(0.4, durationSec - 0.4)}
                      step={0.1}
                      value={trimStartSec}
                      onChange={(e) => {
                        const clamped = applyTrimBounds(
                          Number.parseFloat(e.target.value),
                          trimEndSec
                        );
                        seekTo(clamped.startSec);
                      }}
                      className="flex-1 accent-blue-600"
                    />
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <label htmlFor="trim-end-input" className="font-semibold text-slate-800 dark:text-slate-100">
                      End Time
                    </label>
                    <button
                      type="button"
                      onClick={() => applyTrimBounds(trimStartSec, currentTimeSec)}
                      className="font-semibold text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
                    >
                      Set to Playhead
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      id="trim-end-input"
                      type="text"
                      value={trimEndText}
                      onChange={(e) => setTrimEndText(e.target.value)}
                      onBlur={() => handleCommitTrimText('end')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleCommitTrimText('end');
                      }}
                      aria-label="Trim end timestamp"
                      className="w-28 min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 font-mono text-xs tabular-nums text-slate-950 dark:text-white focus:border-blue-600 focus:outline-none"
                    />
                    <input
                      id="trim-end-range"
                      aria-label="Trim end slider"
                      type="range"
                      min={0.4}
                      max={Math.max(0.4, durationSec)}
                      step={0.1}
                      value={trimEndSec}
                      onChange={(e) => {
                        const clamped = applyTrimBounds(
                          trimStartSec,
                          Number.parseFloat(e.target.value)
                        );
                        seekTo(clamped.endSec);
                      }}
                      className="flex-1 accent-blue-600"
                    />
                  </div>
                </div>
              </div>

              {trimTextError && (
                <p className="text-xs font-medium text-red-700 dark:text-red-400" role="alert">
                  {trimTextError}
                </p>
              )}
            </section>
          )}

          {/* Dedicated Crop Panel: Aspect Presets + Apply Crop directly to Displayed Video */}
          {cropMode && (
            <section
              data-testid="video-crop-panel"
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-4"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="font-mono text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                    Crop Region
                  </p>
                  <h3 className="mt-0.5 text-base font-bold text-slate-950 dark:text-white">
                    Drag handles on the video frame, then click Apply Crop
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['free', '16:9', '9:16', '1:1', '4:3'] as CropAspectPreset[]).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setCropAspect(preset);
                        setCropRect(
                          applyAspectPresetToRect(preset, videoDims.width, videoDims.height)
                        );
                      }}
                      className={`min-h-[34px] rounded-lg border px-2.5 font-mono text-xs font-semibold uppercase ${
                        cropAspect === preset
                          ? 'border-slate-950 dark:border-blue-600 bg-slate-950 dark:bg-blue-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setCropAspect('free');
                      setCropRect(FULL_NORMALIZED_RECT);
                      setAppliedCropRect(null);
                    }}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    Full Frame
                  </button>
                  <button
                    type="button"
                    data-testid="apply-video-crop-btn"
                    onClick={() => {
                      setAppliedCropRect(isFullCropRect(cropRect) ? null : cropRect);
                      setCropMode(false);
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-500 whitespace-nowrap"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Apply Crop ({cropPixelDims.width}×{cropPixelDims.height})
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* Unified Export & Save Bar (Composes active Trim + Crop together) */}
          {(trimMode || cropMode || hasTrimSelection || hasCropSelection || exportedVideo) && (
            <section
              data-testid="video-export-panel"
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-4"
            >
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-slate-950 dark:text-white">
                    Export &amp; Save Video
                  </h3>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                    <span>
                      Trim: {formatPreciseTime(trimStartSec)}–{formatPreciseTime(trimEndSec)} (
                      {(trimEndSec - trimStartSec).toFixed(1)}s)
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                      ·
                    </span>
                    <span>
                      Crop:{' '}
                      {hasCropSelection
                        ? `${cropPixelDims.width}×${cropPixelDims.height} px (at ${cropPixelDims.x}, ${cropPixelDims.y})`
                        : `Full Frame (${videoDims.width}×${videoDims.height} px)`}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Saves only the selected trim range; your full original video remains loaded in the player.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  <div
                    role="radiogroup"
                    aria-label="Video export engine"
                    className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 p-1"
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={cropEngine === 'ffmpeg-mp4'}
                      onClick={() => setCropEngine('ffmpeg-mp4')}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                        cropEngine === 'ffmpeg-mp4'
                          ? 'bg-slate-950 dark:bg-blue-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                      }`}
                    >
                      MP4 (FFmpeg)
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={cropEngine === 'browser-webm'}
                      onClick={() => setCropEngine('browser-webm')}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                        cropEngine === 'browser-webm'
                          ? 'bg-slate-950 dark:bg-blue-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                      }`}
                    >
                      WebM (Browser-Only)
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={isExportingCrop}
                    onClick={() => void handleExportCroppedVideo()}
                    className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {isExportingCrop ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Download className="h-4 w-4" aria-hidden="true" />
                    )}
                    {isExportingCrop ? 'Saving Clip…' : 'Export & Save Video'}
                  </button>
                </div>
              </div>

              {isExportingCrop && (
                <AgentRuntimePanel
                  agentName="Trim & Crop Render Agent"
                  headline={cropExportStatus || 'Rendering trimmed & cropped video…'}
                  progress={cropExportPct}
                  startedAt={cropExportStartAt}
                  status="running"
                  steps={cropRuntimeSteps}
                  logs={cropExportLogs}
                  compact
                  testId="player-export-runtime-panel"
                />
              )}
              {cropExportError && (
                <p className="text-xs font-medium text-red-700 dark:text-red-400" role="alert">
                  {cropExportError}
                </p>
              )}

              {/* Exported Video Result */}
              {exportedVideo && (
                <div
                  data-testid="cropped-video-result"
                  className="flex flex-col gap-4 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/30 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <video
                      src={exportedVideo.url}
                      controls
                      playsInline
                      className="h-24 w-40 shrink-0 rounded-lg bg-slate-950 object-contain"
                    />
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 text-sm font-bold text-slate-950 dark:text-white truncate">
                        <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                        {exportedVideo.filename}
                      </p>
                      <p className="mt-1 font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                        {exportedVideo.width}×{exportedVideo.height} · {exportedVideo.durationSec}s ·{' '}
                        {formatBytes(exportedVideo.fileSizeBytes)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={exportedVideo.url}
                      download={exportedVideo.filename}
                      className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-slate-950 dark:bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      Download Saved Video
                    </a>
                    <button
                      type="button"
                      data-testid="delete-exported-video-btn"
                      onClick={() => {
                        setExportedVideo((prev) => {
                          if (prev) URL.revokeObjectURL(prev.url);
                          return null;
                        });
                      }}
                      aria-label={`Delete exported video ${exportedVideo.filename}`}
                      title="Remove saved video"
                      className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:border-red-200 dark:hover:border-red-800 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      Remove
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Captured Screenshots Strip */}
          {capturedFrames.length > 0 && (
            <section
              data-testid="captured-frames-section"
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-slate-950 dark:text-white">
                    Captured Screenshots ({capturedFrames.length})
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Open any frame in the built-in image editor to crop, draw, annotate, or adjust colors before downloading.
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="clear-captured-frames-btn"
                  onClick={() => {
                    setCapturedFrames([]);
                    setEditingFrameId(null);
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:border-red-200 dark:hover:border-red-800 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Clear All
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {capturedFrames.map((item) => (
                  <article
                    key={item.id}
                    data-testid="captured-frame-card"
                    className="flex flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
                  >
                    <div className="aspect-video w-full bg-slate-950">
                      <img
                        src={item.dataUrl}
                        alt={`Captured frame at ${item.timestampFormatted}`}
                        className="h-full w-full object-contain"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 px-3.5 py-3">
                      <div className="min-w-0 font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                        <p className="font-semibold text-slate-950 dark:text-white">{item.timestampFormatted}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {item.width}×{item.height}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setEditingFrameId(item.id)}
                          aria-label={`Edit screenshot at ${item.timestampFormatted}`}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          Edit
                        </button>
                        <a
                          href={item.dataUrl}
                          download={`screenshot_${item.timestampFormatted.replace(/[:.]/g, '-')}.png`}
                          aria-label={`Download screenshot at ${item.timestampFormatted}`}
                          className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                        <button
                          type="button"
                          onClick={() =>
                            setCapturedFrames((prev) => prev.filter((f) => f.id !== item.id))
                          }
                          aria-label={`Delete screenshot at ${item.timestampFormatted}`}
                          className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-red-200 dark:hover:border-red-900 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Client-Side & Server Architecture Notes */}
      <details className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4 text-xs text-slate-600 dark:text-slate-300">
        <summary className="cursor-pointer font-semibold text-slate-900 dark:text-white select-none">
          Implementation Architecture &amp; Tech Stack Notes (Client-Side vs. Server-Assisted)
        </summary>
        <div className="mt-3 grid grid-cols-1 gap-4 border-t border-slate-100 dark:border-slate-800 pt-3 sm:grid-cols-3 leading-relaxed">
          <div>
            <p className="font-semibold text-slate-900 dark:text-white">Playback, Zoom &amp; Subtitles (100% Client)</p>
            <p className="mt-1">
              HTML5 &lt;video&gt; with Object URLs for instant playback, GPU CSS transforms for 1x–3x zoom/pan, Fullscreen API, and a client-side SRT/WebVTT cue parser synced to timeupdate (plus optional server ffprobe extraction for embedded MKV/MP4 tracks).
            </p>
          </div>
          <div>
            <p className="font-semibold text-slate-900 dark:text-white">Screenshots &amp; Image Editor (100% Client)</p>
            <p className="mt-1">
              Captures full-resolution video frames directly onto HTML5 Canvas 2D, then supports non-destructive undo history, crop presets, pen/arrow/box/text vector overlays, tone filters, rotate/flip, and client PNG/JPEG export.
            </p>
          </div>
          <div>
            <p className="font-semibold text-slate-900 dark:text-white">Video Crop &amp; Trim (Hybrid Client + FFmpeg)</p>
            <p className="mt-1">
              Interactive crop selection &amp; trim sliders run purely in React; export offers both 100% client-side Canvas + MediaRecorder (WebM) and fast server-assisted FFmpeg H.264 MP4 encoding with audio preservation.
            </p>
          </div>
        </div>
      </details>

      {/* Built-in Canvas Image Editor Modal */}
      <ImageEditorModal
        frame={editingFrame}
        onClose={() => setEditingFrameId(null)}
        onSaveEdited={handleSaveEditedFrame}
      />
    </section>
  );
}
