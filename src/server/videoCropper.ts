import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  clampNormalizedRect,
  clampVideoTrimRange,
  isFullCropRect,
  resolveDisplayVideoDimensions,
  toPixelCropRect,
  type NormalizedRect,
} from '../lib/imageEditor.ts';
import { parseSubtitleText, type SubtitleCue } from '../lib/subtitles.ts';

const execFileAsync = promisify(execFile);

export interface VideoStreamInfo {
  width: number;
  height: number;
  durationSec: number;
  hasAudio: boolean;
}

export async function probeVideoStreamInfo(
  videoPath: string
): Promise<VideoStreamInfo> {
  const { stdout } = await execFileAsync(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_streams',
      '-show_format',
      '-of',
      'json',
      videoPath,
    ],
    { timeout: 15000 }
  );

  const parsed = JSON.parse(stdout) as {
    streams?: Array<{
      codec_type?: string;
      width?: number;
      height?: number;
      duration?: string | number;
      tags?: { rotate?: string | number };
      side_data_list?: Array<{ rotation?: number }>;
    }>;
    format?: {
      duration?: string | number;
    };
  };

  const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
  const hasAudio = Boolean(parsed.streams?.some((s) => s.codec_type === 'audio'));

  const rotationSide = videoStream?.side_data_list?.find(
    (s) => typeof s.rotation === 'number'
  )?.rotation;
  const rotationTag = Number(videoStream?.tags?.rotate);
  const rotationDeg = Number.isFinite(rotationSide)
    ? Number(rotationSide)
    : Number.isFinite(rotationTag)
      ? rotationTag
      : 0;

  const { width, height } = resolveDisplayVideoDimensions(
    Number(videoStream?.width) || 1280,
    Number(videoStream?.height) || 720,
    rotationDeg
  );

  const fmtDur = Number(parsed.format?.duration);
  const streamDur = Number(videoStream?.duration);
  const durationSec =
    Number.isFinite(fmtDur) && fmtDur > 0
      ? fmtDur
      : Number.isFinite(streamDur) && streamDur > 0
        ? streamDur
        : 600;

  return { width, height, durationSec, hasAudio };
}

export interface CropAndTrimInput {
  inputPath: string;
  outputPath: string;
  cropRect: NormalizedRect;
  startSec: number;
  endSec: number;
}

function buildFfmpegCropArgs(params: {
  inputPath: string;
  outputPath: string;
  startSec: number;
  trimDuration: number;
  vf: string;
  includeAudio: boolean;
}): string[] {
  const { inputPath, outputPath, startSec, trimDuration, vf, includeAudio } = params;

  const args: string[] = ['-v', 'error', '-y'];
  if (startSec > 0.005) {
    args.push('-ss', startSec.toFixed(3));
  }
  args.push(
    '-i',
    inputPath,
    '-t',
    trimDuration.toFixed(3),
    '-vf',
    vf,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    ...(includeAudio ? ['-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '44100'] : ['-an']),
    '-avoid_negative_ts',
    'make_zero',
    '-movflags',
    '+faststart',
    outputPath
  );
  return args;
}

export async function cropAndTrimVideoFile(
  input: CropAndTrimInput
): Promise<{ width: number; height: number; durationSec: number; fileSizeBytes: number }> {
  const info = await probeVideoStreamInfo(input.inputPath);
  const normRect = clampNormalizedRect(input.cropRect, 0.05);
  const fullFrame = isFullCropRect(normRect);
  const pixelCrop = toPixelCropRect(normRect, info.width, info.height, true);
  const trim = clampVideoTrimRange(
    input.startSec,
    input.endSec,
    info.durationSec,
    0.4
  );

  const trimDuration = Number((trim.endSec - trim.startSec).toFixed(3));
  const outWidth = fullFrame ? info.width - (info.width % 2) : pixelCrop.width;
  const outHeight = fullFrame ? info.height - (info.height % 2) : pixelCrop.height;
  const vf = fullFrame
    ? 'scale=trunc(iw/2)*2:trunc(ih/2)*2'
    : `crop=${pixelCrop.width}:${pixelCrop.height}:${pixelCrop.x}:${pixelCrop.y},scale=trunc(iw/2)*2:trunc(ih/2)*2`;

  const primaryArgs = buildFfmpegCropArgs({
    inputPath: input.inputPath,
    outputPath: input.outputPath,
    startSec: trim.startSec,
    trimDuration,
    vf,
    includeAudio: info.hasAudio,
  });

  try {
    await execFileAsync('ffmpeg', primaryArgs, { timeout: 120000 });
  } catch (primaryErr) {
    if (!info.hasAudio) {
      throw primaryErr;
    }
    // Retry without audio in case the container's audio stream is corrupt/unsupported
    const videoOnlyArgs = buildFfmpegCropArgs({
      inputPath: input.inputPath,
      outputPath: input.outputPath,
      startSec: trim.startSec,
      trimDuration,
      vf,
      includeAudio: false,
    });
    await execFileAsync('ffmpeg', videoOnlyArgs, { timeout: 120000 });
  }

  const stat = fs.statSync(input.outputPath);
  if (stat.size < 100) {
    throw new Error('FFmpeg produced an empty output file for the selected trim range.');
  }

  return {
    width: outWidth,
    height: outHeight,
    durationSec: trimDuration,
    fileSizeBytes: stat.size,
  };
}

export interface AsyncCropJobRecord {
  cropJobId: string;
  status: 'processing' | 'ready' | 'failed';
  outputPath: string;
  filename: string;
  width?: number;
  height?: number;
  durationSec?: number;
  fileSizeBytes?: number;
  error?: string;
  cleanupTimer?: NodeJS.Timeout;
  cleanupAll: () => void;
}

const CROP_JOB_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asyncCropJobs = new Map<string, AsyncCropJobRecord>();

export function buildSafeOutputFilename(
  originalName: string,
  width: number,
  height: number,
  cropRect: NormalizedRect
): string {
  const baseName =
    path
      .basename(originalName || 'video.mp4', path.extname(originalName || 'video.mp4'))
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'video';
  const suffix = isFullCropRect(cropRect) ? '_trimmed' : `_cropped_${width}x${height}`;
  return `${baseName}${suffix}.mp4`;
}

export function startAsyncCropJob(params: {
  inputPath: string;
  outputPath: string;
  originalName: string;
  cropRect: NormalizedRect;
  startSec: number;
  endSec: number;
  cleanupAll: () => void;
}): AsyncCropJobRecord {
  const cropJobId = crypto.randomUUID();
  const record: AsyncCropJobRecord = {
    cropJobId,
    status: 'processing',
    outputPath: params.outputPath,
    filename: 'trimmed_video.mp4',
    cleanupAll: params.cleanupAll,
  };

  asyncCropJobs.set(cropJobId, record);

  const scheduleEviction = (delayMs: number) => {
    if (record.cleanupTimer) clearTimeout(record.cleanupTimer);
    record.cleanupTimer = setTimeout(() => {
      asyncCropJobs.delete(cropJobId);
      record.cleanupAll();
    }, delayMs);
    record.cleanupTimer.unref();
  };

  void (async () => {
    try {
      const result = await cropAndTrimVideoFile({
        inputPath: params.inputPath,
        outputPath: params.outputPath,
        cropRect: params.cropRect,
        startSec: params.startSec,
        endSec: params.endSec,
      });
      // Remove source upload file once output MP4 is generated; keep output for download
      try {
        if (params.inputPath !== params.outputPath) {
          fs.rmSync(params.inputPath, { force: true });
        }
      } catch {
        // Ignore
      }
      record.status = 'ready';
      record.width = result.width;
      record.height = result.height;
      record.durationSec = result.durationSec;
      record.fileSizeBytes = result.fileSizeBytes;
      record.filename = buildSafeOutputFilename(
        params.originalName,
        result.width,
        result.height,
        params.cropRect
      );
      scheduleEviction(10 * 60 * 1000);
    } catch (err) {
      record.status = 'failed';
      record.error =
        err instanceof Error ? err.message : 'Unable to trim or crop video with FFmpeg.';
      try {
        params.cleanupAll();
      } catch {
        // Ignore
      }
      scheduleEviction(2 * 60 * 1000);
    }
  })();

  return record;
}

export function getAsyncCropJob(cropJobId: string): AsyncCropJobRecord | undefined {
  if (!CROP_JOB_UUID_REGEX.test(cropJobId)) return undefined;
  return asyncCropJobs.get(cropJobId);
}

export interface ExtractedEmbeddedSubtitle {
  id: string;
  label: string;
  language: string;
  cues: SubtitleCue[];
}

const TEXT_SUBTITLE_CODECS = new Set([
  'subrip',
  'srt',
  'mov_text',
  'webvtt',
  'ass',
  'ssa',
  'text',
  'ttml',
]);

export async function extractEmbeddedSubtitles(
  videoPath: string
): Promise<ExtractedEmbeddedSubtitle[]> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        's',
        '-show_entries',
        'stream=index,codec_name:stream_tags=language,title',
        '-of',
        'json',
        videoPath,
      ],
      { timeout: 15000 }
    );

    const parsed = JSON.parse(stdout) as {
      streams?: Array<{
        index?: number;
        codec_name?: string;
        tags?: { language?: string; title?: string };
      }>;
    };

    const subtitleStreams = (parsed.streams ?? []).filter(
      (s) => s.codec_name && TEXT_SUBTITLE_CODECS.has(s.codec_name.toLowerCase())
    );

    const results: ExtractedEmbeddedSubtitle[] = [];
    for (let sIdx = 0; sIdx < Math.min(4, subtitleStreams.length); sIdx++) {
      const stream = subtitleStreams[sIdx];
      try {
        const { stdout: vttRaw } = await execFileAsync(
          'ffmpeg',
          [
            '-v',
            'error',
            '-i',
            videoPath,
            '-map',
            `0:s:${sIdx}`,
            '-f',
            'webvtt',
            'pipe:1',
          ],
          { timeout: 15000, maxBuffer: 4 * 1024 * 1024 }
        );
        const cues = parseSubtitleText(vttRaw);
        if (cues.length > 0) {
          const lang = stream.tags?.language || 'und';
          const title = stream.tags?.title || `Embedded Track ${sIdx + 1}`;
          results.push({
            id: `embedded-${sIdx}-${lang}`,
            label: title,
            language: lang,
            cues,
          });
        }
      } catch {
        // Skip unsupported or corrupted individual subtitle stream
      }
    }

    return results;
  } catch {
    return [];
  }
}
