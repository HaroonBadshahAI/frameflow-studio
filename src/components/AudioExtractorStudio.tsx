import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import {
  AlertTriangle,
  Check,
  Download,
  FileArchive,
  Film,
  Loader2,
  Music,
  Plus,
  Terminal,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  appendAgentLog,
  deriveAudioAgentSteps,
  formatElapsedMs,
} from '../lib/agentRuntime';
import {
  AUDIO_BITRATE_OPTIONS,
  AUDIO_FORMAT_SPECS,
  normalizeAudioBitrate,
  normalizeAudioFormat,
} from '../lib/audioFormats';
import { startBatchMediaJob } from '../lib/chunkedUpload';
import type {
  AgentLogEntry,
  AgentQueueItem,
  AudioBatchJobEvent,
  AudioBitrateOption,
  AudioOutputFormat,
} from '../types/extraction';
import { AgentRuntimePanel } from './AgentRuntimePanel';

interface AudioExtractorStudioProps {
  initialVideoFile?: File | null;
}

const FORMAT_LIST: AudioOutputFormat[] = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg'];

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec)) return '—';
  const mins = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function AudioExtractorStudio({ initialVideoFile }: AudioExtractorStudioProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const activeJobIdRef = useRef<string | null>(null);

  const [queuedFiles, setQueuedFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [format, setFormat] = useState<AudioOutputFormat>('mp3');
  const [bitrate, setBitrate] = useState<AudioBitrateOption>('auto');

  const [isRunning, setIsRunning] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadMessage, setUploadMessage] = useState<string | null>(null);
  const [clientStartedAt, setClientStartedAt] = useState<number | undefined>(undefined);
  const [uploadLogs, setUploadLogs] = useState<AgentLogEntry[]>([]);
  const [showCompletedTrace, setShowCompletedTrace] = useState(false);
  const [jobEvent, setJobEvent] = useState<AudioBatchJobEvent | null>(null);
  const [deletingItemId, setDeletingItemId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const clearPoll = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearPoll();
      abortRef.current?.abort();
      if (activeJobIdRef.current) {
        void fetch(`/api/audio/jobs/${activeJobIdRef.current}`, { method: 'DELETE' }).catch(() => {});
      }
    };
  }, []);

  const addFiles = (incoming: FileList | File[]) => {
    const arr = Array.from(incoming);
    if (arr.length === 0) return;
    setErrorMsg(null);
    setQueuedFiles((prev) => {
      const existingKeys = new Set(prev.map((f) => `${f.name}:${f.size}:${f.lastModified}`));
      const next = [...prev];
      for (const f of arr) {
        const key = `${f.name}:${f.size}:${f.lastModified}`;
        if (!existingKeys.has(key) && next.length < 20) {
          existingKeys.add(key);
          next.push(f);
        }
      }
      return next;
    });
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      addFiles(e.target.files);
    }
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files) {
      addFiles(e.dataTransfer.files);
    }
  };

  const handleRemoveFile = (idx: number) => {
    setQueuedFiles((prev) => prev.filter((_, i) => i !== idx));
  };

  const formatMeta = AUDIO_FORMAT_SPECS[format];

  const handleFormatChange = (nextFmt: AudioOutputFormat) => {
    const normalized = normalizeAudioFormat(nextFmt);
    setFormat(normalized);
    const meta = AUDIO_FORMAT_SPECS[normalized];
    if (!meta.supportsBitrate) {
      setBitrate('lossless');
    } else if (bitrate === 'lossless') {
      setBitrate(meta.defaultBitrate);
    }
  };

  const pollJobStatus = (jobId: string) => {
    clearPoll();
    let consecutiveFailures = 0;

    const checkOnce = async () => {
      try {
        const res = await fetch(`/api/audio/jobs/${jobId}`);
        if (!res.ok) {
          consecutiveFailures++;
          if (consecutiveFailures >= 5) {
            clearPoll();
            setIsRunning(false);
            setErrorMsg('Lost connection while checking audio extraction status.');
          }
          return;
        }
        consecutiveFailures = 0;
        const data = (await res.json()) as AudioBatchJobEvent;
        setJobEvent(data);

        if (
          data.stage === 'completed' ||
          data.stage === 'failed' ||
          data.stage === 'cancelled'
        ) {
          clearPoll();
          setIsRunning(false);
          if (data.stage === 'failed') {
            setErrorMsg(data.error || data.message || 'Audio extraction failed.');
          }
        }
      } catch {
        consecutiveFailures++;
        if (consecutiveFailures >= 5) {
          clearPoll();
          setIsRunning(false);
          setErrorMsg('Network interruption while monitoring audio extraction.');
        }
      }
    };

    void checkOnce();
    pollTimerRef.current = window.setInterval(() => {
      void checkOnce();
    }, 450);
  };

  const handleStartExtraction = async () => {
    if (queuedFiles.length === 0 || isRunning) return;

    clearPoll();
    abortRef.current?.abort();
    if (activeJobIdRef.current) {
      void fetch(`/api/audio/jobs/${activeJobIdRef.current}`, { method: 'DELETE' }).catch(() => {});
      activeJobIdRef.current = null;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    const startedAt = Date.now();
    const prepMessage = `Preparing ${queuedFiles.length} video file${queuedFiles.length === 1 ? '' : 's'}…`;

    setErrorMsg(null);
    setJobEvent(null);
    setShowCompletedTrace(false);
    setClientStartedAt(startedAt);
    setUploadLogs(appendAgentLog([], prepMessage, 'info', 0));
    setIsRunning(true);
    setUploadProgress(5);
    setUploadMessage(prepMessage);

    try {
      const jobId = await startBatchMediaJob({
        files: queuedFiles,
        directEndpoint: '/api/audio/jobs/start',
        chunkedEndpoint: '/api/audio/jobs/chunked',
        extraFields: {
          format,
          bitrate: normalizeAudioBitrate(bitrate),
        },
        signal: controller.signal,
        onProgress: (info) => {
          setUploadProgress(Math.max(4, info.progress));
          setUploadMessage(info.message);
          setUploadLogs((prev) =>
            appendAgentLog(prev, info.message, 'info', Math.max(0, Date.now() - startedAt))
          );
        },
      });

      if (controller.signal.aborted) return;
      activeJobIdRef.current = jobId;
      setUploadProgress(null);
      setUploadMessage(null);
      pollJobStatus(jobId);
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      setIsRunning(false);
      setUploadProgress(null);
      setUploadMessage(null);
      setErrorMsg(err instanceof Error ? err.message : 'Unable to extract audio.');
    }
  };

  const handleCancel = async () => {
    abortRef.current?.abort();
    clearPoll();
    setIsRunning(false);
    setUploadProgress(null);
    setUploadMessage(null);
    if (activeJobIdRef.current) {
      const jid = activeJobIdRef.current;
      await fetch(`/api/audio/jobs/${jid}/cancel`, { method: 'POST' }).catch(() => {});
      setJobEvent((prev) =>
        prev ? { ...prev, stage: 'cancelled', message: 'Audio extraction cancelled.' } : null
      );
    }
  };

  const handleDeleteAudioItem = async (itemId: string) => {
    if (!jobEvent?.jobId || deletingItemId) return;
    setDeletingItemId(itemId);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/audio/jobs/${jobEvent.jobId}/items/${encodeURIComponent(itemId)}`,
        { method: 'DELETE' }
      );
      const payload = (await res.json().catch(() => ({}))) as AudioBatchJobEvent & {
        error?: string;
      };
      if (!res.ok || !Array.isArray(payload.items)) {
        throw new Error(payload.error || 'Could not remove extracted audio track.');
      }
      setJobEvent(payload);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to remove audio file.');
    } finally {
      setDeletingItemId(null);
    }
  };

  const alreadyHasInitial = useMemo(() => {
    if (!initialVideoFile) return true;
    return queuedFiles.some(
      (f) =>
        f.name === initialVideoFile.name &&
        f.size === initialVideoFile.size &&
        f.lastModified === initialVideoFile.lastModified
    );
  }, [initialVideoFile, queuedFiles]);

  const readyItems = useMemo(
    () => (jobEvent?.items ?? []).filter((i) => i.status === 'ready'),
    [jobEvent]
  );

  const audioRuntimeSteps = useMemo(
    () => deriveAudioAgentSteps(jobEvent, uploadProgress, queuedFiles.length),
    [jobEvent, queuedFiles.length, uploadProgress]
  );

  const audioQueueItems = useMemo<AgentQueueItem[]>(() => {
    if (jobEvent && jobEvent.items.length > 0) {
      return jobEvent.items.map((item) => ({
        id: item.id,
        label: item.originalName,
        metric:
          item.status === 'ready'
            ? item.streamCopied
              ? 'Stream Copy'
              : `${item.outputFormat.toUpperCase()} Ready`
            : item.status === 'failed'
              ? 'Failed'
              : item.status === 'extracting'
                ? 'Extracting'
                : item.status === 'probing'
                  ? 'Probing'
                  : 'Queued',
        status:
          item.status === 'ready'
            ? 'done'
            : item.status === 'failed'
              ? 'failed'
              : item.status === 'extracting' || item.status === 'probing'
                ? 'active'
                : 'remaining',
      }));
    }
    return queuedFiles.map((f, idx) => ({
      id: `queued-audio-${idx}-${f.name}`,
      label: f.name,
      metric: uploadProgress !== null ? 'Uploading' : 'Queued',
      status: uploadProgress !== null && idx === 0 ? 'active' : 'remaining',
    }));
  }, [jobEvent, queuedFiles, uploadProgress]);

  const audioLastTs = useMemo(() => {
    const logs = jobEvent?.logs;
    if (logs && logs.length > 0) return logs[logs.length - 1].ts;
    if (jobEvent?.startedAt) return formatElapsedMs(Math.max(0, Date.now() - jobEvent.startedAt));
    return undefined;
  }, [jobEvent]);

  return (
    <section id="audio-extractor-studio" className="space-y-6">
      <input
        ref={fileInputRef}
        id="audio-video-files-input"
        type="file"
        multiple
        accept=".mp4,.mov,.mkv,.webm,.avi,.m4v,video/*"
        onChange={handleFileChange}
        className="hidden"
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[400px_minmax(0,1fr)] lg:items-start">
        {/* Left Settings & Queue Column */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-5">
          <div>
            <p className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
              Video-to-Audio Extractor
            </p>
            <h2 className="mt-1 text-lg font-bold text-slate-950 dark:text-white">
              Lossless stream copy &amp; batch conversion
            </h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Extracts audio tracks from MP4, MOV, MKV, WebM, and AVI files while preserving your original video files untouched.
            </p>
          </div>

          {/* Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
              isDragging
                ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/30'
                : 'border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600'
            }`}
          >
            <Music className="mx-auto h-7 w-7 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <p className="mt-2 text-xs font-semibold text-slate-900 dark:text-white">
              Drop one or multiple videos here
            </p>
            <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
              MP4 · MOV · MKV · WebM · AVI
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-slate-950 dark:bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-blue-500"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                Add Videos
              </button>
              {initialVideoFile && !alreadyHasInitial && (
                <button
                  type="button"
                  onClick={() => addFiles([initialVideoFile])}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  <Plus className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                  Use Active Video
                </button>
              )}
            </div>
          </div>

          {/* Queued Files List */}
          {queuedFiles.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  Queued Videos ({queuedFiles.length})
                </span>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => setQueuedFiles([])}
                  className="text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-40"
                >
                  Clear All
                </button>
              </div>
              <ul className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                {queuedFiles.map((file, idx) => (
                  <li
                    key={`${file.name}-${file.size}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <Film className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                      <span className="truncate font-medium text-slate-900 dark:text-slate-100">
                        {file.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {formatBytes(file.size)}
                      </span>
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => handleRemoveFile(idx)}
                        aria-label={`Remove ${file.name}`}
                        className="rounded p-1 text-slate-400 hover:bg-red-50 dark:hover:bg-red-950/60 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Output Audio Format Selector */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
              Output Audio Format
            </label>
            <div className="grid grid-cols-3 gap-2">
              {FORMAT_LIST.map((fmt) => {
                const selected = format === fmt;
                const spec = AUDIO_FORMAT_SPECS[fmt];
                return (
                  <button
                    key={fmt}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleFormatChange(fmt)}
                    className={`rounded-xl border px-3 py-2 text-left transition-colors ${
                      selected
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700'
                    }`}
                  >
                    <p className="font-mono text-xs font-bold">{spec.label}</p>
                    <p
                      className={`text-[10px] ${
                        selected ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {spec.isLossless ? 'Lossless' : 'Compressed'}
                    </p>
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              {formatMeta.description}
            </p>
          </div>

          {/* Quality / Bitrate Selector */}
          <div className="space-y-2">
            <label
              htmlFor="audio-bitrate-select"
              className="block text-xs font-semibold text-slate-800 dark:text-slate-200"
            >
              Audio Quality &amp; Bitrate
            </label>
            <select
              id="audio-bitrate-select"
              value={bitrate}
              disabled={!formatMeta.supportsBitrate}
              onChange={(e) => setBitrate(normalizeAudioBitrate(e.target.value))}
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-medium text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none disabled:opacity-60"
            >
              {AUDIO_BITRATE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {formatMeta.supportsBitrate
                ? AUDIO_BITRATE_OPTIONS.find((o) => o.value === bitrate)?.hint
                : `${formatMeta.label} exports full lossless PCM/FLAC fidelity automatically.`}
            </p>
          </div>

          <button
            type="button"
            data-testid="audio-extract-start-btn"
            disabled={queuedFiles.length === 0 || isRunning}
            onClick={() => void handleStartExtraction()}
            className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {isRunning ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Extracting Audio…
              </>
            ) : (
              <>
                <Music className="h-4 w-4" aria-hidden="true" />
                Extract Audio ({queuedFiles.length || 0} {queuedFiles.length === 1 ? 'File' : 'Files'})
              </>
            )}
          </button>
        </div>

        {/* Right Status & Results Column */}
        <div className="min-w-0 space-y-5">
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-2xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 p-5"
            >
              <AlertTriangle className="h-5 w-5 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-slate-950 dark:text-white">
                  Audio Extraction Error
                </p>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{errorMsg}</p>
              </div>
            </div>
          )}

          {(isRunning || uploadProgress !== null) && (
            <AgentRuntimePanel
              agentName="Audio Extraction Pipeline Agent"
              headline={uploadMessage || jobEvent?.message || 'Processing audio batch…'}
              substatus={
                uploadProgress !== null
                  ? `Transferring source videos (${queuedFiles.length} queued)`
                  : `${readyItems.length} of ${Math.max(queuedFiles.length, jobEvent?.items.length ?? 0)} tracks ready`
              }
              progress={uploadProgress ?? jobEvent?.progress ?? 4}
              startedAt={jobEvent?.startedAt ?? clientStartedAt}
              status="running"
              steps={audioRuntimeSteps}
              queueItems={audioQueueItems}
              queueTitle="Audio Track Queue"
              logs={jobEvent?.logs && jobEvent.logs.length > 0 ? jobEvent.logs : uploadLogs}
              onCancel={() => void handleCancel()}
              testId="audio-runtime-panel"
            />
          )}

          {jobEvent && jobEvent.items.length > 0 ? (
            <div
              data-testid="audio-results-list"
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
                      Extraction Results
                    </p>
                    {!isRunning && (
                      <button
                        type="button"
                        data-testid="audio-trace-toggle"
                        onClick={() => setShowCompletedTrace((prev) => !prev)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                      >
                        <Terminal className="h-3 w-3 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
                        {showCompletedTrace ? 'Hide Runtime Trace' : 'Runtime Trace'}
                        {audioLastTs ? ` (${audioLastTs})` : ''}
                      </button>
                    )}
                  </div>
                  <h3 className="mt-0.5 text-base font-bold text-slate-950 dark:text-white">
                    {jobEvent.message}
                  </h3>
                </div>
                {jobEvent.zipDownloadUrl && readyItems.length > 0 && (
                  <a
                    href={jobEvent.zipDownloadUrl}
                    download
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-slate-950 dark:bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-blue-500 whitespace-nowrap"
                  >
                    <FileArchive className="h-4 w-4" aria-hidden="true" />
                    Download All ZIP ({readyItems.length})
                  </a>
                )}
              </div>

              {!isRunning && showCompletedTrace && (
                <AgentRuntimePanel
                  agentName="Audio Extraction Pipeline Agent"
                  headline={jobEvent.message}
                  progress={100}
                  startedAt={jobEvent.startedAt}
                  status={jobEvent.stage === 'failed' ? 'failed' : 'completed'}
                  steps={audioRuntimeSteps}
                  queueItems={audioQueueItems}
                  queueTitle="Processed Audio Tracks"
                  logs={jobEvent.logs}
                  compact
                  testId="audio-completed-trace"
                />
              )}

              <div className="space-y-3.5">
                {jobEvent.items.map((item) => (
                  <article
                    key={item.id}
                    data-testid="audio-result-card"
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="truncate text-sm font-bold text-slate-950 dark:text-white">
                            {item.outputFilename}
                          </h4>
                          {item.status === 'ready' && (
                            <span
                              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${
                                item.streamCopied
                                  ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300'
                                  : 'bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-blue-300'
                              }`}
                            >
                              <Check className="h-3 w-3" aria-hidden="true" />
                              {item.streamCopied ? 'Stream Copy (No Re-encode)' : `Encoded (${item.outputFormat.toUpperCase()})`}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          Source: {item.originalName}
                          {item.durationSec ? ` · ${formatDuration(item.durationSec)}` : ''}
                          {item.fileSizeBytes ? ` · ${formatBytes(item.fileSizeBytes)}` : ''}
                          {item.sampleRate ? ` · ${Math.round(item.sampleRate / 1000)} kHz` : ''}
                          {item.outputCodec ? ` · ${item.outputCodec.toUpperCase()}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.status === 'ready' && item.downloadUrl && (
                          <a
                            href={item.downloadUrl}
                            download={item.outputFilename}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            Download {item.outputFormat.toUpperCase()}
                          </a>
                        )}
                        {!isRunning && (
                          <button
                            type="button"
                            data-testid="audio-delete-btn"
                            disabled={deletingItemId === item.id}
                            onClick={() => void handleDeleteAudioItem(item.id)}
                            aria-label={`Delete ${item.outputFilename}`}
                            title="Remove extracted audio from session and ZIP download"
                            className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 hover:border-red-200 dark:hover:border-red-800 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-40 transition-colors"
                          >
                            {deletingItemId === item.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>

                    {item.status === 'ready' && item.previewUrl && (
                      <audio
                        controls
                        preload="metadata"
                        src={item.previewUrl}
                        aria-label={`Audio preview for ${item.outputFilename}`}
                        className="w-full h-10"
                      />
                    )}

                    {item.status === 'failed' && (
                      <p className="text-xs font-medium text-red-700 dark:text-red-400">
                        {item.error || 'Could not extract audio stream from this file.'}
                      </p>
                    )}

                    {(item.status === 'queued' || item.status === 'probing' || item.status === 'extracting') && (
                      <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                        {item.status === 'queued'
                          ? 'Waiting in queue…'
                          : item.status === 'probing'
                            ? 'Inspecting audio stream metadata…'
                            : 'Extracting audio track…'}
                      </p>
                    )}
                  </article>
                ))}
              </div>
            </div>
          ) : !isRunning ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 sm:p-10 text-center space-y-3">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
                <Music className="h-6 w-6" aria-hidden="true" />
              </div>
              <h3 className="text-base font-bold text-slate-950 dark:text-white">
                Extracted audio previews and downloads appear here
              </h3>
              <p className="mx-auto max-w-md text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Choose M4A or AAC with Auto quality to stream-copy AAC audio instantly without re-encoding, or convert batches to MP3, WAV, FLAC, or OGG with inline playback.
              </p>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
