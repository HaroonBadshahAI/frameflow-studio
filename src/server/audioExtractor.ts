import { execFile, spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ZipArchive } from 'archiver';
import type { Response } from 'express';
import {
  AUDIO_FORMAT_SPECS,
  buildAudioOutputFilename,
  canCopyAudioStream,
  normalizeAudioBitrate,
  normalizeAudioFormat,
} from '../lib/audioFormats.ts';
import { appendAgentLog } from '../lib/agentRuntime.ts';
import type {
  AgentLogEntry,
  AudioBatchJobEvent,
  AudioBitrateOption,
  AudioItemResult,
  AudioOutputFormat,
} from '../types/extraction.ts';

const execFileAsync = promisify(execFile);

const AUDIO_TEMP_ROOT = path.join(os.tmpdir(), 'scene-extractor-audio-jobs');
const AUDIO_JOB_TTL_MS = 20 * 60 * 1000;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AudioSourceInput {
  inputPath: string;
  originalName: string;
  cleanupDir?: string;
}

interface InternalAudioItem extends AudioItemResult {
  inputPath: string;
  outputPath: string;
  cleanupDir?: string;
}

export interface AudioBatchJobRecord {
  jobId: string;
  jobDir: string;
  cancelled: boolean;
  activeChild?: ChildProcess;
  cleanupTimer?: NodeJS.Timeout;
  items: InternalAudioItem[];
  latestEvent: AudioBatchJobEvent;
}

const audioJobs = new Map<string, AudioBatchJobRecord>();

function ensureAudioRoot(): void {
  fs.mkdirSync(AUDIO_TEMP_ROOT, { recursive: true });
}

function assertSafePath(baseDir: string, targetPath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new Error('Unsafe path outside audio workspace');
  }
  return resolvedTarget;
}

function sanitizeEventItems(items: InternalAudioItem[]): AudioItemResult[] {
  return items.map((item) => ({
    id: item.id,
    originalName: item.originalName,
    outputFilename: item.outputFilename,
    outputFormat: item.outputFormat,
    bitrateOption: item.bitrateOption,
    status: item.status,
    progress: item.progress,
    streamCopied: item.streamCopied,
    sourceCodec: item.sourceCodec,
    outputCodec: item.outputCodec,
    durationSec: item.durationSec,
    sampleRate: item.sampleRate,
    channels: item.channels,
    fileSizeBytes: item.fileSizeBytes,
    previewUrl: item.previewUrl,
    downloadUrl: item.downloadUrl,
    error: item.error,
  }));
}

function syncJobSnapshot(
  job: AudioBatchJobRecord,
  patch?: Partial<AudioBatchJobEvent>,
  explicitLevel?: AgentLogEntry['level']
): void {
  const items = sanitizeEventItems(job.items);
  const readyCount = items.filter((i) => i.status === 'ready').length;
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
    items,
    zipDownloadUrl:
      readyCount > 0 && job.latestEvent.stage === 'completed'
        ? `/api/audio/jobs/${job.jobId}/zip`
        : patch?.stage === 'completed' && readyCount > 0
          ? `/api/audio/jobs/${job.jobId}/zip`
          : job.latestEvent.zipDownloadUrl,
  };
}

function scheduleAudioJobCleanup(job: AudioBatchJobRecord, delayMs = AUDIO_JOB_TTL_MS): void {
  if (job.cleanupTimer) clearTimeout(job.cleanupTimer);
  job.cleanupTimer = setTimeout(() => {
    deleteAudioBatchJob(job.jobId);
  }, delayMs);
  job.cleanupTimer.unref();
}

async function probeAudioStream(inputPath: string): Promise<{
  hasAudio: boolean;
  codecName?: string;
  durationSec?: number;
  sampleRate?: number;
  channels?: number;
}> {
  const { stdout } = await execFileAsync(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_streams',
      '-show_format',
      '-of',
      'json',
      inputPath,
    ],
    { timeout: 20000 }
  );

  const parsed = JSON.parse(stdout) as {
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      duration?: string | number;
      sample_rate?: string | number;
      channels?: number;
    }>;
    format?: {
      duration?: string | number;
    };
  };

  const audioStream = parsed.streams?.find((s) => s.codec_type === 'audio');
  if (!audioStream) {
    return { hasAudio: false };
  }

  const fmtDuration = Number(parsed.format?.duration);
  const streamDuration = Number(audioStream.duration);
  const durationSec =
    Number.isFinite(fmtDuration) && fmtDuration > 0
      ? Number(fmtDuration.toFixed(2))
      : Number.isFinite(streamDuration) && streamDuration > 0
        ? Number(streamDuration.toFixed(2))
        : undefined;

  const sampleRateNum = Number(audioStream.sample_rate);
  const channelsNum = Number(audioStream.channels);

  return {
    hasAudio: true,
    codecName: audioStream.codec_name?.toLowerCase(),
    durationSec,
    sampleRate: Number.isFinite(sampleRateNum) && sampleRateNum > 0 ? sampleRateNum : undefined,
    channels: Number.isFinite(channelsNum) && channelsNum > 0 ? channelsNum : undefined,
  };
}

function buildTranscodeArgs(
  inputPath: string,
  outputPath: string,
  format: AudioOutputFormat,
  bitrateOption: AudioBitrateOption
): { args: string[]; outputCodec: string } {
  const resolvedBitrate =
    bitrateOption === '128k' ||
    bitrateOption === '192k' ||
    bitrateOption === '256k' ||
    bitrateOption === '320k'
      ? bitrateOption
      : bitrateOption === 'lossless'
        ? '320k'
        : '192k';

  const base = ['-v', 'error', '-y', '-i', inputPath, '-vn', '-map', '0:a:0'];

  switch (format) {
    case 'mp3':
      return {
        args: [...base, '-c:a', 'libmp3lame', '-b:a', resolvedBitrate, outputPath],
        outputCodec: 'mp3',
      };
    case 'wav':
      return {
        args: [...base, '-c:a', 'pcm_s16le', outputPath],
        outputCodec: 'pcm_s16le',
      };
    case 'm4a':
      return {
        args: [...base, '-c:a', 'aac', '-b:a', resolvedBitrate, '-movflags', '+faststart', outputPath],
        outputCodec: 'aac',
      };
    case 'aac':
      return {
        args: [...base, '-c:a', 'aac', '-b:a', resolvedBitrate, '-f', 'adts', outputPath],
        outputCodec: 'aac',
      };
    case 'flac':
      return {
        args: [...base, '-c:a', 'flac', outputPath],
        outputCodec: 'flac',
      };
    case 'ogg':
      return {
        args: [...base, '-c:a', 'libvorbis', '-b:a', resolvedBitrate, outputPath],
        outputCodec: 'vorbis',
      };
  }
}

function buildCopyArgs(
  inputPath: string,
  outputPath: string,
  format: AudioOutputFormat
): string[] {
  const args = ['-v', 'error', '-y', '-i', inputPath, '-vn', '-map', '0:a:0', '-c:a', 'copy'];
  if (format === 'm4a') {
    args.push('-movflags', '+faststart');
  } else if (format === 'aac') {
    args.push('-f', 'adts');
  }
  args.push(outputPath);
  return args;
}

function runFfmpegChild(job: AudioBatchJobRecord, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    if (job.cancelled) {
      reject(new Error('Job cancelled'));
      return;
    }

    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    job.activeChild = child;

    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 4096) {
        stderr += chunk.toString('utf8');
      }
    });

    const timeout = setTimeout(() => {
      if (!child.killed) {
        child.kill('SIGKILL');
      }
    }, 5 * 60 * 1000);

    child.on('error', (err) => {
      clearTimeout(timeout);
      job.activeChild = undefined;
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timeout);
      job.activeChild = undefined;
      if (job.cancelled) {
        reject(new Error('Audio extraction cancelled.'));
        return;
      }
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(stderr.trim() || `FFmpeg exited with code ${code}`));
      }
    });
  });
}

function cleanupInputArtifacts(item: InternalAudioItem): void {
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

async function processAudioBatchJob(job: AudioBatchJobRecord): Promise<void> {
  const total = job.items.length;

  for (let idx = 0; idx < total; idx++) {
    if (job.cancelled) break;
    const item = job.items[idx];

    item.status = 'probing';
    item.progress = 10;
    syncJobSnapshot(job, {
      stage: 'processing',
      progress: Math.round((idx / total) * 100),
      message: `Inspecting audio track in "${item.originalName}" (${idx + 1}/${total})…`,
    });

    try {
      const probed = await probeAudioStream(item.inputPath);
      if (job.cancelled) break;

      if (!probed.hasAudio) {
        item.status = 'failed';
        item.progress = 0;
        item.error = 'No audio stream was found inside this video file.';
        cleanupInputArtifacts(item);
        continue;
      }

      item.sourceCodec = probed.codecName;
      item.durationSec = probed.durationSec;
      item.sampleRate = probed.sampleRate;
      item.channels = probed.channels;
      item.status = 'extracting';
      item.progress = 40;

      const copyEligible = canCopyAudioStream(
        probed.codecName,
        item.outputFormat,
        item.bitrateOption
      );

      syncJobSnapshot(job, {
        stage: 'processing',
        progress: Math.round(((idx + 0.35) / total) * 100),
        message: copyEligible
          ? `Stream-copying ${probed.codecName?.toUpperCase() || 'audio'} from "${item.originalName}" without re-encoding…`
          : `Extracting ${item.outputFormat.toUpperCase()} audio from "${item.originalName}"…`,
      });

      let copied = false;
      if (copyEligible) {
        try {
          await runFfmpegChild(
            job,
            buildCopyArgs(item.inputPath, item.outputPath, item.outputFormat)
          );
          if (fs.existsSync(item.outputPath) && fs.statSync(item.outputPath).size > 128) {
            copied = true;
            item.outputCodec = probed.codecName;
          }
        } catch {
          if (job.cancelled) break;
          copied = false;
        }
      }

      if (!copied && !job.cancelled) {
        const transcode = buildTranscodeArgs(
          item.inputPath,
          item.outputPath,
          item.outputFormat,
          item.bitrateOption
        );
        await runFfmpegChild(job, transcode.args);
        item.outputCodec = transcode.outputCodec;
      }

      if (job.cancelled) break;

      const stat = fs.statSync(item.outputPath);
      if (stat.size < 64) {
        throw new Error('Generated audio file was empty.');
      }

      item.streamCopied = copied;
      item.fileSizeBytes = stat.size;
      item.status = 'ready';
      item.progress = 100;
      item.previewUrl = `/api/audio/jobs/${job.jobId}/file/${item.id}`;
      item.downloadUrl = `/api/audio/jobs/${job.jobId}/file/${item.id}?download=1`;
      syncJobSnapshot(
        job,
        {
          stage: 'processing',
          progress: Math.round(((idx + 1) / total) * 100),
          message: `✓ ${copied ? 'Stream-copied' : 'Encoded'} "${item.outputFilename}" (${Math.max(1, Math.round(stat.size / 1024))} KB)`,
        },
        'done'
      );
      continue;
    } catch (err) {
      item.status = 'failed';
      item.progress = 0;
      item.error = err instanceof Error ? err.message : 'Audio extraction failed.';
    } finally {
      cleanupInputArtifacts(item);
    }

    syncJobSnapshot(
      job,
      {
        stage: 'processing',
        progress: Math.round(((idx + 1) / total) * 100),
        message: `! "${item.originalName}": ${item.error || 'Audio extraction failed.'}`,
      },
      'warn'
    );
  }

  if (job.cancelled) {
    syncJobSnapshot(job, {
      stage: 'cancelled',
      progress: 0,
      message: 'Audio extraction cancelled.',
    });
    return;
  }

  const readyCount = job.items.filter((i) => i.status === 'ready').length;
  if (readyCount === 0) {
    syncJobSnapshot(job, {
      stage: 'failed',
      progress: 100,
      message: 'Could not extract audio from any uploaded file.',
      error: job.items[0]?.error || 'No playable audio tracks could be extracted.',
    });
  } else {
    syncJobSnapshot(job, {
      stage: 'completed',
      progress: 100,
      message: `Extracted ${readyCount} audio track${readyCount === 1 ? '' : 's'} (${job.items.filter((i) => i.streamCopied).length} stream-copied without re-encoding).`,
      zipDownloadUrl: `/api/audio/jobs/${job.jobId}/zip`,
    });
  }
}

export function startAudioExtractionBatch(params: {
  inputs: AudioSourceInput[];
  outputFormat: AudioOutputFormat;
  bitrateOption: AudioBitrateOption;
}): AudioBatchJobRecord {
  ensureAudioRoot();
  const jobId = crypto.randomUUID();
  const jobDir = path.join(AUDIO_TEMP_ROOT, jobId);
  fs.mkdirSync(jobDir, { recursive: true });

  const format = normalizeAudioFormat(params.outputFormat);
  const bitrate = normalizeAudioBitrate(params.bitrateOption);
  const usedNames = new Set<string>();

  const items: InternalAudioItem[] = params.inputs.map((src, index) => {
    const id = `audio-${index + 1}-${crypto.randomUUID().slice(0, 8)}`;
    let candidateName = buildAudioOutputFilename(src.originalName, format);
    if (usedNames.has(candidateName)) {
      const ext = path.extname(candidateName);
      const base = path.basename(candidateName, ext);
      let suffix = 2;
      while (usedNames.has(`${base}_${suffix}${ext}`)) {
        suffix++;
      }
      candidateName = `${base}_${suffix}${ext}`;
    }
    usedNames.add(candidateName);

    const outputPath = assertSafePath(jobDir, path.join(jobDir, candidateName));
    return {
      id,
      originalName: src.originalName,
      outputFilename: candidateName,
      outputFormat: format,
      bitrateOption: bitrate,
      status: 'queued',
      progress: 0,
      streamCopied: false,
      inputPath: src.inputPath,
      outputPath,
      cleanupDir: src.cleanupDir,
    };
  });

  const startedAt = Date.now();
  const initialMsg = `Queued ${items.length} file${items.length === 1 ? '' : 's'} for ${format.toUpperCase()} audio extraction…`;
  const job: AudioBatchJobRecord = {
    jobId,
    jobDir,
    cancelled: false,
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

  syncJobSnapshot(job);
  audioJobs.set(jobId, job);
  scheduleAudioJobCleanup(job);

  void processAudioBatchJob(job);
  return job;
}

export function getAudioBatchJob(jobId: string): AudioBatchJobRecord | undefined {
  if (!UUID_REGEX.test(jobId)) return undefined;
  return audioJobs.get(jobId);
}

export function resolveAudioItemFilePath(
  jobId: string,
  itemId: string
): { filePath: string; item: AudioItemResult; mimeType: string } | null {
  const job = getAudioBatchJob(jobId);
  if (!job) return null;
  const item = job.items.find((entry) => entry.id === itemId && entry.status === 'ready');
  if (!item) return null;
  const safePath = assertSafePath(job.jobDir, item.outputPath);
  if (!fs.existsSync(safePath)) return null;
  return {
    filePath: safePath,
    item,
    mimeType: AUDIO_FORMAT_SPECS[item.outputFormat].mimeType,
  };
}

export function streamAudioBatchZip(jobId: string, res: Response): void {
  const job = getAudioBatchJob(jobId);
  if (!job) {
    res.status(404).json({ error: 'Audio extraction job not found or expired.' });
    return;
  }

  const readyItems = job.items.filter((i) => i.status === 'ready' && fs.existsSync(i.outputPath));
  if (readyItems.length === 0) {
    res.status(400).json({ error: 'No extracted audio files are ready to archive.' });
    return;
  }

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="extracted_audio_bundle.zip"');

  const archive = new ZipArchive({ zlib: { level: 3 } });
  archive.on('error', () => {
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to assemble audio ZIP archive.' });
    } else {
      res.end();
    }
  });

  archive.pipe(res);
  for (const item of readyItems) {
    const safePath = assertSafePath(job.jobDir, item.outputPath);
    archive.file(safePath, { name: item.outputFilename });
  }
  void archive.finalize();
}

export function cancelAudioBatchJob(jobId: string): boolean {
  const job = getAudioBatchJob(jobId);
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
  syncJobSnapshot(job, {
    stage: 'cancelled',
    message: 'Audio extraction cancelled.',
  });
  return true;
}

export function deleteAudioBatchJob(jobId: string): boolean {
  const job = getAudioBatchJob(jobId);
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
  audioJobs.delete(jobId);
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

export function deleteAudioItem(
  jobId: string,
  itemId: string
): { deleted: boolean; event?: AudioBatchJobEvent; error?: string } {
  const job = getAudioBatchJob(jobId);
  if (!job) {
    return { deleted: false, error: 'Audio extraction job not found or expired.' };
  }

  const idx = job.items.findIndex((item) => item.id === itemId);
  if (idx === -1) {
    return { deleted: false, error: 'Extracted audio item not found.' };
  }

  const [removed] = job.items.splice(idx, 1);
  cleanupInputArtifacts(removed);
  try {
    const safeOut = assertSafePath(job.jobDir, removed.outputPath);
    fs.rmSync(safeOut, { force: true });
  } catch {
    // Ignore cleanup errors
  }

  const sanitizedItems = sanitizeEventItems(job.items);
  const readyCount = sanitizedItems.filter((i) => i.status === 'ready').length;
  const message =
    sanitizedItems.length === 0
      ? 'All extracted audio files were removed.'
      : `Extracted audio for ${readyCount} of ${sanitizedItems.length} file${sanitizedItems.length === 1 ? '' : 's'}.`;

  job.latestEvent = {
    ...job.latestEvent,
    items: sanitizedItems,
    message,
    zipDownloadUrl: readyCount > 0 ? `/api/audio/jobs/${job.jobId}/zip` : undefined,
  };

  return { deleted: true, event: job.latestEvent };
}
