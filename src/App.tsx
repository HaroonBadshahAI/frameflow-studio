import { useCallback, useEffect, useRef, useState } from 'react';
import { FileArchive, FileText, Layers, Monitor, ShieldCheck } from 'lucide-react';
import { ErrorNotice } from './components/ErrorNotice';
import { ExtractorControls } from './components/ExtractorControls';
import { LightboxModal } from './components/LightboxModal';
import { MotionStudio } from './components/MotionStudio';
import { ProgressPanel } from './components/ProgressPanel';
import { SceneGallery } from './components/SceneGallery';
import { TopBar } from './components/TopBar';
import { VideoClipper } from './components/VideoClipper';
import { useTabCapture } from './hooks/useTabCapture';
import { parseYouTubeUrl } from './lib/youtube';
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
} from './types/extraction';

const DEFAULT_OPTIONS: ExtractionOptions = {
  targetSceneCount: 20,
  skipPresenters: true,
  removeDuplicates: true,
  autoGenerateMotionVideo: true,
  includeVoiceOver: true,
};

export default function App() {
  const [sourceType, setSourceType] = useState<ExtractionSourceType>('youtube');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [options, setOptions] = useState<ExtractionOptions>(DEFAULT_OPTIONS);

  const [jobId, setJobId] = useState<string | null>(null);
  const [progressEvent, setProgressEvent] = useState<JobProgressEvent | null>(null);
  const [errorInfo, setErrorInfo] = useState<ExtractionErrorInfo | null>(null);
  const [scenes, setScenes] = useState<ExtractedScene[]>([]);
  const [motionVideo, setMotionVideo] = useState<MotionVideoInfo | undefined>(undefined);
  const [clips, setClips] = useState<VideoClipItem[]>([]);
  const [canClipOriginalVideo, setCanClipOriginalVideo] = useState(false);
  const [metadata, setMetadata] = useState<VideoMetadata | undefined>(undefined);
  const [isProcessing, setIsProcessing] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const eventSourceRef = useRef<EventSource | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const activeJobIdRef = useRef<string | null>(null);

  const closeProgressStream = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const deleteServerJob = useCallback((id: string | null) => {
    if (!id) return;
    void fetch(`/api/jobs/${id}`, { method: 'DELETE' }).catch(() => {});
  }, []);

  useEffect(() => {
    return () => {
      closeProgressStream();
      uploadAbortRef.current?.abort();
    };
  }, [closeProgressStream]);

  const handleTerminalOrActiveEvent = useCallback(
    (event: JobProgressEvent) => {
      setProgressEvent(event);
      if (event.metadata) {
        setMetadata(event.metadata);
      }
      if (event.motionVideo) {
        setMotionVideo(event.motionVideo);
      }
      if (event.clips) {
        setClips(event.clips);
      }
      if (typeof event.canClipOriginalVideo === 'boolean') {
        setCanClipOriginalVideo(event.canClipOriginalVideo);
      }

      if (event.stage === 'completed') {
        if (event.scenes && event.scenes.length > 0) {
          setScenes(event.scenes);
        }
        setIsProcessing(false);
        closeProgressStream();
        if (window.innerWidth < 1024) {
          requestAnimationFrame(() => {
            const targetId =
              event.motionVideo?.status === 'ready'
                ? 'motion-video'
                : 'scene-gallery';
            document
              .getElementById(targetId)
              ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          });
        }
        return true;
      }

      if (event.stage === 'failed') {
        setErrorInfo(
          event.error ?? {
            code: 'PROCESSING_FAILED',
            message: event.message || 'Extraction failed.',
            canFallbackToUpload: true,
          }
        );
        setIsProcessing(false);
        closeProgressStream();
        return true;
      }

      return false;
    },
    [closeProgressStream]
  );

  const startPollingJob = useCallback(
    (newJobId: string) => {
      if (pollTimerRef.current !== null) return;
      let consecutiveFailures = 0;

      pollTimerRef.current = window.setInterval(async () => {
        try {
          const res = await fetch(`/api/jobs/${newJobId}/progress`);
          if (!res.ok) {
            consecutiveFailures++;
          } else {
            consecutiveFailures = 0;
            const event = (await res.json()) as JobProgressEvent;
            handleTerminalOrActiveEvent(event);
            return;
          }
        } catch {
          consecutiveFailures++;
        }

        if (consecutiveFailures >= 6) {
          closeProgressStream();
          setIsProcessing(false);
          setErrorInfo({
            code: 'PROCESSING_FAILED',
            message: 'Lost connection while monitoring extraction progress.',
            canFallbackToUpload: true,
          });
        }
      }, 1000);
    },
    [closeProgressStream, handleTerminalOrActiveEvent]
  );

  const subscribeToJob = useCallback(
    (newJobId: string) => {
      closeProgressStream();
      activeJobIdRef.current = newJobId;
      setJobId(newJobId);

      const es = new EventSource(`/api/jobs/${newJobId}/progress`);
      eventSourceRef.current = es;

      es.onmessage = (msg) => {
        try {
          const event = JSON.parse(msg.data) as JobProgressEvent;
          handleTerminalOrActiveEvent(event);
        } catch {
          // Ignore malformed SSE chunk
        }
      };

      es.onerror = async () => {
        if (eventSourceRef.current) {
          eventSourceRef.current.close();
          eventSourceRef.current = null;
        }
        try {
          const res = await fetch(`/api/jobs/${newJobId}/progress`);
          if (res.ok) {
            const event = (await res.json()) as JobProgressEvent;
            const done = handleTerminalOrActiveEvent(event);
            if (!done) {
              startPollingJob(newJobId);
            }
            return;
          }
        } catch {
          // Fall back to polling retries
        }
        startPollingJob(newJobId);
      };
    },
    [closeProgressStream, handleTerminalOrActiveEvent, startPollingJob]
  );

  const readJsonSafe = async (
    res: Response
  ): Promise<{ jobId?: string; uploadId?: string; error?: ExtractionErrorInfo }> => {
    const contentType = res.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      return (await res.json()) as {
        jobId?: string;
        uploadId?: string;
        error?: ExtractionErrorInfo;
      };
    }
    const text = await res.text().catch(() => '');
    return {
      error: {
        code: 'PROCESSING_FAILED',
        message:
          res.status === 413
            ? 'Video payload exceeded the single-request limit.'
            : `Server returned status ${res.status}.`,
        detail: text.slice(0, 200) || undefined,
        canFallbackToUpload: true,
      },
    };
  };

  const uploadVideoFile = async (
    file: File,
    signal: AbortSignal
  ): Promise<{ jobId?: string; error?: ExtractionErrorInfo }> => {
    const CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB chunks stay well under Cloud Run 32 MB limit

    if (file.size <= CHUNK_SIZE) {
      const formData = new FormData();
      formData.append('video', file);
      formData.append('targetSceneCount', String(options.targetSceneCount));
      formData.append('skipPresenters', String(options.skipPresenters));
      formData.append('removeDuplicates', String(options.removeDuplicates));
      formData.append(
        'autoGenerateMotionVideo',
        String(options.autoGenerateMotionVideo)
      );
      formData.append('includeVoiceOver', String(options.includeVoiceOver));

      const response = await fetch('/api/extract/upload', {
        method: 'POST',
        body: formData,
        signal,
      });
      return readJsonSafe(response);
    }

    const initRes = await fetch('/api/extract/upload/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: file.name, totalSize: file.size }),
      signal,
    });
    const initPayload = await readJsonSafe(initRes);
    if (!initRes.ok || !initPayload.uploadId) {
      return {
        error: initPayload.error ?? {
          code: 'UNSUPPORTED_VIDEO',
          message: 'Unable to start video upload.',
          canFallbackToUpload: true,
        },
      };
    }

    const uploadId = initPayload.uploadId;
    const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
    const totalMb = (file.size / (1024 * 1024)).toFixed(1);

    for (let index = 0; index < totalChunks; index++) {
      const start = index * CHUNK_SIZE;
      const end = Math.min(file.size, start + CHUNK_SIZE);
      const chunkBlob = file.slice(start, end);

      const chunkRes = await fetch(
        `/api/extract/upload/${uploadId}/chunk?index=${index}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: chunkBlob,
          signal,
        }
      );

      if (!chunkRes.ok) {
        const errPayload = await readJsonSafe(chunkRes);
        return {
          error: errPayload.error ?? {
            code: 'PROCESSING_FAILED',
            message: 'Video upload was interrupted.',
            canFallbackToUpload: true,
          },
        };
      }

      const uploadedMb = (end / (1024 * 1024)).toFixed(1);
      const pct = Math.round(((index + 1) / totalChunks) * 20);
      setProgressEvent({
        jobId: uploadId,
        stage: 'acquiring',
        progress: Math.max(2, pct),
        message: `Uploading video (${uploadedMb} / ${totalMb} MB)…`,
      });
    }

    const completeRes = await fetch(`/api/extract/upload/${uploadId}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options),
      signal,
    });
    return readJsonSafe(completeRes);
  };

  const startExtraction = useCallback(
    async (overrideSourceType?: ExtractionSourceType, overrideFile?: File) => {
      const effectiveSourceType = overrideSourceType ?? sourceType;
      const effectiveFile = overrideFile ?? selectedFile;

      setErrorInfo(null);
      setScenes([]);
      setMotionVideo(undefined);
      setClips([]);
      setCanClipOriginalVideo(false);
      setMetadata(undefined);
      setLightboxIndex(null);

      if (effectiveSourceType === 'youtube') {
        const parsed = parseYouTubeUrl(youtubeUrl);
        if (!parsed.valid) {
          setErrorInfo({
            code: 'INVALID_URL',
            message: parsed.error ?? 'Please enter a valid YouTube URL.',
            canFallbackToUpload: true,
          });
          return;
        }
      } else if (!effectiveFile) {
        setErrorInfo({
          code: 'UNSUPPORTED_VIDEO',
          message: 'Please select a video file to upload.',
          canFallbackToUpload: false,
        });
        return;
      }

      if (activeJobIdRef.current) {
        deleteServerJob(activeJobIdRef.current);
        activeJobIdRef.current = null;
      }
      uploadAbortRef.current?.abort();
      const controller = new AbortController();
      uploadAbortRef.current = controller;

      setIsProcessing(true);
      setProgressEvent({
        jobId: 'pending',
        stage: 'queued',
        progress: 2,
        message:
          effectiveSourceType === 'youtube'
            ? 'Connecting to YouTube video source…'
            : `Uploading "${effectiveFile!.name}"…`,
      });

      try {
        let payload: { jobId?: string; error?: ExtractionErrorInfo };

        if (effectiveSourceType === 'youtube') {
          const response = await fetch('/api/extract/youtube', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url: youtubeUrl.trim(),
              ...options,
            }),
            signal: controller.signal,
          });
          payload = await readJsonSafe(response);
        } else {
          payload = await uploadVideoFile(effectiveFile!, controller.signal);
        }

        if (controller.signal.aborted) return;

        if (!payload.jobId) {
          setIsProcessing(false);
          setProgressEvent(null);
          setErrorInfo(
            payload.error ?? {
              code: 'PROCESSING_FAILED',
              message: 'Unable to start extraction.',
              canFallbackToUpload: effectiveSourceType === 'youtube',
            }
          );
          return;
        }

        subscribeToJob(payload.jobId);
      } catch (err) {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        setIsProcessing(false);
        setProgressEvent(null);
        setErrorInfo({
          code: 'PROCESSING_FAILED',
          message: 'Network error while starting scene extraction.',
          detail: err instanceof Error ? err.message : undefined,
          canFallbackToUpload: effectiveSourceType === 'youtube',
        });
      }
    },
    [deleteServerJob, options, selectedFile, sourceType, subscribeToJob, youtubeUrl]
  );

  const tabCapture = useTabCapture({
    onCaptureComplete: (file) => {
      setSourceType('upload');
      setSelectedFile(file);
      void startExtraction('upload', file);
    },
  });

  const handleExtract = () => {
    void startExtraction();
  };



  const handleCancel = () => {
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;
    closeProgressStream();
    deleteServerJob(activeJobIdRef.current);
    activeJobIdRef.current = null;
    setIsProcessing(false);
    setProgressEvent(null);
  };

  const handleReset = () => {
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;
    closeProgressStream();
    deleteServerJob(activeJobIdRef.current);
    activeJobIdRef.current = null;
    setJobId(null);
    setProgressEvent(null);
    setErrorInfo(null);
    setScenes([]);
    setMotionVideo(undefined);
    setClips([]);
    setCanClipOriginalVideo(false);
    setMetadata(undefined);
    setIsProcessing(false);
    setLightboxIndex(null);
  };

  const handleSyncOrderToMotion = (orderedScenes: ExtractedScene[]) => {
    setMotionVideo((prev) => {
      if (!prev || prev.scenes.length === 0) return prev;
      const byId = new Map(prev.scenes.map((item) => [item.sceneId, item]));
      const reordered: MotionScenePlan[] = [];
      for (const s of orderedScenes) {
        const plan = byId.get(s.id);
        if (plan) {
          reordered.push({ ...plan, sceneIndex: reordered.length + 1 });
        }
      }
      if (reordered.length === 0) return prev;
      return {
        ...prev,
        scenes: reordered,
      };
    });
    document.getElementById('motion-video')?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  };

  const handleGenerateMotion = async (params: {
    includeVoiceOver: boolean;
    customScenes?: MotionScenePlan[];
    settings: MotionGlobalSettings;
  }) => {
    if (!jobId || isProcessing) return;
    setErrorInfo(null);
    setIsProcessing(true);
    setProgressEvent({
      jobId,
      stage: 'animating',
      progress: 12,
      message: 'Starting motion graphics video render…',
    });

    try {
      const res = await fetch(`/api/jobs/${jobId}/motion/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          includeVoiceOver: params.includeVoiceOver,
          videoTitle: metadata?.title,
          scenes: params.customScenes,
          settings: params.settings,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setIsProcessing(false);
        setProgressEvent(null);
        setMotionVideo((prev) =>
          prev
            ? { ...prev, status: 'failed', errorMessage: body.error }
            : { status: 'failed', hasVoiceOver: false, scenes: [], errorMessage: body.error }
        );
        return;
      }
      subscribeToJob(jobId);
    } catch (err) {
      setIsProcessing(false);
      setProgressEvent(null);
      setMotionVideo((prev) =>
        prev
          ? {
              ...prev,
              status: 'failed',
              errorMessage:
                err instanceof Error ? err.message : 'Unable to start motion render.',
            }
          : undefined
      );
    }
  };

  const handleSwitchToUpload = () => {
    setSourceType('upload');
    setErrorInfo(null);
    tabCapture.clearCaptureError();
  };

  const handleStartTabCapture = () => {
    setSourceType('upload');
    setErrorInfo(null);
    void tabCapture.startCapture();
  };

  const hasSession = Boolean(isProcessing || progressEvent || errorInfo || scenes.length > 0);
  const showMobileExportBar = !isProcessing && scenes.length > 0 && jobId !== null;

  return (
    <div className="min-h-dvh flex flex-col bg-slate-50 text-slate-900">
      <TopBar hasSession={hasSession} onReset={handleReset} />

      <main
        className={`mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8 ${
          showMobileExportBar ? 'pb-24 md:pb-8' : ''
        }`}
      >
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[380px_minmax(0,1fr)] lg:items-start">
          {/* Left column: Input & Extraction Settings */}
          <div className="lg:sticky lg:top-20">
            <ExtractorControls
              sourceType={sourceType}
              onSourceTypeChange={(next) => {
                setSourceType(next);
                tabCapture.clearCaptureError();
              }}
              youtubeUrl={youtubeUrl}
              onYoutubeUrlChange={setYoutubeUrl}
              selectedFile={selectedFile}
              onFileSelect={setSelectedFile}
              options={options}
              onOptionsChange={setOptions}
              isProcessing={isProcessing}
              onExtract={handleExtract}
              tabCapture={tabCapture}
            />
          </div>

          {/* Right column: Progress, Error, Empty Guide, or Extracted Gallery */}
          <div className="min-w-0 space-y-6">
            {isProcessing && progressEvent && (
              <ProgressPanel event={progressEvent} onCancel={handleCancel} />
            )}

            {!isProcessing && errorInfo && (
              <ErrorNotice
                error={errorInfo}
                onSwitchToUpload={handleSwitchToUpload}
                canRecordTab={tabCapture.isSupported}
                onStartTabCapture={handleStartTabCapture}
                captureError={tabCapture.captureError}
              />
            )}

            {!isProcessing && scenes.length > 0 && jobId && (
              <>
                <MotionStudio
                  videoTitle={metadata?.title}
                  scenes={scenes}
                  motionVideo={motionVideo}
                  isProcessing={isProcessing}
                  defaultIncludeVoiceOver={options.includeVoiceOver}
                  onGenerateMotion={(params) => void handleGenerateMotion(params)}
                />
                <SceneGallery
                  jobId={jobId}
                  metadata={metadata}
                  scenes={scenes}
                  onPreviewScene={(sceneId) => {
                    const idx = scenes.findIndex((s) => s.id === sceneId);
                    if (idx >= 0) setLightboxIndex(idx);
                  }}
                  onReorderScenes={setScenes}
                  onSyncOrderToMotion={
                    motionVideo && motionVideo.scenes.length > 0
                      ? handleSyncOrderToMotion
                      : undefined
                  }
                />
                <VideoClipper
                  jobId={jobId}
                  metadata={metadata}
                  scenes={scenes}
                  motionVideo={motionVideo}
                  canClipOriginalVideo={canClipOriginalVideo}
                  clips={clips}
                  onClipsUpdated={setClips}
                />
              </>
            )}

            {!isProcessing && !errorInfo && scenes.length === 0 && (
              <section
                aria-label="How Scene Extractor works"
                className="rounded-2xl border border-slate-200/90 bg-white p-6 sm:p-8"
              >
                <h2 className="text-lg font-bold text-slate-900">
                  Built for software tutorials and technical walkthroughs
                </h2>
                <p className="mt-1.5 text-sm text-slate-600 max-w-2xl leading-relaxed">
                  Paste a YouTube tutorial URL or upload a local recording. Scene
                  Extractor scans the visual timeline at low resolution first,
                  then captures only crisp, original-resolution technical frames.
                </p>

                <div className="mt-6 divide-y divide-slate-100 border-t border-slate-100">
                  <div className="flex items-start gap-4 py-4">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                      <Monitor className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        01. Keeps interfaces, skips talking heads
                      </h3>
                      <p className="mt-1 text-sm text-slate-600">
                        Detects code editors, terminals, dashboards, and settings
                        panels while preserving screen recordings with small corner
                        presenter overlays.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-4 py-4">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                      <Layers className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        02. Catches subtle UI updates & drops duplicates
                      </h3>
                      <p className="mt-1 text-sm text-slate-600">
                        Grid-based regional analysis identifies modal popups and
                        terminal output inside static layouts while rejecting
                        blurry transitions and black screens.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-4 py-4">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                      <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        03. Full-resolution PNG, ZIP, and PDF export
                      </h3>
                      <p className="mt-1 text-sm text-slate-600">
                        Frames are extracted directly from the source video at
                        original resolution and aspect ratio, with automatic
                        cleanup of temporary video files.
                      </p>
                    </div>
                  </div>
                </div>
              </section>
            )}
          </div>
        </div>
      </main>

      {/* Mobile thumb-zone export bar (visible only on mobile when scenes exist) */}
      {showMobileExportBar && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-md px-4 py-2 pb-safe md:hidden">
          <div className="mx-auto grid max-w-md grid-cols-2 gap-2.5">
            <a
              href={`/api/jobs/${jobId}/download/zip?order=${encodeURIComponent(scenes.map((s) => s.filename).join(','))}`}
              download
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 active:scale-[0.98]"
            >
              <FileArchive className="h-4 w-4" aria-hidden="true" />
              ZIP ({scenes.length})
            </a>
            <a
              href={`/api/jobs/${jobId}/download/pdf?order=${encodeURIComponent(scenes.map((s) => s.filename).join(','))}`}
              download
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-slate-900 px-3 text-sm font-semibold text-white active:scale-[0.98]"
            >
              <FileText className="h-4 w-4" aria-hidden="true" />
              Export PDF
            </a>
          </div>
        </div>
      )}

      <LightboxModal
        scenes={scenes}
        activeIndex={lightboxIndex}
        onClose={() => setLightboxIndex(null)}
        onNavigate={(next) => setLightboxIndex(next)}
      />
    </div>
  );
}
