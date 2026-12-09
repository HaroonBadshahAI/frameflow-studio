import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { VideoClipItem, VideoClipRange } from '../types/extraction.ts';

const execFileAsync = promisify(execFile);

export interface CutVideoClipsInput {
  jobId: string;
  sourcePath: string;
  sourceMode: 'original' | 'motion';
  isRemoteStream?: boolean;
  clipsDir: string;
  durationSec: number;
  width: number;
  height: number;
  ranges: VideoClipRange[];
  isCancelled?: () => boolean;
  onProgress?: (done: number, total: number) => void;
}

async function hasAudioStream(videoPath: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'a:0',
        '-show_entries',
        'stream=codec_type',
        '-of',
        'csv=p=0',
        videoPath,
      ],
      { timeout: 10000 }
    );
    return stdout.trim().length > 0;
  } catch {
    return false;
  }
}

export async function cutVideoIntoClips(
  input: CutVideoClipsInput
): Promise<VideoClipItem[]> {
  const {
    jobId,
    sourcePath,
    sourceMode,
    isRemoteStream = false,
    clipsDir,
    durationSec,
    width,
    height,
    ranges,
    isCancelled,
    onProgress,
  } = input;

  if (ranges.length === 0) {
    throw new Error('At least one clip time range is required.');
  }

  fs.mkdirSync(clipsDir, { recursive: true });
  // Clear prior batch clips cleanly
  for (const entry of fs.readdirSync(clipsDir)) {
    if (entry.endsWith('.mp4')) {
      try {
        fs.rmSync(path.join(clipsDir, entry), { force: true });
      } catch {
        // Ignore
      }
    }
  }

  const audioAvailable = await hasAudioStream(sourcePath);
  const results: VideoClipItem[] = [];

  for (let i = 0; i < ranges.length; i++) {
    if (isCancelled?.()) {
      throw new Error('Job cancelled');
    }

    const r = ranges[i];
    const clampedStart = Math.max(0, Math.min(durationSec - 0.3, r.startSec));
    const clampedEnd = Math.max(clampedStart + 0.35, Math.min(durationSec, r.endSec));
    const clipDuration = Number((clampedEnd - clampedStart).toFixed(2));
    const startMs = Math.round(clampedStart * 1000);
    const endMs = Math.round(clampedEnd * 1000);

    const filename = `clip_${String(i + 1).padStart(3, '0')}_${startMs}_${endMs}.mp4`;
    const outPath = path.join(clipsDir, filename);

    // Ensure even dimensions required by H.264 yuv420p
    const args: string[] = ['-v', 'error', '-y'];
    if (isRemoteStream) {
      args.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5');
    }
    args.push(
      '-ss',
      clampedStart.toFixed(3),
      '-i',
      sourcePath,
      '-t',
      clipDuration.toFixed(3),
      '-vf',
      'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      ...(audioAvailable ? ['-c:a', 'aac', '-b:a', '128k'] : ['-an']),
      '-movflags',
      '+faststart',
      outPath
    );

    await execFileAsync('ffmpeg', args, { timeout: 60000 });
    const stat = fs.statSync(outPath);

    results.push({
      id: `${jobId}-clip-${i + 1}-${Date.now()}`,
      index: i + 1,
      title: r.title.trim() || `Clip ${String(i + 1).padStart(2, '0')}`,
      filename,
      sourceMode,
      startSec: Number(clampedStart.toFixed(2)),
      endSec: Number(clampedEnd.toFixed(2)),
      durationSec: clipDuration,
      width: width - (width % 2),
      height: height - (height % 2),
      fileSizeBytes: stat.size,
      url: `/api/jobs/${jobId}/clips/${filename}`,
      downloadUrl: `/api/jobs/${jobId}/clips/${filename}?download=1`,
    });

    onProgress?.(i + 1, ranges.length);
  }

  return results;
}
