import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ZipArchive } from 'archiver';
import PDFDocument from 'pdfkit';
import type { Response } from 'express';
import {
  buildDetectedSceneTitle,
  buildMotionStoryboard,
  findVisualFocusRegion,
  selectMotionKeyScenes,
  type SceneVisualContextInput,
} from '../lib/motionStoryboard.ts';
import {
  analyzeRgbFrame,
  selectOptimalScenes,
  type AnalyzedFrame,
  type PreviousFrameState,
} from '../lib/sceneAnalysis.ts';
import {
  removeClipByFilename,
  removeMotionScenesBySceneId,
  removeSceneByFilename,
} from '../lib/sceneFilter.ts';
import { formatTimestamp, parseYouTubeUrl } from '../lib/youtube.ts';
import { appendAgentLog } from '../lib/agentRuntime.ts';
import type {
  AgentLogEntry,
  ExtractionErrorInfo,
  ExtractionOptions,
  ExtractedScene,
  JobProgressEvent,
  MotionGlobalSettings,
  MotionScenePlan,
  MotionVideoInfo,
  VideoClipItem,
  VideoClipRange,
  VideoMetadata,
} from '../types/extraction.ts';
import { generateMotionGraphicsVideo, type MotionRenderOutput } from './motionRenderer.ts';
import { analyzeScenesOcr } from './ocrAnalyzer.ts';
import { renderRemotionMotionVideo } from './remotionRender.ts';
import { cutVideoIntoClips } from './videoClipper.ts';
import { synthesizeVoiceOvers } from './voiceOver.ts';

const execFileAsync = promisify(execFile);

const TEMP_ROOT = path.join(os.tmpdir(), 'scene-extractor-jobs');
const JOB_TTL_MS = 30 * 60 * 1000;
const JOB_ID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCENE_FILENAME_REGEX = /^scene_\d{3}_\d+\.png$/;
const CLIP_FILENAME_REGEX = /^clip_\d{3}_\d+_\d+\.mp4$/;

export interface ExtractionJobRecord {
  jobId: string;
  jobDir: string;
  scenesDir: string;
  clipsDir: string;
  latestEvent: JobProgressEvent;
  emitter: EventEmitter;
  cancelled: boolean;
  activeChild?: ReturnType<typeof spawn>;
  cleanupTimer?: NodeJS.Timeout;
  createdAt: number;
  sceneInputs?: SceneVisualContextInput[];
  sourceVideoPath?: string;
  sourceIsRemote?: boolean;
  motionRendering?: boolean;
  clipRendering?: boolean;
}

const jobs = new Map<string, ExtractionJobRecord>();

export function ensureTempRoot(): void {
  fs.mkdirSync(TEMP_ROOT, { recursive: true });
}

export function sweepStaleTempDirectories(): void {
  try {
    ensureTempRoot();
    const now = Date.now();
    for (const entry of fs.readdirSync(TEMP_ROOT, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const fullPath = path.join(TEMP_ROOT, entry.name);
      try {
        const stat = fs.statSync(fullPath);
        if (now - stat.mtimeMs > JOB_TTL_MS && !jobs.has(entry.name)) {
          fs.rmSync(fullPath, { recursive: true, force: true });
        }
      } catch {
        // Ignore individual stat/remove errors
      }
    }
  } catch {
    // Ignore sweep errors
  }
}

function assertSafePath(baseDir: string, targetPath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new Error('Unsafe path outside job workspace');
  }
  return resolvedTarget;
}

export function isValidJobId(jobId: string): boolean {
  return JOB_ID_REGEX.test(jobId);
}

export function isValidSceneFilename(filename: string): boolean {
  return SCENE_FILENAME_REGEX.test(filename);
}

export function isValidClipFilename(filename: string): boolean {
  return CLIP_FILENAME_REGEX.test(filename);
}

export function getJob(jobId: string): ExtractionJobRecord | undefined {
  if (!isValidJobId(jobId)) return undefined;
  return jobs.get(jobId);
}

export function deleteJob(jobId: string): boolean {
  const job = getJob(jobId);
  if (!job) return false;
  job.cancelled = true;
  if (job.activeChild && !job.activeChild.killed) {
    try {
      job.activeChild.kill('SIGKILL');
    } catch {
      // Ignore
    }
  }
  if (job.cleanupTimer) {
    clearTimeout(job.cleanupTimer);
  }
  jobs.delete(jobId);
  try {
    fs.rmSync(job.jobDir, { recursive: true, force: true });
  } catch {
    // Ignore
  }
  return true;
}

function scheduleCleanup(job: ExtractionJobRecord): void {
  if (job.cleanupTimer) {
    clearTimeout(job.cleanupTimer);
  }
  job.cleanupTimer = setTimeout(() => {
    deleteJob(job.jobId);
  }, JOB_TTL_MS);
  job.cleanupTimer.unref();
}

function emitProgress(job: ExtractionJobRecord, patch: Partial<JobProgressEvent>): void {
  const startedAt = job.latestEvent.startedAt ?? job.createdAt;
  const elapsedMs = Math.max(0, Date.now() - startedAt);
  const level: AgentLogEntry['level'] =
    patch.stage === 'completed'
      ? 'done'
      : patch.stage === 'failed'
        ? 'warn'
        : 'info';
  const nextLogs = patch.message
    ? appendAgentLog(job.latestEvent.logs, patch.message, level, elapsedMs)
    : job.latestEvent.logs;

  job.latestEvent = {
    ...job.latestEvent,
    ...patch,
    jobId: job.jobId,
    startedAt,
    logs: nextLogs,
  };
  job.emitter.emit('progress', job.latestEvent);
}

let cachedYtDlpPath: string | null = null;

async function ensureYtDlpBinary(): Promise<string> {
  if (cachedYtDlpPath && fs.existsSync(cachedYtDlpPath)) {
    return cachedYtDlpPath;
  }

  const envPath = process.env.YTDLP_PATH;
  if (envPath && fs.existsSync(envPath)) {
    cachedYtDlpPath = envPath;
    return envPath;
  }

  const localBin = path.resolve(process.cwd(), 'bin', 'yt-dlp');
  if (fs.existsSync(localBin)) {
    cachedYtDlpPath = localBin;
    return localBin;
  }

  for (const sysPath of ['/usr/local/bin/yt-dlp', '/usr/bin/yt-dlp']) {
    if (fs.existsSync(sysPath)) {
      cachedYtDlpPath = sysPath;
      return sysPath;
    }
  }

  const cacheDir = path.join(os.tmpdir(), 'scene-extractor-bin');
  const cachedBin = path.join(cacheDir, 'yt-dlp');
  if (fs.existsSync(cachedBin)) {
    cachedYtDlpPath = cachedBin;
    return cachedBin;
  }

  fs.mkdirSync(cacheDir, { recursive: true });
  const res = await fetch(
    'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux'
  );
  if (!res.ok) {
    throw new Error(`Unable to fetch stream resolver (HTTP ${res.status}).`);
  }
  const arrayBuf = await res.arrayBuffer();
  fs.writeFileSync(cachedBin, Buffer.from(arrayBuf), { mode: 0o755 });
  fs.chmodSync(cachedBin, 0o755);
  cachedYtDlpPath = cachedBin;
  return cachedBin;
}

async function fetchYouTubeOEmbed(
  canonicalUrl: string
): Promise<{ title?: string; author?: string; thumbnailUrl?: string } | undefined> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`;
    const res = await fetch(oembedUrl, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return undefined;
    const data = (await res.json()) as {
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
    };
    return {
      title: data.title,
      author: data.author_name,
      thumbnailUrl: data.thumbnail_url,
    };
  } catch {
    return undefined;
  }
}

function classifyYouTubeError(
  stderrText: string,
  partialMetadata?: { title?: string; author?: string; thumbnailUrl?: string }
): ExtractionErrorInfo {
  const lower = stderrText.toLowerCase();
  if (
    lower.includes('not a bot') ||
    lower.includes('cookies') ||
    lower.includes('sign in')
  ) {
    return {
      code: 'YOUTUBE_RESTRICTED',
      message:
        'YouTube blocked stream access from this hosted server IP.',
      detail:
        'YouTube requires sign-in / bot verification for unauthenticated requests coming from cloud datacenter IPs. Your own device is not blocked—record the tutorial tab or upload a video file to extract all scenes.',
      canFallbackToUpload: true,
      partialMetadata,
    };
  }
  if (
    lower.includes('private video') ||
    lower.includes('members-only') ||
    lower.includes('age') ||
    lower.includes('unavailable') ||
    lower.includes('403') ||
    lower.includes('429')
  ) {
    return {
      code: 'YOUTUBE_RESTRICTED',
      message: 'This YouTube video has access or regional restrictions.',
      detail:
        'Stream access was denied by YouTube. Upload a local video file or record the browser tab to run the same scene extraction pipeline.',
      canFallbackToUpload: true,
      partialMetadata,
    };
  }
  return {
    code: 'DOWNLOAD_FAILED',
    message: 'Unable to open video stream from YouTube link.',
    detail:
      'YouTube denied or interrupted the stream request. Use Video Upload or Tab Recording to extract scenes.',
    canFallbackToUpload: true,
    partialMetadata,
  };
}

function runYtDlpStreamQuery(
  ytDlp: string,
  args: string[],
  job: ExtractionJobRecord
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(ytDlp, args, { shell: false });
    job.activeChild = child;

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
      if (stderr.length > 8000) stderr = stderr.slice(-8000);
    });

    child.on('error', (err) => {
      job.activeChild = undefined;
      reject(err);
    });

    child.on('close', (code) => {
      job.activeChild = undefined;
      resolve({ code, stdout, stderr });
    });
  });
}

async function resolveYouTubeStreamUrl(
  job: ExtractionJobRecord,
  canonicalUrl: string,
  partialMetadata?: { title?: string; author?: string; thumbnailUrl?: string }
): Promise<string> {
  emitProgress(job, {
    stage: 'acquiring',
    progress: 10,
    message: 'Preparing YouTube stream resolver…',
  });

  let ytDlp: string;
  try {
    ytDlp = await ensureYtDlpBinary();
  } catch (err) {
    throw {
      code: 'DOWNLOAD_FAILED',
      message: 'Stream resolver could not be initialized.',
      detail: err instanceof Error ? err.message : undefined,
      canFallbackToUpload: true,
      partialMetadata,
    } satisfies ExtractionErrorInfo;
  }

  const baseArgs = [
    '--no-playlist',
    '--no-warnings',
    '--js-runtimes',
    `node:${process.execPath}`,
    '-g',
    '-f',
    'bestvideo[ext=mp4]/bestvideo/best[ext=mp4]/best',
  ];

  const proxyUrl = process.env.YTDLP_PROXY?.trim();
  if (proxyUrl) {
    baseArgs.push('--proxy', proxyUrl);
  }

  const cookiesPath = process.env.YOUTUBE_COOKIES_PATH?.trim();
  if (cookiesPath && fs.existsSync(cookiesPath)) {
    baseArgs.push('--cookies', cookiesPath);
  }

  const attempts: string[][] = [
    [...baseArgs, canonicalUrl],
    [
      ...baseArgs,
      '--extractor-args',
      'youtube:player_client=tv,web_safari,android_vr',
      canonicalUrl,
    ],
  ];

  emitProgress(job, {
    stage: 'acquiring',
    progress: 14,
    message: 'Resolving direct YouTube video stream URL…',
  });

  let lastStderr = '';
  for (let idx = 0; idx < attempts.length; idx++) {
    if (job.cancelled) {
      throw new Error('Job cancelled');
    }

    let result: { code: number | null; stdout: string; stderr: string };
    try {
      result = await runYtDlpStreamQuery(ytDlp, attempts[idx], job);
    } catch (err) {
      throw {
        code: 'DOWNLOAD_FAILED',
        message: 'Stream resolver failed to launch.',
        detail: err instanceof Error ? err.message : undefined,
        canFallbackToUpload: true,
        partialMetadata,
      } satisfies ExtractionErrorInfo;
    }

    if (job.cancelled) {
      throw new Error('Job cancelled');
    }

    lastStderr = result.stderr;
    if (result.code === 0) {
      const streamUrl = result.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.startsWith('https://') || line.startsWith('http://'));

      if (streamUrl) {
        emitProgress(job, {
          stage: 'acquiring',
          progress: 30,
          message: 'Connected to YouTube video stream.',
        });
        return streamUrl;
      }
    }

    const lowerErr = lastStderr.toLowerCase();
    // If YouTube explicitly issued an IP/bot/private block, retry different client once if first attempt wasn't bot-blocked, otherwise stop early
    if (idx === 0 && (lowerErr.includes('not a bot') || lowerErr.includes('sign in'))) {
      // Try alternate InnerTube clients once in case tv/web_safari behaves differently
      continue;
    }
  }

  if (lastStderr.trim().length > 0) {
    throw classifyYouTubeError(lastStderr, partialMetadata);
  }

  throw {
    code: 'DOWNLOAD_FAILED',
    message: 'YouTube did not return a playable video stream URL.',
    canFallbackToUpload: true,
    partialMetadata,
  } satisfies ExtractionErrorInfo;
}

interface ProbeResult {
  width: number;
  height: number;
  durationSec: number;
}

async function probeVideo(videoPath: string): Promise<ProbeResult> {
  const { stdout } = await execFileAsync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height,duration',
      '-show_entries',
      'format=duration',
      '-of',
      'json',
      videoPath,
    ],
    { timeout: 15000 }
  );

  const parsed = JSON.parse(stdout) as {
    streams?: Array<{ width?: number; height?: number; duration?: string }>;
    format?: { duration?: string };
  };

  const stream = parsed.streams?.[0];
  if (!stream || !stream.width || !stream.height) {
    throw new Error('No valid video stream found in file.');
  }

  const durRaw = stream.duration ?? parsed.format?.duration ?? '0';
  const durationSec = Math.max(0.1, Number.parseFloat(durRaw) || 0);

  return {
    width: stream.width,
    height: stream.height,
    durationSec,
  };
}

async function streamAnalyzeLowResFrames(
  job: ExtractionJobRecord,
  videoPath: string,
  probe: ProbeResult,
  isRemoteStream: boolean
): Promise<AnalyzedFrame[]> {
  let sampleFps = 2.5;
  if (probe.durationSec > 900) {
    sampleFps = Math.max(0.4, 900 / probe.durationSec);
  } else if (probe.durationSec > 240) {
    sampleFps = 1;
  } else if (probe.durationSec > 90) {
    sampleFps = 1.5;
  }

  const lowW = 320;
  const lowH = Math.max(
    90,
    Math.round(((lowW * probe.height) / Math.max(1, probe.width)) / 2) * 2
  );
  const frameByteLen = lowW * lowH * 3;
  const estimatedTotal = Math.max(1, Math.round(probe.durationSec * sampleFps));

  emitProgress(job, {
    stage: 'analyzing',
    progress: 38,
    message: 'Scanning timeline at 320px for crisp UI transitions and actions…',
    framesAnalyzed: 0,
    totalFramesEstimated: estimatedTotal,
  });

  return new Promise((resolve, reject) => {
    const ffmpegArgs = [
      '-v',
      'error',
      '-an',
      ...(isRemoteStream
        ? ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5']
        : []),
      '-i',
      videoPath,
      '-vf',
      `fps=${sampleFps},scale=${lowW}:${lowH}:flags=area`,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      'pipe:1',
    ];

    const child = spawn('ffmpeg', ffmpegArgs, { shell: false });
    job.activeChild = child;

    const analyzed: AnalyzedFrame[] = [];
    let prevState: PreviousFrameState | undefined;
    let leftover: Buffer = Buffer.alloc(0);
    let stderr = '';

    child.stdout.on('data', (chunk: Buffer) => {
      if (job.cancelled) return;
      leftover = leftover.length === 0 ? chunk : Buffer.concat([leftover, chunk]);

      while (leftover.length >= frameByteLen) {
        const frameBuf = leftover.subarray(0, frameByteLen);
        leftover = leftover.subarray(frameByteLen);

        const idx = analyzed.length;
        const timestampMs = Math.round((idx / sampleFps) * 1000);
        const res = analyzeRgbFrame(frameBuf, lowW, lowH, timestampMs, idx, prevState);
        analyzed.push(res.analyzed);
        prevState = res.state;

        if (analyzed.length % 8 === 0) {
          const ratio = Math.min(1, analyzed.length / estimatedTotal);
          emitProgress(job, {
            stage: 'analyzing',
            progress: Math.round(38 + ratio * 28),
            message: `Analyzed ${analyzed.length} frames for UI sharpness & transitions…`,
            framesAnalyzed: analyzed.length,
            totalFramesEstimated: Math.max(estimatedTotal, analyzed.length),
          });
        }
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });

    child.on('error', (err) => {
      job.activeChild = undefined;
      reject(err);
    });

    child.on('close', (code) => {
      job.activeChild = undefined;
      if (job.cancelled) {
        reject(new Error('Job cancelled'));
        return;
      }
      if (code !== 0 && analyzed.length === 0) {
        reject(new Error(stderr || 'FFmpeg failed while analyzing video frames.'));
        return;
      }
      resolve(analyzed);
    });
  });
}

async function extractSingleOriginalFrame(
  videoPath: string,
  timestampMs: number,
  durationSec: number,
  outPath: string,
  isRemoteStream: boolean
): Promise<void> {
  const maxSeekSec = Math.max(0, durationSec - 0.05);
  const tsSec = Math.min(maxSeekSec, Math.max(0, timestampMs / 1000));

  if (isRemoteStream) {
    await execFileAsync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-reconnect',
        '1',
        '-reconnect_streamed',
        '1',
        '-reconnect_delay_max',
        '5',
        '-ss',
        tsSec.toFixed(3),
        '-i',
        videoPath,
        '-frames:v',
        '1',
        '-an',
        '-compression_level',
        '3',
        '-y',
        outPath,
      ],
      { timeout: 30000 }
    );
    return;
  }

  // Two-stage fast + accurate seek preserves exact frame alignment on VFR screen recordings
  const fastSeek = Math.max(0, tsSec - 1.2);
  const fineSeek = Math.max(0, tsSec - fastSeek);

  await execFileAsync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-ss',
      fastSeek.toFixed(3),
      '-i',
      videoPath,
      '-ss',
      fineSeek.toFixed(3),
      '-frames:v',
      '1',
      '-an',
      '-compression_level',
      '3',
      '-y',
      outPath,
    ],
    { timeout: 30000 }
  );
}

async function runExtractionPipeline(
  job: ExtractionJobRecord,
  options: ExtractionOptions,
  acquireFn: () => Promise<{
    videoPath: string;
    isRemoteStream?: boolean;
    metadataBase: Omit<VideoMetadata, 'durationSec' | 'width' | 'height'>;
  }>
): Promise<void> {
  let sourceVideoPath: string | undefined;
  let isRemoteStream = false;

  try {
    const acquired = await acquireFn();
    const videoPath = acquired.videoPath;
    isRemoteStream = Boolean(acquired.isRemoteStream);
    sourceVideoPath = isRemoteStream ? undefined : videoPath;
    const metadataBase = acquired.metadataBase;

    if (job.cancelled) return;

    emitProgress(job, {
      stage: 'probing',
      progress: 35,
      message: 'Inspecting original video resolution and stream properties…',
    });

    const probe = await probeVideo(videoPath);
    const fullMetadata: VideoMetadata = {
      ...metadataBase,
      durationSec: probe.durationSec,
      width: probe.width,
      height: probe.height,
    };

    emitProgress(job, {
      stage: 'probing',
      progress: 37,
      message: `Detected ${probe.width}×${probe.height} stream (${formatTimestamp(Math.round(probe.durationSec * 1000))}).`,
      metadata: fullMetadata,
    });

    const analyzedFrames = await streamAnalyzeLowResFrames(
      job,
      videoPath,
      probe,
      isRemoteStream
    );
    if (job.cancelled) return;

    emitProgress(job, {
      stage: 'selecting',
      progress: 68,
      message: 'Filtering blur, mid-transition fades, talking heads, and duplicates…',
      framesAnalyzed: analyzedFrames.length,
    });

    const selected = selectOptimalScenes(analyzedFrames, {
      targetSceneCount: options.targetSceneCount,
      skipPresenters: options.skipPresenters,
      removeDuplicates: options.removeDuplicates,
    });

    if (selected.length === 0) {
      const error: ExtractionErrorInfo = {
        code: 'INSUFFICIENT_SCENES',
        message: 'No clear technical scenes matched the current filters.',
        detail: options.skipPresenters
          ? 'The video appears to consist primarily of presenter camera shots or blank frames. Try disabling "Skip human presenters" to extract frames anyway.'
          : 'No sharp, non-blank frames could be extracted from this video.',
        canFallbackToUpload: false,
      };
      emitProgress(job, {
        stage: 'failed',
        progress: 100,
        message: error.message,
        error,
      });
      return;
    }

    fs.mkdirSync(job.scenesDir, { recursive: true });
    emitProgress(job, {
      stage: 'extracting',
      progress: 70,
      message: `Extracting ${selected.length} full-resolution original frames…`,
      scenesExtracted: 0,
      totalScenesTarget: selected.length,
    });

    const extractedScenes: ExtractedScene[] = new Array(selected.length);
    let completedCount = 0;
    const concurrency = 3;
    let cursor = 0;

    const worker = async () => {
      while (!job.cancelled) {
        const i = cursor++;
        if (i >= selected.length) break;

        const candidate = selected[i];
        const tsMs = candidate.frame.timestampMs;
        const filename = `scene_${String(i + 1).padStart(3, '0')}_${tsMs}.png`;
        const outPath = assertSafePath(job.scenesDir, path.join(job.scenesDir, filename));

        await extractSingleOriginalFrame(
          videoPath,
          tsMs,
          probe.durationSec,
          outPath,
          isRemoteStream
        );
        const stat = fs.statSync(outPath);

        const prevCandidate = i > 0 ? selected[i - 1] : undefined;
        const focus = findVisualFocusRegion(
          candidate.frame.gridMeans,
          prevCandidate?.frame.gridMeans
        );

        extractedScenes[i] = {
          id: `${job.jobId}-${i + 1}`,
          index: i + 1,
          filename,
          url: `/api/jobs/${job.jobId}/scenes/${filename}`,
          timestampMs: tsMs,
          timestampFormatted: formatTimestamp(tsMs),
          width: probe.width,
          height: probe.height,
          fileSizeBytes: stat.size,
          technicalScore: candidate.frame.technicalScore,
          changeReason: candidate.changeReason,
          focusX: focus.focusX,
          focusY: focus.focusY,
        };

        completedCount++;
        const extractEnd = options.autoGenerateMotionVideo ? 74 : 96;
        emitProgress(job, {
          stage: 'extracting',
          progress: Math.round(70 + (completedCount / selected.length) * (extractEnd - 70)),
          message: `Extracted ${completedCount} of ${selected.length} original-resolution scenes…`,
          scenesExtracted: completedCount,
          totalScenesTarget: selected.length,
        });
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, selected.length) }, () => worker())
    );

    if (job.cancelled) return;

    const finalScenes = extractedScenes.filter(Boolean);
    const ocrTargets = finalScenes.slice(0, 32);
    const ocrPaths = ocrTargets.map((sc) =>
      assertSafePath(job.scenesDir, path.join(job.scenesDir, sc.filename))
    );

    emitProgress(job, {
      stage: 'understanding',
      progress: options.autoGenerateMotionVideo ? 75 : 97,
      message: `Detecting UI headings and titles across ${ocrTargets.length} scenes…`,
    });

    const ocrResults = await analyzeScenesOcr(ocrPaths);
    if (job.cancelled) return;

    job.sceneInputs = finalScenes.map((sc, idx) => {
      const sel = selected[idx];
      const prevSel = idx > 0 ? selected[idx - 1] : undefined;
      const ocr = ocrResults[idx];
      const titleInfo = buildDetectedSceneTitle({
        sceneIndex: sc.index,
        changeReason: sc.changeReason,
        meanLuma: sel?.frame.meanLuma ?? 120,
        uiStructureScore: sel?.frame.uiStructureScore ?? 0.5,
        rawOcrText: ocr?.rawText,
        ocrHeadline: ocr?.headline,
      });

      sc.detectedTitle = titleInfo.title;
      sc.detectedKeywords = titleInfo.keywords;

      return {
        sceneId: sc.id,
        sceneIndex: sc.index,
        filename: sc.filename,
        timestampFormatted: sc.timestampFormatted,
        changeReason: sc.changeReason,
        technicalScore: sc.technicalScore,
        meanLuma: sel?.frame.meanLuma ?? 120,
        uiStructureScore: sel?.frame.uiStructureScore ?? 0.5,
        gridMeans: sel?.frame.gridMeans,
        prevGridMeans: prevSel?.frame.gridMeans,
        rawOcrText: ocr?.rawText ?? '',
        ocrHeadline: ocr?.headline,
      };
    });

    // Retain local upload inside jobDir for optional Video Clipping until job resets/expires
    job.sourceVideoPath = videoPath;
    job.sourceIsRemote = isRemoteStream;
    sourceVideoPath = undefined;

    let motionVideo: MotionVideoInfo | undefined;
    if (options.autoGenerateMotionVideo) {
      motionVideo = await runMotionGenerationForJob(
        job,
        fullMetadata.title ?? 'Technical Tutorial',
        options.includeVoiceOver,
        undefined,
        undefined,
        true
      );
      if (job.cancelled) return;
    }

    emitProgress(job, {
      stage: 'completed',
      progress: 100,
      message:
        motionVideo?.status === 'ready'
          ? `Extracted ${finalScenes.length} scenes and rendered ${motionVideo.durationSec}s motion-graphics video.`
          : `Extracted ${finalScenes.length} technical scenes at ${probe.width}×${probe.height}.`,
      scenesExtracted: finalScenes.length,
      totalScenesTarget: finalScenes.length,
      scenes: finalScenes,
      metadata: fullMetadata,
      motionVideo,
      canClipOriginalVideo: Boolean(job.sourceVideoPath),
    });
  } catch (err) {
    if (job.cancelled) return;

    const isStructured =
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      'message' in err;

    const errorInfo: ExtractionErrorInfo = isStructured
      ? (err as ExtractionErrorInfo)
      : {
          code: 'PROCESSING_FAILED',
          message:
            err instanceof Error ? err.message : 'Unexpected video processing error.',
          canFallbackToUpload: true,
        };

    emitProgress(job, {
      stage: 'failed',
      progress: 100,
      message: errorInfo.message,
      error: errorInfo,
    });
  } finally {
    if (sourceVideoPath && fs.existsSync(sourceVideoPath)) {
      try {
        fs.rmSync(sourceVideoPath, { force: true });
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

export function createJobWorkspace(): ExtractionJobRecord {
  ensureTempRoot();
  const jobId = crypto.randomUUID();
  const jobDir = path.join(TEMP_ROOT, jobId);
  const scenesDir = path.join(jobDir, 'scenes');
  const clipsDir = path.join(jobDir, 'clips');
  fs.mkdirSync(jobDir, { recursive: true });

  const createdAt = Date.now();
  const initialMsg = 'Initializing scene extraction pipeline…';
  const record: ExtractionJobRecord = {
    jobId,
    jobDir,
    scenesDir,
    clipsDir,
    emitter: new EventEmitter(),
    cancelled: false,
    createdAt,
    latestEvent: {
      jobId,
      stage: 'queued',
      progress: 1,
      message: initialMsg,
      startedAt: createdAt,
      logs: appendAgentLog([], initialMsg, 'info', 0),
    },
  };

  jobs.set(jobId, record);
  scheduleCleanup(record);
  return record;
}

export function startYouTubeExtractionJob(
  rawUrl: string,
  options: ExtractionOptions
): { job?: ExtractionJobRecord; validationError?: ExtractionErrorInfo } {
  const parsed = parseYouTubeUrl(rawUrl);
  if (!parsed.valid || !parsed.canonicalUrl) {
    return {
      validationError: {
        code: 'INVALID_URL',
        message: parsed.error ?? 'Invalid YouTube URL.',
        canFallbackToUpload: true,
      },
    };
  }

  const canonicalUrl = parsed.canonicalUrl;
  const job = createJobWorkspace();

  void runExtractionPipeline(job, options, async () => {
    emitProgress(job, {
      stage: 'acquiring',
      progress: 4,
      message: 'Fetching YouTube video details and stream…',
    });

    const oembed = await fetchYouTubeOEmbed(canonicalUrl);
    if (oembed?.title) {
      emitProgress(job, {
        stage: 'acquiring',
        progress: 6,
        message: `Acquiring "${oembed.title}"…`,
      });
    }

    const streamUrl = await resolveYouTubeStreamUrl(job, canonicalUrl, oembed);
    return {
      videoPath: streamUrl,
      isRemoteStream: true,
      metadataBase: {
        title: oembed?.title ?? 'YouTube Tutorial',
        author: oembed?.author,
        thumbnailUrl: oembed?.thumbnailUrl,
        sourceType: 'youtube',
        sourceLabel: canonicalUrl,
      },
    };
  });

  return { job };
}

function moveFileSafely(src: string, dest: string): void {
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'EXDEV') {
      fs.copyFileSync(src, dest);
      fs.rmSync(src, { force: true });
    } else {
      throw err;
    }
  }
}

interface ChunkedUploadSession {
  uploadId: string;
  jobDir: string;
  filePath: string;
  originalName: string;
  totalSize: number;
  receivedBytes: number;
  nextIndex: number;
  cleanupTimer: NodeJS.Timeout;
}

const chunkedUploads = new Map<string, ChunkedUploadSession>();

export function createChunkedUploadSession(
  originalName: string,
  totalSize: number
): { uploadId: string } {
  ensureTempRoot();
  const uploadId = crypto.randomUUID();
  const jobDir = path.join(TEMP_ROOT, uploadId);
  fs.mkdirSync(jobDir, { recursive: true });
  const safeExt = path.extname(originalName).replace(/[^a-zA-Z0-9.]/g, '') || '.mp4';
  const filePath = assertSafePath(jobDir, path.join(jobDir, `upload${safeExt}`));

  // Create empty target file
  fs.writeFileSync(filePath, Buffer.alloc(0));

  const cleanupTimer = setTimeout(() => {
    const session = chunkedUploads.get(uploadId);
    if (session) {
      chunkedUploads.delete(uploadId);
      try {
        fs.rmSync(session.jobDir, { recursive: true, force: true });
      } catch {
        // Ignore
      }
    }
  }, JOB_TTL_MS);
  cleanupTimer.unref();

  chunkedUploads.set(uploadId, {
    uploadId,
    jobDir,
    filePath,
    originalName,
    totalSize,
    receivedBytes: 0,
    nextIndex: 0,
    cleanupTimer,
  });

  return { uploadId };
}

export function appendUploadChunk(
  uploadId: string,
  chunkIndex: number,
  data: Buffer
): { ok: boolean; error?: string; receivedBytes?: number } {
  if (!isValidJobId(uploadId)) {
    return { ok: false, error: 'Invalid upload session ID.' };
  }
  const session = chunkedUploads.get(uploadId);
  if (!session) {
    return { ok: false, error: 'Upload session not found or expired.' };
  }
  if (chunkIndex === session.nextIndex - 1 && chunkIndex >= 0) {
    // Idempotent retry of the last chunk if the network dropped before the client read the 200 OK
    return { ok: true, receivedBytes: session.receivedBytes };
  }
  if (chunkIndex !== session.nextIndex) {
    return { ok: false, error: 'Out-of-order upload chunk received.' };
  }
  if (session.receivedBytes + data.length > 520 * 1024 * 1024) {
    return { ok: false, error: 'Uploaded video exceeds the 500 MB size limit.' };
  }

  fs.appendFileSync(session.filePath, data);
  session.receivedBytes += data.length;
  session.nextIndex += 1;

  return { ok: true, receivedBytes: session.receivedBytes };
}

export function takeChunkedUploadFile(uploadId: string): {
  jobDir?: string;
  filePath?: string;
  originalName?: string;
  error?: string;
} {
  if (!isValidJobId(uploadId)) {
    return { error: 'Invalid upload session ID.' };
  }
  const session = chunkedUploads.get(uploadId);
  if (!session) {
    return { error: 'Upload session not found or expired.' };
  }
  clearTimeout(session.cleanupTimer);
  chunkedUploads.delete(uploadId);
  return {
    jobDir: session.jobDir,
    filePath: session.filePath,
    originalName: session.originalName,
  };
}


export function completeChunkedUpload(
  uploadId: string,
  options: ExtractionOptions
): { job?: ExtractionJobRecord; error?: string } {
  if (!isValidJobId(uploadId)) {
    return { error: 'Invalid upload session ID.' };
  }
  const session = chunkedUploads.get(uploadId);
  if (!session) {
    return { error: 'Upload session not found or expired.' };
  }

  clearTimeout(session.cleanupTimer);
  chunkedUploads.delete(uploadId);

  const scenesDir = path.join(session.jobDir, 'scenes');
  const clipsDir = path.join(session.jobDir, 'clips');
  const createdAt = Date.now();
  const initialMsg = 'Initializing scene extraction pipeline…';
  const job: ExtractionJobRecord = {
    jobId: uploadId,
    jobDir: session.jobDir,
    scenesDir,
    clipsDir,
    emitter: new EventEmitter(),
    cancelled: false,
    createdAt,
    latestEvent: {
      jobId: uploadId,
      stage: 'queued',
      progress: 22,
      message: initialMsg,
      startedAt: createdAt,
      logs: appendAgentLog([], initialMsg, 'info', 0),
    },
  };

  jobs.set(uploadId, job);
  scheduleCleanup(job);

  const targetPath = session.filePath;
  const originalName = session.originalName;

  void runExtractionPipeline(job, options, async () => {
    emitProgress(job, {
      stage: 'acquiring',
      progress: 25,
      message: `Prepared uploaded file "${path.basename(originalName)}"…`,
    });

    return {
      videoPath: targetPath,
      metadataBase: {
        title: path.basename(originalName, path.extname(originalName)) || 'Uploaded Video',
        sourceType: 'upload',
        sourceLabel: path.basename(originalName),
      },
    };
  });

  return { job };
}

export function startUploadedVideoExtractionJob(
  uploadedFilePath: string,
  originalName: string,
  options: ExtractionOptions
): ExtractionJobRecord {
  const job = createJobWorkspace();
  const safeExt = path.extname(originalName).replace(/[^a-zA-Z0-9.]/g, '') || '.mp4';
  const targetPath = assertSafePath(job.jobDir, path.join(job.jobDir, `upload${safeExt}`));
  moveFileSafely(uploadedFilePath, targetPath);

  void runExtractionPipeline(job, options, async () => {
    emitProgress(job, {
      stage: 'acquiring',
      progress: 25,
      message: `Prepared uploaded file "${path.basename(originalName)}"…`,
    });

    return {
      videoPath: targetPath,
      metadataBase: {
        title: path.basename(originalName, path.extname(originalName)) || 'Uploaded Video',
        sourceType: 'upload',
        sourceLabel: path.basename(originalName),
      },
    };
  });

  return job;
}

const DEFAULT_MOTION_SETTINGS: MotionGlobalSettings = {
  transitionDurationSec: 0.45,
  playbackSpeed: 1,
  captionStyle: 'lower_third',
  frameStyle: 'browser_frame',
  showCursorFocus: true,
};

async function runMotionGenerationForJob(
  job: ExtractionJobRecord,
  videoTitle: string,
  includeVoiceOver: boolean,
  customScenes?: MotionScenePlan[],
  settings?: MotionGlobalSettings,
  partOfInitialPipeline = false
): Promise<MotionVideoInfo> {
  const sceneInputs = job.sceneInputs ?? [];
  const effectiveSettings: MotionGlobalSettings = {
    transitionDurationSec:
      settings?.transitionDurationSec ?? DEFAULT_MOTION_SETTINGS.transitionDurationSec,
    playbackSpeed: settings?.playbackSpeed ?? DEFAULT_MOTION_SETTINGS.playbackSpeed,
    captionStyle: settings?.captionStyle ?? DEFAULT_MOTION_SETTINGS.captionStyle,
    frameStyle: settings?.frameStyle ?? DEFAULT_MOTION_SETTINGS.frameStyle,
    showCursorFocus:
      typeof settings?.showCursorFocus === 'boolean'
        ? settings.showCursorFocus
        : DEFAULT_MOTION_SETTINGS.showCursorFocus,
  };
  let storyboard: MotionScenePlan[] = customScenes ? [...customScenes] : [];

  try {
    job.motionRendering = true;

    if (!customScenes) {
      const keyInputs = selectMotionKeyScenes(sceneInputs, 14);
      const missingOcrIndices: number[] = [];
      const missingOcrPaths: string[] = [];

      keyInputs.forEach((item, idx) => {
        if (typeof item.rawOcrText !== 'string') {
          missingOcrIndices.push(idx);
          missingOcrPaths.push(
            assertSafePath(job.scenesDir, path.join(job.scenesDir, item.filename))
          );
        }
      });

      const fetchedOcr =
        missingOcrPaths.length > 0
          ? await analyzeScenesOcr(missingOcrPaths, (done, total) => {
              if (job.cancelled) return;
              const basePct = partOfInitialPipeline ? 76 : 25;
              const span = partOfInitialPipeline ? 5 : 25;
              emitProgress(job, {
                stage: 'understanding',
                progress: Math.round(basePct + (done / Math.max(1, total)) * span),
                message: `Analyzing UI text & context (${done}/${total})…`,
              });
            })
          : [];

      if (job.cancelled) {
        return {
          status: 'failed',
          hasVoiceOver: false,
          scenes: [],
          settings: effectiveSettings,
        };
      }

      const missingMap = new Map<number, { rawText: string; headline?: string }>();
      missingOcrIndices.forEach((keyIdx, pos) => {
        missingMap.set(keyIdx, fetchedOcr[pos] ?? { rawText: '' });
      });

      const enriched = keyInputs.map((item, idx) => {
        const extra = missingMap.get(idx);
        return {
          ...item,
          rawOcrText: item.rawOcrText ?? extra?.rawText ?? '',
          ocrHeadline: item.ocrHeadline ?? extra?.headline,
        };
      });
      storyboard = buildMotionStoryboard(enriched);
    }

    let voiceClips: Array<{ wavPath: string; durationSec: number } | null> =
      storyboard.map(() => null);
    let voiceModelName: string | undefined;
    const voiceDir = path.join(job.jobDir, 'motion-voice');

    if (includeVoiceOver && storyboard.length > 0) {
      emitProgress(job, {
        stage: 'voicing',
        progress: partOfInitialPipeline ? 82 : 52,
        message: 'Generating synchronized neural voice-over narration…',
        motionVideo: {
          status: 'rendering',
          hasVoiceOver: false,
          scenes: storyboard,
          settings: effectiveSettings,
        },
      });

      const voiceResult = await synthesizeVoiceOvers(
        storyboard.map((s) => s.narrationText),
        voiceDir
      );
      if (voiceResult.available) {
        voiceClips = voiceResult.clips;
        voiceModelName = voiceResult.voiceModelName;
      }
    }

    if (job.cancelled) {
      return {
        status: 'failed',
        hasVoiceOver: false,
        scenes: storyboard,
        settings: effectiveSettings,
      };
    }

    const outVideoPath = path.join(job.jobDir, 'motion_video.mp4');
    const outPosterPath = path.join(job.jobDir, 'motion_poster.jpg');
    const renderInput = {
      workDir: job.jobDir,
      scenesDir: job.scenesDir,
      outVideoPath,
      outPosterPath,
      videoTitle,
      scenes: storyboard,
      voiceClips,
      settings: effectiveSettings,
      isCancelled: () => job.cancelled,
      onProgress: (pct: number, msg: string) => {
        const mappedPct = partOfInitialPipeline
          ? Math.min(98, Math.round(84 + ((pct - 68) / 30) * 14))
          : Math.min(98, Math.round(58 + ((pct - 68) / 30) * 40));
        emitProgress(job, {
          stage: 'animating',
          progress: mappedPct,
          message: msg,
          motionVideo: {
            status: 'rendering',
            hasVoiceOver: Boolean(voiceModelName),
            voiceModelName,
            scenes: storyboard,
            settings: effectiveSettings,
          },
        });
      },
    };

    let renderResult: MotionRenderOutput;
    try {
      renderResult = await renderRemotionMotionVideo(renderInput);
    } catch (remotionErr) {
      if (job.cancelled) {
        throw remotionErr;
      }
      renderResult = await generateMotionGraphicsVideo(renderInput);
    }

    try {
      fs.rmSync(voiceDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }

    const cacheBust = Date.now();
    const readyInfo: MotionVideoInfo = {
      status: 'ready',
      videoUrl: `/api/jobs/${job.jobId}/motion/video?v=${cacheBust}`,
      posterUrl: fs.existsSync(outPosterPath)
        ? `/api/jobs/${job.jobId}/motion/poster?v=${cacheBust}`
        : undefined,
      downloadUrl: `/api/jobs/${job.jobId}/motion/video?download=1&v=${cacheBust}`,
      durationSec: renderResult.durationSec,
      width: renderResult.width,
      height: renderResult.height,
      fileSizeBytes: renderResult.fileSizeBytes,
      hasVoiceOver: renderResult.hasVoiceOver,
      voiceModelName: renderResult.hasVoiceOver ? voiceModelName : undefined,
      scenes: storyboard,
      settings: effectiveSettings,
    };
    return readyInfo;
  } catch (err) {
    return {
      status: 'failed',
      hasVoiceOver: false,
      scenes: storyboard,
      settings: effectiveSettings,
      errorMessage:
        err instanceof Error ? err.message : 'Motion graphics rendering failed.',
    };
  } finally {
    job.motionRendering = false;
  }
}

export function triggerMotionVideoRegeneration(
  jobId: string,
  options: {
    includeVoiceOver: boolean;
    videoTitle?: string;
    customScenes?: MotionScenePlan[];
    settings?: MotionGlobalSettings;
  }
): { started: boolean; error?: string } {
  const job = getJob(jobId);
  if (!job) {
    return { started: false, error: 'Extraction job not found or expired.' };
  }
  if (!job.sceneInputs || job.sceneInputs.length === 0) {
    return { started: false, error: 'No extracted scenes are available for this job.' };
  }
  if (job.motionRendering) {
    return { started: false, error: 'A motion video render is already in progress.' };
  }

  scheduleCleanup(job);
  const title =
    options.videoTitle?.trim() ||
    job.latestEvent.metadata?.title ||
    'Technical Tutorial';

  void (async () => {
    const info = await runMotionGenerationForJob(
      job,
      title,
      options.includeVoiceOver,
      options.customScenes,
      options.settings,
      false
    );
    if (job.cancelled) return;
    emitProgress(job, {
      stage: 'completed',
      progress: 100,
      message:
        info.status === 'ready'
          ? `Rendered ${info.durationSec}s motion-graphics video.`
          : info.errorMessage || 'Motion video generation stopped.',
      motionVideo: info,
    });
  })();

  return { started: true };
}

export async function triggerVideoClippingJob(
  jobId: string,
  options: {
    sourceMode: 'original' | 'motion';
    ranges: VideoClipRange[];
  }
): Promise<{ clips?: VideoClipItem[]; error?: string }> {
  const job = getJob(jobId);
  if (!job) {
    return { error: 'Extraction job not found or expired.' };
  }
  if (job.clipRendering) {
    return { error: 'Video clips are already being generated.' };
  }

  scheduleCleanup(job);

  let sourcePath: string | null = null;
  let isRemote = false;
  let durationSec = job.latestEvent.metadata?.durationSec ?? 0;
  let width = job.latestEvent.metadata?.width ?? 1280;
  let height = job.latestEvent.metadata?.height ?? 720;

  if (options.sourceMode === 'motion') {
    const motionPath = resolveMotionVideoPath(jobId);
    if (!motionPath) {
      return { error: 'Generate the Motion Graphics video first before clipping it.' };
    }
    sourcePath = motionPath;
    durationSec = job.latestEvent.motionVideo?.durationSec ?? durationSec;
    width = job.latestEvent.motionVideo?.width ?? 1280;
    height = job.latestEvent.motionVideo?.height ?? 720;
  } else {
    if (!job.sourceVideoPath) {
      return { error: 'Original video stream is no longer available for clipping.' };
    }
    if (!job.sourceIsRemote && !fs.existsSync(job.sourceVideoPath)) {
      return { error: 'Uploaded source video file expired.' };
    }
    sourcePath = job.sourceVideoPath;
    isRemote = Boolean(job.sourceIsRemote);
  }

  try {
    job.clipRendering = true;
    const clips = await cutVideoIntoClips({
      jobId: job.jobId,
      sourcePath,
      sourceMode: options.sourceMode,
      isRemoteStream: isRemote,
      clipsDir: job.clipsDir,
      durationSec: Math.max(0.5, durationSec),
      width,
      height,
      ranges: options.ranges.slice(0, 16),
      isCancelled: () => job.cancelled,
    });

    job.latestEvent = {
      ...job.latestEvent,
      clips,
    };
    return { clips };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : 'Unable to split video into clips.',
    };
  } finally {
    job.clipRendering = false;
  }
}

export function resolveClipFilePath(jobId: string, filename: string): string | null {
  const job = getJob(jobId);
  if (!job || !isValidClipFilename(filename)) return null;
  const candidate = assertSafePath(job.clipsDir, path.join(job.clipsDir, filename));
  if (!fs.existsSync(candidate)) return null;
  return candidate;
}

export function streamClipsZip(job: ExtractionJobRecord, res: Response): void {
  const clips = job.latestEvent.clips ?? [];
  if (clips.length === 0) {
    res.status(404).json({ error: 'No generated video clips available.' });
    return;
  }

  const baseName = (job.latestEvent.metadata?.title || 'video')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'video';

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${baseName}_clips.zip"`);

  const archive = new ZipArchive({ zlib: { level: 3 } });
  archive.on('error', () => {
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to assemble clips ZIP archive.' });
    } else {
      res.end();
    }
  });

  archive.pipe(res);

  for (const clip of clips) {
    const filePath = assertSafePath(job.clipsDir, path.join(job.clipsDir, clip.filename));
    if (fs.existsSync(filePath)) {
      archive.file(filePath, { name: clip.filename });
    }
  }

  void archive.finalize();
}

export function resolveMotionVideoPath(jobId: string): string | null {
  const job = getJob(jobId);
  if (!job) return null;
  const candidate = assertSafePath(job.jobDir, path.join(job.jobDir, 'motion_video.mp4'));
  if (!fs.existsSync(candidate)) return null;
  return candidate;
}

export function resolveMotionPosterPath(jobId: string): string | null {
  const job = getJob(jobId);
  if (!job) return null;
  const candidate = assertSafePath(job.jobDir, path.join(job.jobDir, 'motion_poster.jpg'));
  if (!fs.existsSync(candidate)) return null;
  return candidate;
}

export function resolveSceneFilePath(jobId: string, filename: string): string | null {
  const job = getJob(jobId);
  if (!job || !isValidSceneFilename(filename)) return null;
  const candidate = assertSafePath(job.scenesDir, path.join(job.scenesDir, filename));
  if (!fs.existsSync(candidate)) return null;
  return candidate;
}

export function deleteExtractedScene(
  jobId: string,
  filename: string
): {
  deleted: boolean;
  scenes?: ExtractedScene[];
  motionScenes?: MotionScenePlan[];
  error?: string;
} {
  const job = getJob(jobId);
  if (!job) {
    return { deleted: false, error: 'Extraction job not found or expired.' };
  }
  if (!isValidSceneFilename(filename)) {
    return { deleted: false, error: 'Invalid scene filename.' };
  }
  scheduleCleanup(job);

  const currentScenes = job.latestEvent.scenes ?? [];
  const { removed, scenes: nextScenes } = removeSceneByFilename(currentScenes, filename);
  if (!removed) {
    return { deleted: false, error: 'Scene image not found.' };
  }

  const candidate = assertSafePath(job.scenesDir, path.join(job.scenesDir, filename));
  try {
    fs.rmSync(candidate, { force: true });
  } catch {
    // Ignore file removal error if already missing
  }

  if (job.sceneInputs) {
    job.sceneInputs = job.sceneInputs
      .filter((item) => item.filename !== filename)
      .map((item, idx) => ({ ...item, sceneIndex: idx + 1 }));
  }

  let nextMotionVideo = job.latestEvent.motionVideo;
  if (nextMotionVideo && Array.isArray(nextMotionVideo.scenes)) {
    nextMotionVideo = {
      ...nextMotionVideo,
      scenes: removeMotionScenesBySceneId(nextMotionVideo.scenes, removed.id),
    };
  }

  job.latestEvent = {
    ...job.latestEvent,
    scenes: nextScenes,
    motionVideo: nextMotionVideo,
  };

  return {
    deleted: true,
    scenes: nextScenes,
    motionScenes: nextMotionVideo?.scenes,
  };
}

export function deleteGeneratedClip(
  jobId: string,
  filename: string
): { deleted: boolean; clips?: VideoClipItem[]; error?: string } {
  const job = getJob(jobId);
  if (!job) {
    return { deleted: false, error: 'Extraction job not found or expired.' };
  }
  if (!isValidClipFilename(filename)) {
    return { deleted: false, error: 'Invalid video clip filename.' };
  }
  scheduleCleanup(job);

  const currentClips = job.latestEvent.clips ?? [];
  const { removed, clips: nextClips } = removeClipByFilename(currentClips, filename);
  if (!removed) {
    return { deleted: false, error: 'Video clip not found.' };
  }

  const candidate = assertSafePath(job.clipsDir, path.join(job.clipsDir, filename));
  try {
    fs.rmSync(candidate, { force: true });
  } catch {
    // Ignore file removal error if already missing
  }

  job.latestEvent = {
    ...job.latestEvent,
    clips: nextClips,
  };

  return {
    deleted: true,
    clips: nextClips,
  };
}

function resolveOrderedScenes(
  scenes: ExtractedScene[],
  orderedFilenames?: string[]
): ExtractedScene[] {
  if (!orderedFilenames || orderedFilenames.length === 0) {
    return scenes;
  }
  const byFilename = new Map(scenes.map((s) => [s.filename, s]));
  const ordered: ExtractedScene[] = [];
  const used = new Set<string>();
  for (const name of orderedFilenames) {
    const match = byFilename.get(name);
    if (match && !used.has(name)) {
      ordered.push(match);
      used.add(name);
    }
  }
  for (const sc of scenes) {
    if (!used.has(sc.filename)) {
      ordered.push(sc);
    }
  }
  return ordered;
}

export function streamScenesZip(
  job: ExtractionJobRecord,
  res: Response,
  orderedFilenames?: string[]
): void {
  const rawScenes = job.latestEvent.scenes ?? [];
  if (rawScenes.length === 0) {
    res.status(404).json({ error: 'No extracted scenes available.' });
    return;
  }
  const scenes = resolveOrderedScenes(rawScenes, orderedFilenames);

  const baseName = (job.latestEvent.metadata?.title || 'scenes')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'scenes';

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${baseName}_scenes.zip"`);

  const archive = new ZipArchive({ zlib: { level: 6 } });
  archive.on('error', () => {
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to assemble ZIP archive.' });
    } else {
      res.end();
    }
  });

  archive.pipe(res);

  scenes.forEach((scene, idx) => {
    const filePath = assertSafePath(job.scenesDir, path.join(job.scenesDir, scene.filename));
    if (fs.existsSync(filePath)) {
      const exportName = orderedFilenames?.length
        ? `${String(idx + 1).padStart(3, '0')}_${scene.filename}`
        : scene.filename;
      archive.file(filePath, { name: exportName });
    }
  });

  void archive.finalize();
}

export function streamScenesPdf(
  job: ExtractionJobRecord,
  res: Response,
  orderedFilenames?: string[]
): void {
  const rawScenes = job.latestEvent.scenes ?? [];
  if (rawScenes.length === 0) {
    res.status(404).json({ error: 'No extracted scenes available.' });
    return;
  }
  const scenes = resolveOrderedScenes(rawScenes, orderedFilenames);

  const baseName = (job.latestEvent.metadata?.title || 'scenes')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'scenes';

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${baseName}_scenes.pdf"`);

  const doc = new PDFDocument({
    autoFirstPage: false,
    info: {
      Title: job.latestEvent.metadata?.title ?? 'Extracted Technical Scenes',
      Creator: 'Scene Extractor',
    },
  });

  doc.on('error', () => {
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to generate PDF document.' });
    } else {
      res.end();
    }
  });

  doc.pipe(res);

  const MAX_PDF_DIM = 14400;
  for (const scene of scenes) {
    const filePath = assertSafePath(job.scenesDir, path.join(job.scenesDir, scene.filename));
    if (!fs.existsSync(filePath)) continue;

    let pageW = Math.max(1, scene.width);
    let pageH = Math.max(1, scene.height);
    if (pageW > MAX_PDF_DIM || pageH > MAX_PDF_DIM) {
      const scale = Math.min(MAX_PDF_DIM / pageW, MAX_PDF_DIM / pageH);
      pageW = Math.round(pageW * scale);
      pageH = Math.round(pageH * scale);
    }

    doc.addPage({ size: [pageW, pageH], margin: 0 });
    doc.image(filePath, 0, 0, { width: pageW, height: pageH });
  }

  doc.end();
}
