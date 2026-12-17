import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ZipArchive } from 'archiver';
import type { Response } from 'express';
import {
  exportTranscriptByFormat,
  parseSubtitleText,
} from '../lib/subtitles.ts';
import { appendAgentLog } from '../lib/agentRuntime.ts';
import type {
  AgentLogEntry,
  TranscriptBatchJobEvent,
  TranscriptCueItem,
  TranscriptExportFormat,
  TranscriptFileItem,
  TranscriptTrackItem,
} from '../types/extraction.ts';
import { extractEmbeddedSubtitles, probeVideoStreamInfo } from './videoCropper.ts';

const TRANSCRIPT_TEMP_ROOT = path.join(os.tmpdir(), 'scene-extractor-transcript-jobs');
const WHISPER_CACHE_DIR = path.join(os.tmpdir(), 'scene-extractor-whisper-cache');
const TRANSCRIPT_JOB_TTL_MS = 25 * 60 * 1000;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TranscriptExtractionMode = 'auto' | 'whisper_only' | 'embedded_only';

export interface TranscriptSourceInput {
  inputPath: string;
  originalName: string;
  cleanupDir?: string;
}

interface InternalTranscriptItem extends TranscriptFileItem {
  inputPath: string;
  cleanupDir?: string;
}

export interface TranscriptBatchJobRecord {
  jobId: string;
  jobDir: string;
  cancelled: boolean;
  activeChild?: ChildProcess;
  cleanupTimer?: NodeJS.Timeout;
  mode: TranscriptExtractionMode;
  requestedLanguage: string;
  items: InternalTranscriptItem[];
  latestEvent: TranscriptBatchJobEvent;
}

const transcriptJobs = new Map<string, TranscriptBatchJobRecord>();

const SUBTITLE_EXTENSIONS = new Set(['.srt', '.vtt', '.ass', '.ssa']);
const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg']);

function detectMediaKind(filename: string): 'video' | 'audio' | 'subtitle' {
  const ext = path.extname(filename).toLowerCase();
  if (SUBTITLE_EXTENSIONS.has(ext)) return 'subtitle';
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio';
  return 'video';
}

function ensureTranscriptRoot(): void {
  fs.mkdirSync(TRANSCRIPT_TEMP_ROOT, { recursive: true });
  fs.mkdirSync(WHISPER_CACHE_DIR, { recursive: true });
}

function sanitizeEventItems(items: InternalTranscriptItem[]): TranscriptFileItem[] {
  return items.map((item) => ({
    id: item.id,
    originalName: item.originalName,
    mediaKind: item.mediaKind,
    status: item.status,
    progress: item.progress,
    message: item.message,
    detectedLanguage: item.detectedLanguage,
    requestedLanguage: item.requestedLanguage,
    durationSec: item.durationSec,
    tracks: item.tracks,
    activeTrackId: item.activeTrackId,
    error: item.error,
  }));
}

function syncTranscriptSnapshot(
  job: TranscriptBatchJobRecord,
  patch?: Partial<TranscriptBatchJobEvent>,
  explicitLevel?: AgentLogEntry['level']
): void {
  const startedAt = job.latestEvent.startedAt ?? Date.now();
  const elapsedMs = Math.max(0, Date.now() - startedAt);
  const nextLevel: AgentLogEntry['level'] =
    explicitLevel ??
    (patch?.stage === 'completed'
      ? 'done'
      : patch?.stage === 'failed' || patch?.stage === 'cancelled'
        ? 'warn'
        : 'info');
  const nextLogs = patch?.message
    ? appendAgentLog(job.latestEvent.logs, patch.message, nextLevel, elapsedMs)
    : job.latestEvent.logs;

  job.latestEvent = {
    ...job.latestEvent,
    ...patch,
    jobId: job.jobId,
    startedAt,
    logs: nextLogs,
    items: sanitizeEventItems(job.items),
  };
}

function scheduleTranscriptCleanup(
  job: TranscriptBatchJobRecord,
  delayMs = TRANSCRIPT_JOB_TTL_MS
): void {
  if (job.cleanupTimer) clearTimeout(job.cleanupTimer);
  job.cleanupTimer = setTimeout(() => {
    deleteTranscriptBatchJob(job.jobId);
  }, delayMs);
  job.cleanupTimer.unref();
}

function cleanupInputArtifacts(item: InternalTranscriptItem): void {
  try {
    fs.rmSync(item.inputPath, { force: true });
  } catch {
    // Ignore
  }
  if (item.cleanupDir) {
    try {
      fs.rmSync(item.cleanupDir, { recursive: true, force: true });
    } catch {
      // Ignore
    }
  }
}

interface WhisperChunk {
  timestamp?: [number | null, number | null];
  text?: string;
}

interface WhisperResult {
  text?: string;
  chunks?: WhisperChunk[];
}

interface WhisperPipelineHandle {
  (
    audio: Float32Array,
    options: Record<string, unknown>
  ): Promise<WhisperResult>;
  processor: (audio: Float32Array) => Promise<Record<string, unknown>>;
  model: {
    generate: (inputs: Record<string, unknown>) => Promise<{ data?: ArrayLike<number | bigint> }>;
    generation_config?: {
      decoder_start_token_id?: number;
      lang_to_id?: Record<string, number>;
    };
  };
}

let whisperPipelinePromise: Promise<WhisperPipelineHandle> | null = null;
let tensorCtorCached: (new (type: string, data: BigInt64Array, dims: number[]) => unknown) | null = null;

async function getWhisperPipeline(): Promise<WhisperPipelineHandle> {
  if (!whisperPipelinePromise) {
    whisperPipelinePromise = (async () => {
      const transformers = await import('@huggingface/transformers');
      transformers.env.cacheDir = WHISPER_CACHE_DIR;
      transformers.env.allowLocalModels = true;
      tensorCtorCached = transformers.Tensor as unknown as typeof tensorCtorCached;

      const pipe = await transformers.pipeline(
        'automatic-speech-recognition',
        'onnx-community/whisper-tiny',
        { dtype: 'q8' }
      );
      return pipe as unknown as WhisperPipelineHandle;
    })();
  }
  try {
    return await whisperPipelinePromise;
  } catch (err) {
    whisperPipelinePromise = null;
    throw err;
  }
}

async function detectWhisperLanguage(
  asr: WhisperPipelineHandle,
  float32: Float32Array
): Promise<string> {
  try {
    const startToken = asr.model.generation_config?.decoder_start_token_id;
    const langToId = asr.model.generation_config?.lang_to_id;
    if (typeof startToken !== 'number' || !langToId || !tensorCtorCached) {
      return 'en';
    }

    const slice = float32.subarray(0, Math.min(float32.length, 16000 * 30));
    const inputs = await asr.processor(slice);
    const decoderInputIds = new tensorCtorCached(
      'int64',
      BigInt64Array.from([BigInt(startToken)]),
      [1, 1]
    );
    const generated = await asr.model.generate({
      ...inputs,
      max_new_tokens: 1,
      decoder_input_ids: decoderInputIds,
    });

    const predictedId = Number(generated.data?.[1] ?? generated.data?.[0]);
    if (!Number.isFinite(predictedId)) return 'en';

    for (const [token, tokenId] of Object.entries(langToId)) {
      if (tokenId === predictedId) {
        const cleaned = token.replace(/^<\|/, '').replace(/\|>$/, '').trim();
        if (cleaned) return cleaned;
      }
    }
    return 'en';
  } catch {
    return 'en';
  }
}

function decodeAudioToFloat32File(
  job: TranscriptBatchJobRecord,
  inputPath: string,
  pcmOutputPath: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (job.cancelled) {
      reject(new Error('Job cancelled'));
      return;
    }

    const args = [
      '-v',
      'error',
      '-y',
      '-i',
      inputPath,
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-f',
      'f32le',
      pcmOutputPath,
    ];

    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    job.activeChild = child;

    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 4096) stderr += chunk.toString('utf8');
    });

    const timeout = setTimeout(() => {
      if (!child.killed) child.kill('SIGKILL');
    }, 3 * 60 * 1000);

    child.on('error', (err) => {
      clearTimeout(timeout);
      job.activeChild = undefined;
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timeout);
      job.activeChild = undefined;
      if (job.cancelled) {
        reject(new Error('Transcription cancelled.'));
        return;
      }
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(stderr.trim() || `Audio decode exited with code ${code}`));
      }
    });
  });
}

function normalizeWhisperCues(
  result: WhisperResult,
  audioDurationSec: number
): TranscriptCueItem[] {
  const chunks = Array.isArray(result.chunks) ? result.chunks : [];
  const cues: TranscriptCueItem[] = [];

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const text = (chunk.text ?? '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const rawStart = typeof chunk.timestamp?.[0] === 'number' ? chunk.timestamp[0] : 0;
    const nextStart =
      typeof chunks[i + 1]?.timestamp?.[0] === 'number'
        ? chunks[i + 1].timestamp![0]!
        : audioDurationSec;
    const rawEnd =
      typeof chunk.timestamp?.[1] === 'number'
        ? chunk.timestamp[1]
        : Math.max(rawStart + 0.8, nextStart);

    const startSec = Number(Math.max(0, rawStart).toFixed(3));
    const endSec = Number(Math.max(startSec + 0.35, rawEnd).toFixed(3));

    cues.push({
      id: `whisper-cue-${cues.length + 1}`,
      startSec,
      endSec,
      text,
    });
  }

  if (cues.length === 0 && typeof result.text === 'string' && result.text.trim()) {
    cues.push({
      id: 'whisper-cue-1',
      startSec: 0,
      endSec: Number(Math.max(1, audioDurationSec).toFixed(3)),
      text: result.text.trim(),
    });
  }

  return cues;
}

async function processTranscriptItem(
  job: TranscriptBatchJobRecord,
  item: InternalTranscriptItem,
  idx: number,
  total: number
): Promise<void> {
  item.status = 'probing';
  item.progress = 10;
  item.message = `Inspecting "${item.originalName}"…`;
  syncTranscriptSnapshot(job, {
    stage: 'processing',
    progress: Math.round((idx / total) * 100),
    message: item.message,
  });

  if (item.mediaKind === 'subtitle') {
    const rawText = fs.readFileSync(item.inputPath, 'utf8');
    const cues = parseSubtitleText(rawText);
    if (cues.length === 0) {
      throw new Error('Could not find valid timed subtitle cues in this file.');
    }
    const track: TranscriptTrackItem = {
      id: `uploaded-${crypto.randomUUID().slice(0, 8)}`,
      label: item.originalName,
      language: job.requestedLanguage === 'auto' ? 'und' : job.requestedLanguage,
      source: 'uploaded',
      cues,
    };
    item.tracks = [track];
    item.activeTrackId = track.id;
    item.detectedLanguage = track.language;
    item.durationSec = cues[cues.length - 1]?.endSec;
    item.status = 'ready';
    item.progress = 100;
    item.message = `Parsed ${cues.length} subtitle segments.`;
    return;
  }

  const tracks: TranscriptTrackItem[] = [];
  let hasAudioStream = item.mediaKind === 'audio';

  if (item.mediaKind === 'video') {
    try {
      const info = await probeVideoStreamInfo(item.inputPath);
      item.durationSec = Number(info.durationSec.toFixed(2));
      hasAudioStream = info.hasAudio;
    } catch {
      // Fallback: still attempt embedded extraction and audio decode
      hasAudioStream = true;
    }

    if (job.mode !== 'whisper_only') {
      const embedded = await extractEmbeddedSubtitles(item.inputPath);
      for (const emb of embedded) {
        tracks.push({
          id: emb.id,
          label: `${emb.label} (Embedded)`,
          language: emb.language,
          source: 'embedded',
          cues: emb.cues,
        });
      }
      if (embedded.length > 0) {
        syncTranscriptSnapshot(
          job,
          {
            stage: 'processing',
            message: `✓ Extracted ${embedded.length} embedded subtitle track${embedded.length === 1 ? '' : 's'} from "${item.originalName}"`,
          },
          'done'
        );
      }
    }
  }

  if (job.cancelled) return;

  const shouldRunWhisper =
    job.mode !== 'embedded_only' && hasAudioStream;

  if (shouldRunWhisper) {
    item.status = 'transcribing';
    item.progress = 35;
    item.message = `Decoding audio & running local speech recognition on "${item.originalName}"…`;
    syncTranscriptSnapshot(job, {
      stage: 'processing',
      progress: Math.round(((idx + 0.35) / total) * 100),
      message: item.message,
    });

    const pcmPath = path.join(job.jobDir, `${item.id}_16k.f32`);
    try {
      await decodeAudioToFloat32File(job, item.inputPath, pcmPath);
      if (job.cancelled) return;

      const rawBuf = fs.readFileSync(pcmPath);
      const aligned = new Uint8Array(rawBuf.byteLength);
      aligned.set(rawBuf);
      const float32 = new Float32Array(aligned.buffer);
      const audioDurationSec = float32.length / 16000;
      if (!item.durationSec && audioDurationSec > 0) {
        item.durationSec = Number(audioDurationSec.toFixed(2));
      }

      if (float32.length >= 1600) {
        const asr = await getWhisperPipeline();
        if (job.cancelled) return;

        const chosenLanguage =
          job.requestedLanguage === 'auto'
            ? await detectWhisperLanguage(asr, float32)
            : job.requestedLanguage;

        item.detectedLanguage = chosenLanguage;
        item.progress = 68;
        item.message = `Transcribing spoken audio (${chosenLanguage.toUpperCase()})…`;
        syncTranscriptSnapshot(job, {
          stage: 'processing',
          progress: Math.round(((idx + 0.65) / total) * 100),
          message: item.message,
        });

        const result = await asr(float32, {
          language: chosenLanguage,
          task: 'transcribe',
          return_timestamps: true,
          chunk_length_s: 30,
          stride_length_s: 5,
        });

        const cues = normalizeWhisperCues(result, audioDurationSec);
        if (cues.length > 0) {
          tracks.push({
            id: `whisper-${crypto.randomUUID().slice(0, 8)}`,
            label: `Speech Transcript (${chosenLanguage.toUpperCase()})`,
            language: chosenLanguage,
            source: 'whisper',
            cues,
          });
        }
      }
    } catch (speechErr) {
      if (tracks.length === 0) {
        throw speechErr;
      }
    } finally {
      try {
        fs.rmSync(pcmPath, { force: true });
      } catch {
        // Ignore
      }
    }
  }

  if (tracks.length === 0) {
    throw new Error(
      job.mode === 'embedded_only'
        ? 'No embedded text subtitle tracks were found in this media file.'
        : 'No spoken speech or embedded subtitle tracks were detected in this file.'
    );
  }

  item.tracks = tracks;
  item.activeTrackId = tracks[0].id;
  if (!item.detectedLanguage) {
    item.detectedLanguage = tracks[0].language;
  }
  item.status = 'ready';
  item.progress = 100;
  item.message = `${tracks.length} track${tracks.length === 1 ? '' : 's'} ready (${tracks[0].cues.length} cues).`;
}

async function runTranscriptBatchJob(job: TranscriptBatchJobRecord): Promise<void> {
  const total = job.items.length;

  for (let idx = 0; idx < total; idx++) {
    if (job.cancelled) break;
    const item = job.items[idx];
    try {
      await processTranscriptItem(job, item, idx, total);
      syncTranscriptSnapshot(
        job,
        {
          stage: 'processing',
          progress: Math.round(((idx + 1) / total) * 100),
          message: `✓ Ready: "${item.originalName}" (${item.tracks[0]?.cues.length ?? 0} timed cues)`,
        },
        'done'
      );
    } catch (err) {
      item.status = 'failed';
      item.progress = 0;
      item.error = err instanceof Error ? err.message : 'Transcript extraction failed.';
      item.message = item.error;
      syncTranscriptSnapshot(
        job,
        {
          stage: 'processing',
          progress: Math.round(((idx + 1) / total) * 100),
          message: `! "${item.originalName}": ${item.error}`,
        },
        'warn'
      );
    } finally {
      cleanupInputArtifacts(item);
    }
  }

  if (job.cancelled) {
    syncTranscriptSnapshot(job, {
      stage: 'cancelled',
      progress: 0,
      message: 'Transcript extraction cancelled.',
    });
    return;
  }

  const readyCount = job.items.filter((i) => i.status === 'ready').length;
  if (readyCount === 0) {
    syncTranscriptSnapshot(job, {
      stage: 'failed',
      progress: 100,
      message: 'No subtitles or transcripts could be extracted.',
      error: job.items[0]?.error || 'Extraction failed for all uploaded files.',
    });
  } else {
    syncTranscriptSnapshot(job, {
      stage: 'completed',
      progress: 100,
      message: `Extracted transcripts for ${readyCount} of ${total} file${total === 1 ? '' : 's'}.`,
    });
  }
}

export function startTranscriptBatchJob(params: {
  inputs: TranscriptSourceInput[];
  language: string;
  mode: TranscriptExtractionMode;
}): TranscriptBatchJobRecord {
  ensureTranscriptRoot();
  const jobId = crypto.randomUUID();
  const jobDir = path.join(TRANSCRIPT_TEMP_ROOT, jobId);
  fs.mkdirSync(jobDir, { recursive: true });

  const requestedLanguage =
    typeof params.language === 'string' && /^[a-z]{2,4}$/i.test(params.language.trim())
      ? params.language.trim().toLowerCase()
      : 'auto';

  const items: InternalTranscriptItem[] = params.inputs.map((src, idx) => ({
    id: `transcript-${idx + 1}-${crypto.randomUUID().slice(0, 8)}`,
    originalName: src.originalName,
    mediaKind: detectMediaKind(src.originalName),
    status: 'queued',
    progress: 0,
    message: 'Queued for extraction…',
    requestedLanguage,
    tracks: [],
    inputPath: src.inputPath,
    cleanupDir: src.cleanupDir,
  }));

  const startedAt = Date.now();
  const initialMsg = `Queued ${items.length} file${items.length === 1 ? '' : 's'} for subtitle & transcript extraction…`;
  const job: TranscriptBatchJobRecord = {
    jobId,
    jobDir,
    cancelled: false,
    mode: params.mode,
    requestedLanguage,
    items,
    latestEvent: {
      jobId,
      stage: 'queued',
      progress: 2,
      message: initialMsg,
      items: [],
      startedAt,
      logs: appendAgentLog([], initialMsg, 'info', 0),
    },
  };

  syncTranscriptSnapshot(job);
  transcriptJobs.set(jobId, job);
  scheduleTranscriptCleanup(job);

  void runTranscriptBatchJob(job);
  return job;
}

export function getTranscriptBatchJob(jobId: string): TranscriptBatchJobRecord | undefined {
  if (!UUID_REGEX.test(jobId)) return undefined;
  return transcriptJobs.get(jobId);
}

export function cancelTranscriptBatchJob(jobId: string): boolean {
  const job = getTranscriptBatchJob(jobId);
  if (!job) return false;
  job.cancelled = true;
  if (job.activeChild && !job.activeChild.killed) {
    try {
      job.activeChild.kill('SIGKILL');
    } catch {
      // Ignore
    }
  }
  for (const item of job.items) {
    cleanupInputArtifacts(item);
  }
  syncTranscriptSnapshot(job, {
    stage: 'cancelled',
    message: 'Transcript extraction cancelled.',
  });
  return true;
}

export function deleteTranscriptBatchJob(jobId: string): boolean {
  const job = getTranscriptBatchJob(jobId);
  if (!job) return false;
  job.cancelled = true;
  if (job.activeChild && !job.activeChild.killed) {
    try {
      job.activeChild.kill('SIGKILL');
    } catch {
      // Ignore
    }
  }
  if (job.cleanupTimer) clearTimeout(job.cleanupTimer);
  transcriptJobs.delete(jobId);
  for (const item of job.items) {
    cleanupInputArtifacts(item);
  }
  try {
    fs.rmSync(job.jobDir, { recursive: true, force: true });
  } catch {
    // Ignore
  }
  return true;
}

export function deleteTranscriptItem(
  jobId: string,
  itemId: string
): { deleted: boolean; event?: TranscriptBatchJobEvent; error?: string } {
  const job = getTranscriptBatchJob(jobId);
  if (!job) {
    return { deleted: false, error: 'Transcript extraction job not found or expired.' };
  }

  const idx = job.items.findIndex((item) => item.id === itemId);
  if (idx === -1) {
    return { deleted: false, error: 'Transcript file item not found.' };
  }

  const [removed] = job.items.splice(idx, 1);
  cleanupInputArtifacts(removed);

  const sanitizedItems = sanitizeEventItems(job.items);
  const readyCount = sanitizedItems.filter((i) => i.status === 'ready').length;
  const message =
    sanitizedItems.length === 0
      ? 'All extracted transcript files were removed.'
      : `Extracted transcripts for ${readyCount} of ${sanitizedItems.length} file${sanitizedItems.length === 1 ? '' : 's'}.`;

  job.latestEvent = {
    ...job.latestEvent,
    items: sanitizedItems,
    message,
  };

  return { deleted: true, event: job.latestEvent };
}

export function streamTranscriptZipArchive(params: {
  entries: Array<{
    title: string;
    language?: string;
    source?: string;
    durationSec?: number;
    cues: TranscriptCueItem[];
  }>;
  format: TranscriptExportFormat;
  subtitleOnly?: boolean;
  res: Response;
}): void {
  const { entries, format, subtitleOnly, res } = params;
  const usedNames = new Set<string>();

  const isCleanTextFormat =
    Boolean(subtitleOnly) &&
    (format === 'txt' || format === 'md' || format === 'csv' || format === 'json');
  const zipSuffix = isCleanTextFormat ? '_clean' : '';

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="transcripts_${format}${zipSuffix}_bundle.zip"`
  );

  const archive = new ZipArchive({ zlib: { level: 6 } });
  archive.on('error', () => {
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to create transcript ZIP archive.' });
    } else {
      res.end();
    }
  });

  archive.pipe(res);

  for (const entry of entries) {
    const exported = exportTranscriptByFormat(entry.cues, format, {
      title: entry.title,
      language: entry.language,
      source: entry.source,
      durationSec: entry.durationSec,
      subtitleOnly,
    });

    const base =
      entry.title
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 48) || 'transcript';

    const entryStem = isCleanTextFormat ? `${base}_clean` : base;
    let filename = `${entryStem}.${exported.extension}`;
    if (usedNames.has(filename)) {
      let i = 2;
      while (usedNames.has(`${entryStem}_${i}.${exported.extension}`)) i++;
      filename = `${entryStem}_${i}.${exported.extension}`;
    }
    usedNames.add(filename);

    archive.append(Buffer.from(exported.content, 'utf8'), { name: filename });
  }

  void archive.finalize();
}
