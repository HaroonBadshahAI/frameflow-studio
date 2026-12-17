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
  Copy,
  Download,
  FileArchive,
  FileText,
  Languages,
  Loader2,
  Plus,
  Search,
  Subtitles,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  appendAgentLog,
  deriveTranscriptAgentSteps,
  formatElapsedMs,
} from '../lib/agentRuntime';
import { startBatchMediaJob } from '../lib/chunkedUpload';
import {
  exportTranscriptByFormat,
  formatVttTime,
  WHISPER_LANGUAGE_OPTIONS,
} from '../lib/subtitles';
import type {
  AgentLogEntry,
  AgentQueueItem,
  TranscriptBatchJobEvent,
  TranscriptCueItem,
  TranscriptExportFormat,
  TranscriptFileItem,
  TranscriptTrackItem,
} from '../types/extraction';
import { AgentRuntimePanel } from './AgentRuntimePanel';

interface TranscriptStudioProps {
  initialVideoFile?: File | null;
}

const EXPORT_FORMATS: Array<{ format: TranscriptExportFormat; label: string }> = [
  { format: 'txt', label: 'TXT' },
  { format: 'md', label: 'MD' },
  { format: 'srt', label: 'SRT' },
  { format: 'vtt', label: 'VTT' },
  { format: 'ass', label: 'ASS' },
  { format: 'csv', label: 'CSV' },
  { format: 'json', label: 'JSON' },
];

export function TranscriptStudio({ initialVideoFile }: TranscriptStudioProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const activeJobIdRef = useRef<string | null>(null);

  const [queuedFiles, setQueuedFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [mode, setMode] = useState<'auto' | 'whisper_only' | 'embedded_only'>('auto');
  const [language, setLanguage] = useState('auto');

  const [isRunning, setIsRunning] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadMessage, setUploadMessage] = useState<string | null>(null);
  const [clientStartedAt, setClientStartedAt] = useState<number | undefined>(undefined);
  const [uploadLogs, setUploadLogs] = useState<AgentLogEntry[]>([]);
  const [showCompletedTrace, setShowCompletedTrace] = useState(false);
  const [jobEvent, setJobEvent] = useState<TranscriptBatchJobEvent | null>(null);
  const [editableItems, setEditableItems] = useState<TranscriptFileItem[]>([]);
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);

  const [cueQuery, setCueQuery] = useState('');
  const [subtitleOnly, setSubtitleOnly] = useState(false);
  const [batchFormat, setBatchFormat] = useState<TranscriptExportFormat>('srt');
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);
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
        void fetch(`/api/transcript/jobs/${activeJobIdRef.current}`, {
          method: 'DELETE',
        }).catch(() => {});
      }
    };
  }, []);

  const addFiles = (incoming: FileList | File[]) => {
    const arr = Array.from(incoming);
    if (arr.length === 0) return;
    setErrorMsg(null);
    setQueuedFiles((prev) => {
      const seen = new Set(prev.map((f) => `${f.name}:${f.size}:${f.lastModified}`));
      const next = [...prev];
      for (const f of arr) {
        const key = `${f.name}:${f.size}:${f.lastModified}`;
        if (!seen.has(key) && next.length < 20) {
          seen.add(key);
          next.push(f);
        }
      }
      return next;
    });
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) addFiles(e.target.files);
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files) addFiles(e.dataTransfer.files);
  };

  const pollJobStatus = (jobId: string) => {
    clearPoll();
    let consecutiveFailures = 0;

    const checkOnce = async () => {
      try {
        const res = await fetch(`/api/transcript/jobs/${jobId}`);
        if (!res.ok) {
          consecutiveFailures++;
          if (consecutiveFailures >= 5) {
            clearPoll();
            setIsRunning(false);
            setErrorMsg('Lost connection while monitoring transcript extraction.');
          }
          return;
        }
        consecutiveFailures = 0;
        const data = (await res.json()) as TranscriptBatchJobEvent;
        setJobEvent(data);
        setEditableItems(data.items);
        setSelectedFileId((prev) => {
          if (prev && data.items.some((i) => i.id === prev)) return prev;
          const firstReady = data.items.find((i) => i.tracks.length > 0);
          return firstReady?.id ?? data.items[0]?.id ?? null;
        });

        if (
          data.stage === 'completed' ||
          data.stage === 'failed' ||
          data.stage === 'cancelled'
        ) {
          clearPoll();
          setIsRunning(false);
          if (data.stage === 'failed') {
            setErrorMsg(data.error || data.message || 'Subtitle & transcript extraction failed.');
          }
        }
      } catch {
        consecutiveFailures++;
        if (consecutiveFailures >= 5) {
          clearPoll();
          setIsRunning(false);
          setErrorMsg('Network interruption while monitoring transcript job.');
        }
      }
    };

    void checkOnce();
    pollTimerRef.current = window.setInterval(() => {
      void checkOnce();
    }, 550);
  };

  const handleStartExtraction = async () => {
    if (queuedFiles.length === 0 || isRunning) return;

    clearPoll();
    abortRef.current?.abort();
    if (activeJobIdRef.current) {
      void fetch(`/api/transcript/jobs/${activeJobIdRef.current}`, {
        method: 'DELETE',
      }).catch(() => {});
      activeJobIdRef.current = null;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    const startedAt = Date.now();
    const prepMessage = `Preparing ${queuedFiles.length} file${queuedFiles.length === 1 ? '' : 's'}…`;

    setErrorMsg(null);
    setJobEvent(null);
    setShowCompletedTrace(false);
    setClientStartedAt(startedAt);
    setUploadLogs(appendAgentLog([], prepMessage, 'info', 0));
    setEditableItems([]);
    setSelectedFileId(null);
    setIsRunning(true);
    setUploadProgress(5);
    setUploadMessage(prepMessage);

    try {
      const jobId = await startBatchMediaJob({
        files: queuedFiles,
        directEndpoint: '/api/transcript/jobs/start',
        chunkedEndpoint: '/api/transcript/jobs/chunked',
        extraFields: { language, mode },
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
      setErrorMsg(err instanceof Error ? err.message : 'Unable to start transcript extraction.');
    }
  };

  const handleCancel = async () => {
    abortRef.current?.abort();
    clearPoll();
    setIsRunning(false);
    setUploadProgress(null);
    setUploadMessage(null);
    if (activeJobIdRef.current) {
      await fetch(`/api/transcript/jobs/${activeJobIdRef.current}/cancel`, {
        method: 'POST',
      }).catch(() => {});
    }
  };

  const selectedFile = useMemo(
    () => editableItems.find((i) => i.id === selectedFileId) ?? editableItems[0] ?? null,
    [editableItems, selectedFileId]
  );

  const activeTrack: TranscriptTrackItem | null = useMemo(() => {
    if (!selectedFile || selectedFile.tracks.length === 0) return null;
    return (
      selectedFile.tracks.find((t) => t.id === selectedFile.activeTrackId) ??
      selectedFile.tracks[0]
    );
  }, [selectedFile]);

  const filteredCues = useMemo(() => {
    if (!activeTrack) return [];
    const q = cueQuery.trim().toLowerCase();
    if (!q) return activeTrack.cues;
    return activeTrack.cues.filter((c) => c.text.toLowerCase().includes(q));
  }, [activeTrack, cueQuery]);

  const handleSelectTrack = (fileId: string, trackId: string) => {
    setEditableItems((prev) =>
      prev.map((item) => (item.id === fileId ? { ...item, activeTrackId: trackId } : item))
    );
  };

  const handleUpdateCueText = (
    fileId: string,
    trackId: string,
    cueId: string,
    nextText: string
  ) => {
    setEditableItems((prev) =>
      prev.map((item) => {
        if (item.id !== fileId) return item;
        return {
          ...item,
          tracks: item.tracks.map((tr) => {
            if (tr.id !== trackId) return tr;
            return {
              ...tr,
              cues: tr.cues.map((c) => (c.id === cueId ? { ...c, text: nextText } : c)),
            };
          }),
        };
      })
    );
  };

  const handleDeleteCue = (fileId: string, trackId: string, cueId: string) => {
    setEditableItems((prev) =>
      prev.map((item) => {
        if (item.id !== fileId) return item;
        return {
          ...item,
          tracks: item.tracks.map((tr) =>
            tr.id === trackId
              ? { ...tr, cues: tr.cues.filter((c) => c.id !== cueId) }
              : tr
          ),
        };
      })
    );
  };

  const handleDeleteFileItem = async (itemId: string) => {
    if (deletingItemId || isRunning) return;
    setDeletingItemId(itemId);
    setErrorMsg(null);
    try {
      if (jobEvent?.jobId) {
        const res = await fetch(
          `/api/transcript/jobs/${jobEvent.jobId}/items/${encodeURIComponent(itemId)}`,
          { method: 'DELETE' }
        );
        if (res.ok) {
          const payload = (await res.json()) as TranscriptBatchJobEvent;
          setJobEvent(payload);
        }
      }
      setEditableItems((prev) => {
        const next = prev.filter((item) => item.id !== itemId);
        setSelectedFileId((curr) =>
          curr === itemId ? (next[0]?.id ?? null) : curr
        );
        return next;
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to remove transcript file.'
      );
    } finally {
      setDeletingItemId(null);
    }
  };

  const isCleanCapableFormat = (fmt: TranscriptExportFormat) =>
    fmt === 'txt' || fmt === 'md' || fmt === 'csv' || fmt === 'json';

  const triggerSingleExport = (
    fmt: TranscriptExportFormat,
    overrideSubtitleOnly?: boolean
  ) => {
    if (!selectedFile || !activeTrack) return;
    const useClean = overrideSubtitleOnly ?? subtitleOnly;
    const exported = exportTranscriptByFormat(activeTrack.cues, fmt, {
      title: selectedFile.originalName,
      language: activeTrack.language,
      source: activeTrack.source,
      durationSec: selectedFile.durationSec,
      subtitleOnly: useClean,
    });
    const base =
      selectedFile.originalName
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .slice(0, 48) || 'transcript';
    const suffix = useClean && isCleanCapableFormat(fmt) ? '_clean' : '';
    const blob = new Blob([exported.content], { type: exported.mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${base}${suffix}.${exported.extension}`;
    document.body.appendChild(link);
    link.click();
    window.setTimeout(() => {
      link.remove();
      URL.revokeObjectURL(url);
    }, 1000);
  };

  const handleCopyTranscript = async (
    fmt: TranscriptExportFormat,
    overrideSubtitleOnly?: boolean
  ) => {
    if (!selectedFile || !activeTrack) return;
    const useClean = overrideSubtitleOnly ?? subtitleOnly;
    const exported = exportTranscriptByFormat(activeTrack.cues, fmt, {
      title: selectedFile.originalName,
      language: activeTrack.language,
      source: activeTrack.source,
      durationSec: selectedFile.durationSec,
      subtitleOnly: useClean,
    });
    try {
      await navigator.clipboard.writeText(exported.content);
      setCopiedNotice(
        useClean && isCleanCapableFormat(fmt)
          ? `Copied Clean ${fmt.toUpperCase()}`
          : `Copied ${fmt.toUpperCase()}`
      );
      window.setTimeout(() => setCopiedNotice(null), 2000);
    } catch {
      setErrorMsg('Clipboard access was denied by browser permissions.');
    }
  };

  const handleExportBatchZip = async () => {
    const entries = editableItems
      .filter((item) => item.status === 'ready' && item.tracks.length > 0)
      .map((item) => {
        const track =
          item.tracks.find((t) => t.id === item.activeTrackId) ?? item.tracks[0];
        return {
          title: item.originalName,
          language: track.language,
          source: track.source,
          durationSec: item.durationSec,
          cues: track.cues,
        };
      });

    if (entries.length === 0) return;

    try {
      const res = await fetch('/api/transcript/export-zip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          format: batchFormat,
          subtitleOnly,
          entries,
        }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || 'Could not export transcript ZIP.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const cleanSuffix =
        subtitleOnly && isCleanCapableFormat(batchFormat) ? '_clean' : '';
      link.download = `transcripts_${batchFormat}${cleanSuffix}_bundle.zip`;
      document.body.appendChild(link);
      link.click();
      window.setTimeout(() => {
        link.remove();
        URL.revokeObjectURL(url);
      }, 1000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Batch export failed.');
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

  const readyCount = editableItems.filter(
    (i) => i.status === 'ready' && i.tracks.length > 0
  ).length;

  const transcriptRuntimeSteps = useMemo(
    () => deriveTranscriptAgentSteps(jobEvent, uploadProgress, queuedFiles.length),
    [jobEvent, queuedFiles.length, uploadProgress]
  );

  const transcriptQueueItems = useMemo<AgentQueueItem[]>(() => {
    if (jobEvent && jobEvent.items.length > 0) {
      return jobEvent.items.map((item) => ({
        id: item.id,
        label: item.originalName,
        metric:
          item.status === 'ready'
            ? `${item.tracks[0]?.cues.length ?? 0} cues`
            : item.status === 'failed'
              ? 'Failed'
              : item.status === 'transcribing'
                ? 'Whisper ASR'
                : item.status === 'probing'
                  ? 'Probing'
                  : 'Queued',
        status:
          item.status === 'ready'
            ? 'done'
            : item.status === 'failed'
              ? 'failed'
              : item.status === 'transcribing' || item.status === 'probing'
                ? 'active'
                : 'remaining',
      }));
    }
    return queuedFiles.map((f, idx) => ({
      id: `queued-tr-${idx}-${f.name}`,
      label: f.name,
      metric: uploadProgress !== null ? 'Uploading' : 'Queued',
      status: uploadProgress !== null && idx === 0 ? 'active' : 'remaining',
    }));
  }, [jobEvent, queuedFiles, uploadProgress]);

  const transcriptLastTs = useMemo(() => {
    const logs = jobEvent?.logs;
    if (logs && logs.length > 0) return logs[logs.length - 1].ts;
    if (jobEvent?.startedAt) return formatElapsedMs(Math.max(0, Date.now() - jobEvent.startedAt));
    return undefined;
  }, [jobEvent]);

  return (
    <section id="transcript-studio" className="space-y-6">
      <input
        ref={fileInputRef}
        id="transcript-files-input"
        type="file"
        multiple
        accept=".mp4,.mov,.mkv,.webm,.avi,.m4v,.mp3,.wav,.m4a,.aac,.flac,.ogg,.srt,.vtt,.ass,.ssa,video/*,audio/*"
        onChange={handleFileChange}
        className="hidden"
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[380px_minmax(0,1fr)] lg:items-start">
        {/* Left Source & Model Controls */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-5">
          <div>
            <p className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
              Subtitles &amp; Local Speech Recognition
            </p>
            <h2 className="mt-1 text-lg font-bold text-slate-950 dark:text-white">
              Extract tracks or transcribe speech offline
            </h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Detects embedded MKV/MP4 subtitle streams automatically and runs local open-source Whisper speech recognition on audio or video files.
            </p>
          </div>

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
            <Subtitles className="mx-auto h-7 w-7 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <p className="mt-2 text-xs font-semibold text-slate-900 dark:text-white">
              Drop videos, audio, or .srt/.vtt/.ass files
            </p>
            <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
              MP4 · MOV · MKV · MP3 · WAV · FLAC · SRT · VTT
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-slate-950 dark:bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-blue-500"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                Add Media Files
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

          {queuedFiles.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  Queued Files ({queuedFiles.length})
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
              <ul className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
                {queuedFiles.map((file, idx) => (
                  <li
                    key={`${file.name}-${file.size}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 px-3 py-1.5 text-xs"
                  >
                    <span className="truncate font-medium text-slate-900 dark:text-slate-100">
                      {file.name}
                    </span>
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() =>
                        setQueuedFiles((prev) => prev.filter((_, i) => i !== idx))
                      }
                      aria-label={`Remove ${file.name}`}
                      className="rounded p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Extraction Mode */}
          <div className="space-y-2">
            <label
              htmlFor="transcript-mode-select"
              className="block text-xs font-semibold text-slate-800 dark:text-slate-200"
            >
              Extraction Strategy
            </label>
            <select
              id="transcript-mode-select"
              value={mode}
              onChange={(e) =>
                setMode(
                  e.target.value === 'whisper_only' || e.target.value === 'embedded_only'
                    ? e.target.value
                    : 'auto'
                )
              }
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-medium text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
            >
              <option value="auto">Auto (Embedded Tracks + Local Whisper Speech)</option>
              <option value="whisper_only">Local Speech Recognition Only (Whisper)</option>
              <option value="embedded_only">Embedded Subtitle Tracks Only</option>
            </select>
          </div>

          {/* Language Selection */}
          <div className="space-y-2">
            <label
              htmlFor="transcript-language-select"
              className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200"
            >
              <Languages className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              Speech Language
            </label>
            <select
              id="transcript-language-select"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-medium text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
            >
              {WHISPER_LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            data-testid="transcript-extract-btn"
            disabled={queuedFiles.length === 0 || isRunning}
            onClick={() => void handleStartExtraction()}
            className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {isRunning ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Extracting Transcripts…
              </>
            ) : (
              <>
                <FileText className="h-4 w-4" aria-hidden="true" />
                Extract Subtitles &amp; Transcripts
              </>
            )}
          </button>
        </div>

        {/* Right Interactive Cue Editor & Exporter */}
        <div className="min-w-0 space-y-5">
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-2xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 p-5"
            >
              <AlertTriangle className="h-5 w-5 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />
              <div>
                <p className="text-sm font-bold text-slate-950 dark:text-white">
                  Transcript Extraction Notice
                </p>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{errorMsg}</p>
              </div>
            </div>
          )}

          {(isRunning || uploadProgress !== null) && (
            <AgentRuntimePanel
              agentName="Subtitle & Whisper ASR Agent"
              headline={uploadMessage || jobEvent?.message || 'Processing transcript batch…'}
              substatus={
                uploadProgress !== null
                  ? `Uploading ${queuedFiles.length} media file${queuedFiles.length === 1 ? '' : 's'}`
                  : `${readyCount} of ${Math.max(queuedFiles.length, jobEvent?.items.length ?? 0)} transcribed`
              }
              progress={uploadProgress ?? jobEvent?.progress ?? 4}
              startedAt={jobEvent?.startedAt ?? clientStartedAt}
              status="running"
              steps={transcriptRuntimeSteps}
              queueItems={transcriptQueueItems}
              queueTitle="Transcription Queue"
              logs={jobEvent?.logs && jobEvent.logs.length > 0 ? jobEvent.logs : uploadLogs}
              onCancel={() => void handleCancel()}
              testId="transcript-runtime-panel"
            />
          )}

          {editableItems.length > 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
              {/* File Tabs + Batch Export Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
                <div className="flex flex-wrap items-center gap-1.5">
                  {editableItems.map((item) => {
                    const active = selectedFile?.id === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`inline-flex items-center rounded-xl border transition-colors ${
                          active
                            ? 'border-slate-950 dark:border-blue-600 bg-slate-950 dark:bg-blue-600 text-white'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedFileId(item.id)}
                          className="min-h-[36px] pl-3 pr-1.5 py-1.5 text-xs font-semibold max-w-[180px] truncate text-left"
                        >
                          {item.originalName}
                        </button>
                        {!isRunning && (
                          <button
                            type="button"
                            data-testid="transcript-delete-file-btn"
                            disabled={deletingItemId === item.id}
                            onClick={() => void handleDeleteFileItem(item.id)}
                            aria-label={`Remove ${item.originalName}`}
                            title="Remove file from transcript results and batch ZIP"
                            className={`mr-1 flex h-6 w-6 items-center justify-center rounded-lg transition-colors disabled:opacity-40 ${
                              active
                                ? 'text-slate-300 hover:bg-white/15 hover:text-white'
                                : 'text-slate-400 hover:bg-red-50 dark:hover:bg-red-950/60 hover:text-red-600 dark:hover:text-red-400'
                            }`}
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {!isRunning && jobEvent && (
                    <button
                      type="button"
                      data-testid="transcript-trace-toggle"
                      onClick={() => setShowCompletedTrace((prev) => !prev)}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
                    >
                      <Terminal className="h-3 w-3 text-blue-600 dark:text-cyan-400" aria-hidden="true" />
                      {showCompletedTrace ? 'Hide Runtime Trace' : 'Runtime Trace'}
                      {transcriptLastTs ? ` (${transcriptLastTs})` : ''}
                    </button>
                  )}
                </div>

                {readyCount > 0 && (
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      aria-label="Batch ZIP export format"
                      value={batchFormat}
                      onChange={(e) => setBatchFormat(e.target.value as TranscriptExportFormat)}
                      className="min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 font-mono text-xs font-semibold text-slate-800 dark:text-slate-100"
                    >
                      {EXPORT_FORMATS.map((f) => (
                        <option key={f.format} value={f.format}>
                          {subtitleOnly && isCleanCapableFormat(f.format)
                            ? `${f.label} (Clean)`
                            : f.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => void handleExportBatchZip()}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-slate-950 dark:bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-blue-500 whitespace-nowrap"
                    >
                      <FileArchive className="h-3.5 w-3.5" aria-hidden="true" />
                      Batch ZIP ({readyCount})
                    </button>
                  </div>
                )}
              </div>

              {!isRunning && showCompletedTrace && jobEvent && (
                <AgentRuntimePanel
                  agentName="Subtitle & Whisper ASR Agent"
                  headline={jobEvent.message}
                  progress={100}
                  startedAt={jobEvent.startedAt}
                  status={jobEvent.stage === 'failed' ? 'failed' : 'completed'}
                  steps={transcriptRuntimeSteps}
                  queueItems={transcriptQueueItems}
                  queueTitle="Processed Media Tracks"
                  logs={jobEvent.logs}
                  compact
                  testId="transcript-completed-trace"
                />
              )}

              {selectedFile && selectedFile.status === 'failed' ? (
                <p className="text-xs font-medium text-red-700 dark:text-red-400">
                  {selectedFile.error || 'Could not extract tracks from this file.'}
                </p>
              ) : selectedFile && activeTrack ? (
                <div className="space-y-4">
                  {/* Track Switcher & Timestamp Mode */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {selectedFile.tracks.map((tr) => (
                        <button
                          key={tr.id}
                          type="button"
                          onClick={() => handleSelectTrack(selectedFile.id, tr.id)}
                          className={`min-h-[34px] rounded-lg border px-3 text-xs font-semibold transition-colors ${
                            tr.id === activeTrack.id
                              ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                              : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          {tr.label} ({tr.cues.length})
                        </button>
                      ))}
                    </div>

                    <div
                      role="radiogroup"
                      aria-label="Timestamp export mode"
                      className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/80 p-1"
                    >
                      <button
                        type="button"
                        role="radio"
                        aria-checked={!subtitleOnly}
                        data-testid="timestamp-mode-with"
                        onClick={() => setSubtitleOnly(false)}
                        className={`min-h-[30px] rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                          !subtitleOnly
                            ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        With Timestamps
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={subtitleOnly}
                        data-testid="timestamp-mode-clean"
                        onClick={() => setSubtitleOnly(true)}
                        className={`min-h-[30px] rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                          subtitleOnly
                            ? 'bg-blue-600 text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        Without Timestamps (Clean)
                      </button>
                    </div>
                  </div>

                  {/* Export Buttons + Copy + Search Bar */}
                  <div className="space-y-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          data-testid="download-clean-subtitle-btn"
                          onClick={() => triggerSingleExport('txt', true)}
                          className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-emerald-600/30 dark:border-emerald-500/40 bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors"
                          title="Download plain clean subtitle text without any timestamps"
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          Clean Subtitle (.txt)
                        </button>
                        {EXPORT_FORMATS.map((fmt) => (
                          <button
                            key={fmt.format}
                            type="button"
                            data-testid={`export-format-${fmt.format}`}
                            onClick={() => triggerSingleExport(fmt.format)}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 font-mono text-xs font-semibold text-slate-800 dark:text-slate-100 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400"
                          >
                            <Download className="h-3 w-3" aria-hidden="true" />
                            {fmt.label}
                          </button>
                        ))}
                        <button
                          type="button"
                          data-testid="copy-transcript-btn"
                          onClick={() => void handleCopyTranscript('txt')}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700"
                        >
                          {copiedNotice ? (
                            <>
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              {copiedNotice}
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                              {subtitleOnly ? 'Copy Clean Text' : 'Copy Text'}
                            </>
                          )}
                        </button>
                      </div>

                      <div className="relative sm:w-56">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                        <input
                          type="text"
                          value={cueQuery}
                          onChange={(e) => setCueQuery(e.target.value)}
                          placeholder="Filter segments…"
                          aria-label="Filter transcript segments"
                          className="w-full min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                    </div>

                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {subtitleOnly
                        ? 'Clean mode active: TXT, MD, CSV, JSON, Copy, and Batch ZIP omit all timestamps. SRT, VTT, and ASS keep cue timings required by media players.'
                        : 'With Timestamps active for TXT, MD, CSV, and JSON — or click Clean Subtitle (.txt) anytime for timestamp-free text.'}
                    </p>
                  </div>

                  {/* Editable Cues List */}
                  <div
                    data-testid="transcript-cues-list"
                    className="max-h-[460px] space-y-2 overflow-y-auto pr-1"
                  >
                    {filteredCues.map((cue: TranscriptCueItem, idx: number) => (
                      <div
                        key={cue.id}
                        className="flex flex-col gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3 sm:flex-row sm:items-start"
                      >
                        <div className="flex items-center justify-between gap-2 sm:w-48 shrink-0">
                          <span className="font-mono text-[11px] font-semibold text-blue-600 dark:text-blue-400 tabular-nums">
                            #{idx + 1} · {formatVttTime(cue.startSec).slice(0, 8)} →{' '}
                            {formatVttTime(cue.endSec).slice(0, 8)}
                          </span>
                        </div>
                        <textarea
                          rows={1}
                          value={cue.text}
                          aria-label={`Edit subtitle segment ${idx + 1}`}
                          onChange={(e) =>
                            handleUpdateCueText(
                              selectedFile.id,
                              activeTrack.id,
                              cue.id,
                              e.target.value
                            )
                          }
                          className="flex-1 resize-y rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            handleDeleteCue(selectedFile.id, activeTrack.id, cue.id)
                          }
                          aria-label={`Delete segment ${idx + 1}`}
                          className="self-end sm:self-start rounded-lg p-1.5 text-slate-400 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                    {filteredCues.length === 0 && (
                      <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                        No segments match &quot;{cueQuery}&quot;.
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Waiting for subtitle or speech recognition results…
                </p>
              )}
            </div>
          ) : !isRunning ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 sm:p-10 text-center space-y-3">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
                <Subtitles className="h-6 w-6" aria-hidden="true" />
              </div>
              <h3 className="text-base font-bold text-slate-950 dark:text-white">
                Editable transcripts &amp; multi-format exports appear here
              </h3>
              <p className="mx-auto max-w-md text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Upload a video, audio recording, or subtitle file to edit cues inline and export in TXT, Markdown, SRT, VTT, ASS, CSV, JSON, or batch ZIP.
              </p>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
