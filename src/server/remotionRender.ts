import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { bundle } from '@remotion/bundler';
import { makeCancelSignal, renderMedia, selectComposition } from '@remotion/renderer';
import { REMOTION_FPS, computeRemotionTimeline } from '../lib/motionTimeline.ts';
import type { MotionGlobalSettings } from '../types/extraction.ts';
import type { MotionRenderInput, MotionRenderOutput } from './motionRenderer.ts';

const execFileAsync = promisify(execFile);

let cachedBundlePromise: Promise<string> | null = null;

function resolveChromiumExecutable(): string | null {
  const candidates = [
    process.env.REMOTION_BROWSER_EXECUTABLE,
    process.env.PUPPETEER_EXECUTABLE_PATH,
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) {
      return c;
    }
  }
  return null;
}

async function getRemotionBundleLocation(): Promise<string> {
  if (!cachedBundlePromise) {
    const entryPoint = path.resolve(process.cwd(), 'src/remotion/Root.tsx');
    const outDir = path.join(os.tmpdir(), 'scene-extractor-remotion-bundle');
    cachedBundlePromise = bundle({
      entryPoint,
      outDir,
    }).catch((err) => {
      cachedBundlePromise = null;
      throw err;
    });
  }
  return cachedBundlePromise;
}

function buildAtempoChain(speed: number): string {
  const clamped = Math.max(0.5, Math.min(2.5, speed));
  if (Math.abs(clamped - 1) < 0.03) return '';
  if (clamped <= 2.0) return `atempo=${clamped.toFixed(2)},`;
  return `atempo=2.00,atempo=${(clamped / 2).toFixed(2)},`;
}

export async function renderRemotionMotionVideo(
  input: MotionRenderInput
): Promise<MotionRenderOutput> {
  const {
    workDir,
    scenesDir,
    outVideoPath,
    outPosterPath,
    videoTitle,
    scenes,
    voiceClips,
    settings,
    onProgress,
    isCancelled,
  } = input;

  if (scenes.length === 0) {
    throw new Error('No scenes available for Remotion rendering.');
  }

  const effectiveSettings: MotionGlobalSettings = {
    transitionDurationSec: settings?.transitionDurationSec ?? 0.45,
    playbackSpeed: settings?.playbackSpeed ?? 1,
    captionStyle: settings?.captionStyle ?? 'lower_third',
    frameStyle: settings?.frameStyle ?? 'browser_frame',
    showCursorFocus: settings?.showCursorFocus ?? true,
  };

  const timeline = computeRemotionTimeline(scenes, effectiveSettings, REMOTION_FPS);
  const totalDurationSec = timeline.totalFrames / REMOTION_FPS;

  onProgress?.(70, 'Preparing Remotion motion graphics composition…');
  const bundleLocation = await getRemotionBundleLocation();
  if (isCancelled?.()) {
    throw new Error('Job cancelled');
  }

  const sceneUrlMap: Record<string, string> = {};
  for (const scene of scenes) {
    const imgPath = path.join(scenesDir, scene.filename);
    if (!fs.existsSync(imgPath)) continue;
    const ext = path.extname(scene.filename).toLowerCase();
    const mime =
      ext === '.jpg' || ext === '.jpeg'
        ? 'image/jpeg'
        : ext === '.webp'
          ? 'image/webp'
          : 'image/png';
    const b64 = fs.readFileSync(imgPath).toString('base64');
    sceneUrlMap[scene.filename] = `data:${mime};base64,${b64}`;
  }

  const inputProps = {
    videoTitle: videoTitle || 'Technical Tutorial Walkthrough',
    scenes,
    sceneUrlMap,
    settings: effectiveSettings,
  };

  const browserExecutable = resolveChromiumExecutable();
  const composition = await selectComposition({
    serveUrl: bundleLocation,
    id: 'TutorialWalkthrough',
    inputProps,
    ...(browserExecutable ? { browserExecutable } : {}),
    chromiumOptions: {
      gl: 'swiftshader',
      disableWebSecurity: true,
    },
  });

  if (isCancelled?.()) {
    throw new Error('Job cancelled');
  }

  const silentPath = path.join(workDir, 'motion_remotion_silent.mp4');
  let lastReported = 72;
  onProgress?.(72, 'Rendering animated typography & UI scenes with Remotion…');

  const { cancelSignal, cancel } = makeCancelSignal();
  const cancelPoll = setInterval(() => {
    if (isCancelled?.()) {
      cancel();
    }
  }, 400);

  try {
    await renderMedia({
      composition,
      serveUrl: bundleLocation,
      codec: 'h264',
      pixelFormat: 'yuv420p',
      crf: 20,
      outputLocation: silentPath,
      inputProps,
      cancelSignal,
      ...(browserExecutable ? { browserExecutable } : {}),
      chromiumOptions: {
        gl: 'swiftshader',
        disableWebSecurity: true,
      },
      concurrency: 2,
      onProgress: ({ progress }) => {
        const pct = Math.min(93, Math.round(72 + progress * 21));
        if (pct > lastReported) {
          lastReported = pct;
          onProgress?.(pct, `Rendering Remotion frames (${Math.round(progress * 100)}%)…`);
        }
      },
    });
  } finally {
    clearInterval(cancelPoll);
  }

  if (isCancelled?.()) {
    try {
      fs.rmSync(silentPath, { force: true });
    } catch {
      // Ignore cleanup
    }
    throw new Error('Job cancelled');
  }

  const validVoices: Array<{ wavPath: string; delayMs: number; atempo: string }> = [];
  const globalSpeed = Math.max(0.5, Math.min(2.5, effectiveSettings.playbackSpeed));
  for (let i = 0; i < timeline.slots.length; i++) {
    const voice = voiceClips[i];
    if (voice && fs.existsSync(voice.wavPath)) {
      const slotStartSec = timeline.slots[i].fromFrame / REMOTION_FPS;
      const delayMs = Math.max(0, Math.round((slotStartSec + 0.35) * 1000));
      const sceneRate = timeline.slots[i].scene.playbackRate ?? 1;
      validVoices.push({
        wavPath: voice.wavPath,
        delayMs,
        atempo: buildAtempoChain(globalSpeed * sceneRate),
      });
    }
  }

  const hasVoiceOver = validVoices.length > 0;

  if (hasVoiceOver) {
    onProgress?.(95, 'Synchronizing Piper voice-over onto Remotion MP4…');
    const ffmpegArgs = ['-v', 'error', '-y', '-i', silentPath];
    const filterParts: string[] = [];
    const delayedLabels: string[] = [];

    for (let k = 0; k < validVoices.length; k++) {
      const v = validVoices[k];
      ffmpegArgs.push('-i', v.wavPath);
      const inputIdx = k + 1;
      const lbl = `[a${k}]`;
      filterParts.push(
        `[${inputIdx}:a]${v.atempo}aformat=sample_rates=44100:channel_layouts=stereo,afade=t=in:d=0.04,adelay=${v.delayMs}|${v.delayMs}${lbl}`
      );
      delayedLabels.push(lbl);
    }

    ffmpegArgs.push(
      '-f',
      'lavfi',
      '-t',
      totalDurationSec.toFixed(3),
      '-i',
      'anullsrc=r=44100:cl=stereo'
    );
    const silenceIdx = validVoices.length + 1;
    filterParts.push(
      `[${silenceIdx}:a]${delayedLabels.join('')}amix=inputs=${delayedLabels.length + 1}:duration=first:dropout_transition=0:normalize=0,volume=1.35,alimiter=limit=0.95[aout]`
    );

    const audioScriptPath = path.join(workDir, 'remotion_audio_filter.txt');
    fs.writeFileSync(audioScriptPath, filterParts.join(';\n'), 'utf8');

    ffmpegArgs.push(
      '-filter_complex_script',
      audioScriptPath,
      '-map',
      '0:v',
      '-map',
      '[aout]',
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-movflags',
      '+faststart',
      outVideoPath
    );

    await new Promise<void>((resolve, reject) => {
      const child = spawn('ffmpeg', ffmpegArgs, { shell: false });
      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) {
          reject(new Error(stderr || `Audio mux exited with code ${code}`));
        } else {
          resolve();
        }
      });
    });

    try {
      fs.rmSync(silentPath, { force: true });
      fs.rmSync(audioScriptPath, { force: true });
    } catch {
      // Ignore cleanup
    }
  } else {
    fs.renameSync(silentPath, outVideoPath);
  }

  if (outPosterPath) {
    try {
      await execFileAsync(
        'ffmpeg',
        [
          '-v',
          'error',
          '-y',
          '-ss',
          '1.2',
          '-i',
          outVideoPath,
          '-frames:v',
          '1',
          '-q:v',
          '3',
          outPosterPath,
        ],
        { timeout: 10000 }
      );
    } catch {
      // Optional poster
    }
  }

  const stat = fs.statSync(outVideoPath);
  return {
    durationSec: Number(totalDurationSec.toFixed(2)),
    width: 1280,
    height: 720,
    fileSizeBytes: stat.size,
    hasVoiceOver,
  };
}
