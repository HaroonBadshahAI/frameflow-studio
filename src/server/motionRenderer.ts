import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  CameraMotionPreset,
  CaptionStylePreset,
  MotionGlobalSettings,
  MotionScenePlan,
} from '../types/extraction.ts';
import type { VoiceClipResult } from './voiceOver.ts';

const execFileAsync = promisify(execFile);

const OUT_W = 1280;
const OUT_H = 720;
const STAGE_W = 1152;
const STAGE_H = 648;
const STAGE_X = 64;
const STAGE_Y = 24;
const FPS = 30;
const DEFAULT_XFADE_DURATION = 0.45;
const INTRO_DURATION = 2.2;
const OUTRO_DURATION = 2.2;

export interface MotionRenderInput {
  workDir: string;
  scenesDir: string;
  outVideoPath: string;
  outPosterPath?: string;
  videoTitle: string;
  scenes: MotionScenePlan[];
  voiceClips: Array<VoiceClipResult | null>;
  settings?: MotionGlobalSettings;
  onProgress?: (pct: number, message: string) => void;
  isCancelled?: () => boolean;
}

export interface MotionRenderOutput {
  durationSec: number;
  width: number;
  height: number;
  fileSizeBytes: number;
  hasVoiceOver: boolean;
}

function escapeAssText(input: string): string {
  return input
    .replace(/\\/g, '')
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .replace(/[\r\n]+/g, ' ')
    .trim();
}

function formatAssTime(totalSec: number): string {
  const clamped = Math.max(0, totalSec);
  const hours = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const cs = Math.min(99, Math.round((clamped - Math.floor(clamped)) * 100));
  return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function buildZoompanFilter(
  preset: CameraMotionPreset,
  focusX: number,
  focusY: number,
  frames: number
): string {
  const denom = Math.max(10, frames - 1);
  const fx = Math.max(0.24, Math.min(0.76, focusX)).toFixed(3);
  const fy = Math.max(0.24, Math.min(0.76, focusY)).toFixed(3);
  const ease = `(0.5-0.5*cos(PI*min(1,on/${denom})))`;

  let zExpr: string;
  let xExpr: string;
  let yExpr: string;

  switch (preset) {
    case 'pullback_overview':
      zExpr = `1.12-0.12*${ease}`;
      xExpr = `(iw-iw/zoom)*${fx}`;
      yExpr = `(ih-ih/zoom)*${fy}`;
      break;
    case 'pan_sweep':
      zExpr = '1.08';
      xExpr = `(iw-iw/zoom)*(0.18+0.64*${ease})`;
      yExpr = `(ih-ih/zoom)*${fy}`;
      break;
    case 'drift_highlight':
      zExpr = `1.02+0.09*${ease}`;
      xExpr = `(iw-iw/zoom)*(0.5+(${fx}-0.5)*${ease})`;
      yExpr = `(ih-ih/zoom)*(0.5+(${fy}-0.5)*${ease})`;
      break;
    case 'zoom_focus':
    default:
      zExpr = `1.00+0.11*${ease}`;
      xExpr = `(iw-iw/zoom)*${fx}`;
      yExpr = `(ih-ih/zoom)*${fy}`;
      break;
  }

  return `zoompan=z='${zExpr}':x='${xExpr}':y='${yExpr}':d=${frames}:s=${STAGE_W}x${STAGE_H}:fps=${FPS}`;
}

async function renderSceneMotionClip(
  imagePath: string,
  outClipPath: string,
  plan: MotionScenePlan,
  durationSec: number
): Promise<void> {
  const frames = Math.max(FPS * 2, Math.round(durationSec * FPS));
  const zoomFilter = buildZoompanFilter(
    plan.cameraMotion,
    plan.focusX,
    plan.focusY,
    frames
  );

  // Upscale 2x prior to zoompan for sharp subpixel typography/UI lines, then frame on studio backdrop
  const filterComplex = [
    `[0:v]scale=${STAGE_W * 2}:${STAGE_H * 2}:force_original_aspect_ratio=decrease:flags=lanczos,` +
      `pad=${STAGE_W * 2}:${STAGE_H * 2}:(ow-iw)/2:(oh-ih)/2:color=#0F172A,` +
      `${zoomFilter},setsar=1[ui]`,
    `color=c=#0B1120:s=${OUT_W}x${OUT_H}:r=${FPS}:d=${durationSec.toFixed(3)},` +
      `drawbox=x=${STAGE_X - 2}:y=${STAGE_Y - 2}:w=${STAGE_W + 4}:h=${STAGE_H + 4}:color=#1E293B:t=2[bg]`,
    `[bg][ui]overlay=x=${STAGE_X}:y=${STAGE_Y}:shortest=1[out]`,
  ].join(';');

  await execFileAsync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-y',
      '-i',
      imagePath,
      '-filter_complex',
      filterComplex,
      '-map',
      '[out]',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '18',
      '-pix_fmt',
      'yuv420p',
      '-r',
      String(FPS),
      outClipPath,
    ],
    { timeout: 60000 }
  );
}

async function renderSolidCanvasClip(
  outClipPath: string,
  durationSec: number
): Promise<void> {
  await execFileAsync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      `color=c=#0B1120:s=${OUT_W}x${OUT_H}:r=${FPS}:d=${durationSec.toFixed(3)}`,
      '-vf',
      `drawbox=x=64:y=64:w=${OUT_W - 128}:h=${OUT_H - 128}:color=#1E293B@0.75:t=2`,
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '18',
      '-pix_fmt',
      'yuv420p',
      '-r',
      String(FPS),
      outClipPath,
    ],
    { timeout: 30000 }
  );
}

interface TimelineWindow {
  sceneIndex: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  plan: MotionScenePlan;
}

function buildMotionGraphicsAss(
  videoTitle: string,
  windows: TimelineWindow[],
  totalDurationSec: number,
  captionStyle: CaptionStylePreset
): string {
  const header = `[Script Info]
Title: ${escapeAssText(videoTitle)}
ScriptType: v4.00+
PlayResX: ${OUT_W}
PlayResY: ${OUT_H}
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: IntroTitle,Noto Sans,46,&H00FFFFFF,&H00FFFFFF,&H002A170F,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,5,80,80,40,1
Style: IntroSub,Noto Sans,22,&H00E2E8F0,&H00E2E8F0,&H002A170F,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,80,80,40,1
Style: StepBadge,Noto Sans,18,&H00FFFFFF,&H00FFFFFF,&H002A170F,&H00000000,-1,0,0,0,100,100,0.8,0,1,0,0,7,20,20,20,1
Style: LowerHeadline,Noto Sans,30,&H00FFFFFF,&H00FFFFFF,&H002A170F,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,1,40,40,40,1
Style: LowerCaption,Noto Sans,20,&H00CBD5E1,&H00CBD5E1,&H002A170F,&H00000000,0,0,0,0,100,100,0,0,1,0,0,1,40,40,40,1
Style: KineticCaption,Noto Sans,26,&H00FFFFFF,&H00EB6325,&H0020110B,&H00000000,-1,0,0,0,100,100,0,0,1,1.5,0,2,80,80,44,1
Style: BroadcastTag,Noto Sans,17,&H00FA8B60,&H00FA8B60,&H00000000,&H00000000,-1,0,0,0,100,100,0.8,0,1,0,0,1,40,40,40,1
Style: MinimalHead,Noto Sans,28,&H00FFFFFF,&H00FFFFFF,&H000B1120,&H60000000,-1,0,0,0,100,100,0,0,1,2,1,1,40,40,40,1
Style: VectorShape,Noto Sans,20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;

  const events: string[] = [];

  // 1. Animated Intro Title Slate (0 -> INTRO_DURATION)
  const introEnd = Math.max(1.4, INTRO_DURATION - 0.15);
  const safeTitle = escapeAssText(videoTitle || 'Technical Tutorial Walkthrough');
  const subtitle = `${windows.length} Key Technical Steps · Automated Motion Summary`;

  events.push(
    `Dialogue: 2,${formatAssTime(0.1)},${formatAssTime(introEnd)},VectorShape,,0,0,0,,{\\an7\\pos(120,275)\\1c&H00EB6325&\\bord0\\shad0\\fscx0\\t(80,460,\\fscx100)\\fad(120,240)\\p1}m 0 0 l 96 0 l 96 5 l 0 5{\\p0}`
  );
  events.push(
    `Dialogue: 3,${formatAssTime(0.15)},${formatAssTime(introEnd)},IntroTitle,,0,0,0,,{\\an4\\move(120,350,120,330,0,320)\\fad(220,240)}${safeTitle}`
  );
  events.push(
    `Dialogue: 3,${formatAssTime(0.3)},${formatAssTime(introEnd)},IntroSub,,0,0,0,,{\\an4\\move(120,404,120,388,0,300)\\fad(240,240)}${escapeAssText(subtitle)}`
  );

  // 2. Per-scene vector motion graphics + caption style rendering
  for (let i = 0; i < windows.length; i++) {
    const win = windows[i];
    const t0 = win.startSec + 0.2;
    const t1 = win.endSec - 0.18;
    if (t1 <= t0 + 0.35) continue;

    const totalClipMs = Math.max(500, Math.round((t1 - t0) * 1000));
    const fadeOutStart = Math.max(250, totalClipMs - 220);

    // Focus reticle / corner bracket animation centered on UI change target
    const rx = Math.round(STAGE_X + win.plan.focusX * STAGE_W);
    const ry = Math.round(STAGE_Y + win.plan.focusY * STAGE_H);
    const bw = Math.round(Math.min(240, Math.max(120, win.plan.focusW * STAGE_W * 0.45)));
    const bh = Math.round(Math.min(150, Math.max(82, win.plan.focusH * STAGE_H * 0.45)));
    const halfW = Math.round(bw / 2);
    const halfH = Math.round(bh / 2);
    const xL = Math.max(STAGE_X + 12, rx - halfW);
    const yT = Math.max(STAGE_Y + 12, ry - halfH);
    const xR = Math.min(STAGE_X + STAGE_W - 12, rx + halfW);
    const yB = Math.min(STAGE_Y + STAGE_H - 12, ry + halfH);
    const cornerLen = 18;

    const bracketPath = [
      `m ${xL} ${yT + cornerLen} l ${xL} ${yT} l ${xL + cornerLen} ${yT} l ${xL + cornerLen} ${yT + 3} l ${xL + 3} ${yT + 3} l ${xL + 3} ${yT + cornerLen}`,
      `m ${xR - cornerLen} ${yT} l ${xR} ${yT} l ${xR} ${yT + cornerLen} l ${xR - 3} ${yT + cornerLen} l ${xR - 3} ${yT + 3} l ${xR - cornerLen} ${yT + 3}`,
      `m ${xL} ${yB - cornerLen} l ${xL} ${yB} l ${xL + cornerLen} ${yB} l ${xL + cornerLen} ${yB - 3} l ${xL + 3} ${yB - 3} l ${xL + 3} ${yB - cornerLen}`,
      `m ${xR - cornerLen} ${yB} l ${xR} ${yB} l ${xR} ${yB - cornerLen} l ${xR - 3} ${yB - cornerLen} l ${xR - 3} ${yB - 3} l ${xR - cornerLen} ${yB - 3}`,
    ].join(' ');

    events.push(
      `Dialogue: 2,${formatAssTime(t0)},${formatAssTime(t1)},VectorShape,,0,0,0,,{\\an7\\pos(0,0)\\1c&H00F8BD38&\\bord0\\shad0\\1a&HFF&\\t(160,420,\\1a&H28&)\\t(420,760,\\1a&H55&)\\t(${fadeOutStart},${totalClipMs},\\1a&HFF&)\\p1}${bracketPath}{\\p0}`
    );

    const badgeText = `STEP ${String(i + 1).padStart(2, '0')} / ${String(windows.length).padStart(2, '0')}  ·  ${win.plan.timestampFormatted}`;
    events.push(
      `Dialogue: 3,${formatAssTime(t0)},${formatAssTime(t1)},VectorShape,,0,0,0,,{\\an7\\pos(88,44)\\1c&H142A170F&\\3c&H00695547&\\bord1\\shad0\\fad(160,180)\\p1}m 0 0 l 232 0 l 232 34 l 0 34{\\p0}`
    );
    events.push(
      `Dialogue: 4,${formatAssTime(t0)},${formatAssTime(t1)},StepBadge,,0,0,0,,{\\an7\\move(92,51,102,51,0,240)\\fad(160,180)}${escapeAssText(badgeText)}`
    );

    if (captionStyle === 'kinetic_highlight') {
      const boxX = 160;
      const boxY = 584;
      const boxW = 960;
      const boxH = 96;
      events.push(
        `Dialogue: 3,${formatAssTime(t0)},${formatAssTime(t1)},VectorShape,,0,0,0,,{\\an7\\pos(${boxX},${boxY})\\1c&H1420110B&\\3c&H00695547&\\bord1\\shad0\\fad(120,180)\\p1}m 0 0 l ${boxW} 0 l ${boxW} ${boxH} l 0 ${boxH}{\\p0}`
      );
      events.push(
        `Dialogue: 4,${formatAssTime(t0 + 0.05)},${formatAssTime(t1)},BroadcastTag,,0,0,0,,{\\an8\\pos(640,594)\\fad(140,180)}${escapeAssText(`${String(i + 1).padStart(2, '0')} · ${win.plan.stepTitle}`)}`
      );

      // Build ASS karaoke word-by-word highlight synced evenly across scene duration
      const words = escapeAssText(win.plan.caption).split(/\s+/).filter(Boolean);
      const wordCs = Math.max(12, Math.floor((totalClipMs / 10) / Math.max(1, words.length)));
      const karaokeText = words.map((w) => `{\\kf${wordCs}}${w}`).join(' ');
      events.push(
        `Dialogue: 5,${formatAssTime(t0 + 0.08)},${formatAssTime(t1)},KineticCaption,,0,0,0,,{\\an8\\pos(640,624)\\fad(140,180)}${karaokeText}`
      );
    } else if (captionStyle === 'broadcast_bar') {
      const barY = 612;
      const barH = 108;
      events.push(
        `Dialogue: 3,${formatAssTime(t0)},${formatAssTime(t1)},VectorShape,,0,0,0,,{\\an7\\pos(0,${barY})\\1c&H0C20110B&\\bord0\\shad0\\fad(100,180)\\p1}m 0 0 l ${OUT_W} 0 l ${OUT_W} ${barH} l 0 ${barH}{\\p0}`
      );
      events.push(
        `Dialogue: 4,${formatAssTime(t0)},${formatAssTime(t1)},VectorShape,,0,0,0,,{\\an7\\pos(0,${barY})\\1c&H00EB6325&\\bord0\\shad0\\p1}m 0 0 l ${OUT_W} 0 l ${OUT_W} 3 l 0 3{\\p0}`
      );
      events.push(
        `Dialogue: 5,${formatAssTime(t0 + 0.05)},${formatAssTime(t1)},BroadcastTag,,0,0,0,,{\\an7\\pos(48,644)\\fad(140,180)}STEP ${String(i + 1).padStart(2, '0')}`
      );
      events.push(
        `Dialogue: 5,${formatAssTime(t0 + 0.06)},${formatAssTime(t1)},LowerHeadline,,0,0,0,,{\\an7\\pos(148,632)\\fad(140,180)}${escapeAssText(win.plan.stepTitle)}`
      );
      events.push(
        `Dialogue: 5,${formatAssTime(t0 + 0.12)},${formatAssTime(t1)},LowerCaption,,0,0,0,,{\\an7\\pos(148,668)\\fad(160,180)}${escapeAssText(win.plan.caption)}`
      );
    } else if (captionStyle === 'minimal_glass') {
      events.push(
        `Dialogue: 3,${formatAssTime(t0)},${formatAssTime(t1)},VectorShape,,0,0,0,,{\\an7\\pos(0,584)\\1c&H500B1120&\\bord0\\shad0\\fad(150,200)\\p1}m 0 0 l ${OUT_W} 0 l ${OUT_W} 136 l 0 136{\\p0}`
      );
      events.push(
        `Dialogue: 5,${formatAssTime(t0 + 0.08)},${formatAssTime(t1)},MinimalHead,,0,0,0,,{\\an7\\move(72,618,72,606,0,220)\\fad(160,200)}${escapeAssText(win.plan.stepTitle)}`
      );
      events.push(
        `Dialogue: 5,${formatAssTime(t0 + 0.14)},${formatAssTime(t1)},LowerCaption,,0,0,0,,{\\an7\\move(72,660,72,648,0,220)\\fad(180,200)}${escapeAssText(win.plan.caption)}`
      );
    } else {
      // Default: 'lower_third'
      const cardX = 88;
      const cardY = 566;
      const cardW = 1104;
      const cardH = 112;
      events.push(
        `Dialogue: 3,${formatAssTime(t0)},${formatAssTime(t1)},VectorShape,,0,0,0,,{\\an7\\pos(${cardX},${cardY})\\1c&H143B291E&\\3c&H00554133&\\bord1\\shad0\\clip(${cardX},${cardY},${cardX},${cardY + cardH})\\t(0,300,\\clip(${cardX},${cardY},${cardX + cardW},${cardY + cardH}))\\fad(80,200)\\p1}m 0 0 l ${cardW} 0 l ${cardW} ${cardH} l 0 ${cardH}{\\p0}`
      );
      events.push(
        `Dialogue: 4,${formatAssTime(t0)},${formatAssTime(t1)},VectorShape,,0,0,0,,{\\an7\\pos(${cardX},${cardY})\\1c&H00EB6325&\\bord0\\shad0\\fscx0\\t(120,${totalClipMs - 140},\\fscx100)\\fad(80,200)\\p1}m 0 0 l ${cardW} 0 l ${cardW} 4 l 0 4{\\p0}`
      );
      events.push(
        `Dialogue: 5,${formatAssTime(t0 + 0.08)},${formatAssTime(t1)},LowerHeadline,,0,0,0,,{\\an7\\move(114,598,114,584,0,240)\\fad(180,180)}${escapeAssText(win.plan.stepTitle)}`
      );
      events.push(
        `Dialogue: 5,${formatAssTime(t0 + 0.14)},${formatAssTime(t1)},LowerCaption,,0,0,0,,{\\an7\\move(114,644,114,630,0,240)\\fad(200,180)}${escapeAssText(win.plan.caption)}`
      );
    }
  }

  // 3. Outro Summary Card
  const outroStart = Math.max(INTRO_DURATION, totalDurationSec - OUTRO_DURATION + 0.15);
  const outroEnd = totalDurationSec;
  events.push(
    `Dialogue: 2,${formatAssTime(outroStart)},${formatAssTime(outroEnd)},VectorShape,,0,0,0,,{\\an7\\pos(120,285)\\1c&H00EB6325&\\bord0\\shad0\\fscx0\\t(80,420,\\fscx100)\\fad(180,240)\\p1}m 0 0 l 96 0 l 96 5 l 0 5{\\p0}`
  );
  events.push(
    `Dialogue: 3,${formatAssTime(outroStart + 0.08)},${formatAssTime(outroEnd)},IntroTitle,,0,0,0,,{\\an4\\move(120,350,120,332,0,300)\\fad(200,240)}Walkthrough Complete`
  );
  events.push(
    `Dialogue: 3,${formatAssTime(outroStart + 0.16)},${formatAssTime(outroEnd)},IntroSub,,0,0,0,,{\\an4\\move(120,404,120,388,0,280)\\fad(200,240)}${escapeAssText(`${safeTitle} · ${windows.length} steps in sequence`)}`
  );

  return `${header}\n${events.join('\n')}\n`;
}

function buildAtempoChain(speed: number): string {
  const clamped = Math.max(0.5, Math.min(2.5, speed));
  if (Math.abs(clamped - 1) < 0.04) return '';
  if (clamped <= 2.0) return `atempo=${clamped.toFixed(3)},`;
  const secondStage = clamped / 2.0;
  return `atempo=2.0,atempo=${secondStage.toFixed(3)},`;
}

export async function generateMotionGraphicsVideo(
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
    throw new Error('At least one extracted scene is required to render motion video.');
  }

  const playbackSpeed = Math.max(0.5, Math.min(2.5, settings?.playbackSpeed ?? 1));
  const globalTransDur = Math.max(
    0.2,
    Math.min(1.5, settings?.transitionDurationSec ?? DEFAULT_XFADE_DURATION)
  );
  const captionStyle: CaptionStylePreset = settings?.captionStyle ?? 'lower_third';

  const clipsDir = path.join(workDir, 'motion-clips');
  fs.mkdirSync(clipsDir, { recursive: true });

  // Determine exact per-scene durations scaled by global + per-scene playback speed
  const sceneSpeeds: number[] = [];
  const clipDurations: number[] = scenes.map((scene, idx) => {
    const sceneRate = Math.max(0.5, Math.min(2.0, scene.playbackRate ?? 1));
    const combinedRate = Math.max(0.5, Math.min(2.5, playbackSpeed * sceneRate));
    sceneSpeeds.push(combinedRate);

    const clip = voiceClips[idx];
    if (clip && clip.durationSec > 0.1) {
      const voiceAdjusted = clip.durationSec / combinedRate;
      return Math.max(2.2, Math.min(12.0, Number((voiceAdjusted + 1.05).toFixed(2))));
    }
    const baseScaled = scene.durationSec / combinedRate;
    return Math.max(2.0, Math.min(10.0, Number(baseScaled.toFixed(2))));
  });

  onProgress?.(68, 'Rendering camera choreography and animated scene clips…');

  const introClip = path.join(clipsDir, 'clip_000_intro.mp4');
  const outroClip = path.join(clipsDir, 'clip_999_outro.mp4');
  await Promise.all([
    renderSolidCanvasClip(introClip, INTRO_DURATION),
    renderSolidCanvasClip(outroClip, OUTRO_DURATION),
  ]);

  const sceneClipPaths: string[] = new Array(scenes.length);
  let cursor = 0;
  let renderedCount = 0;
  const concurrency = 3;

  const worker = async () => {
    while (!isCancelled?.()) {
      const i = cursor++;
      if (i >= scenes.length) break;

      const plan = scenes[i];
      const imgPath = path.join(scenesDir, plan.filename);
      const outClip = path.join(clipsDir, `clip_${String(i + 1).padStart(3, '0')}.mp4`);
      await renderSceneMotionClip(imgPath, outClip, plan, clipDurations[i]);
      sceneClipPaths[i] = outClip;

      renderedCount++;
      const pct = Math.round(68 + (renderedCount / scenes.length) * 18);
      onProgress?.(
        pct,
        `Animated ${renderedCount} of ${scenes.length} motion scenes…`
      );
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, scenes.length) }, () => worker())
  );

  if (isCancelled?.()) {
    throw new Error('Job cancelled');
  }

  onProgress?.(88, 'Compositing transitions, caption styles, and audio sync…');

  // Build exact xfade offsets & scene timeline windows
  const allClips = [introClip, ...sceneClipPaths, outroClip];
  const allDurations = [INTRO_DURATION, ...clipDurations, OUTRO_DURATION];
  const transitions = ['dissolve', ...scenes.map((s) => s.transition)];

  const windows: TimelineWindow[] = [];
  const firstTransDur = Math.min(0.65, globalTransDur, INTRO_DURATION * 0.4);
  let currentOffset = INTRO_DURATION - firstTransDur;
  let totalTimelineSec = INTRO_DURATION;

  const filterParts: string[] = [];
  let prevLabel = '[0:v]';

  for (let i = 1; i < allClips.length; i++) {
    const dur = allDurations[i];
    const prevDur = allDurations[i - 1];
    const scenePlan = i <= scenes.length ? scenes[i - 1] : undefined;
    const requestedTrans =
      i === 1
        ? firstTransDur
        : scenePlan?.transitionDurationSec ?? globalTransDur;

    // Clamp transition duration cleanly below shortest adjacent clip duration so FFmpeg xfade never fails
    const xfadeDur = Number(
      Math.max(0.18, Math.min(requestedTrans, prevDur * 0.42, dur * 0.42)).toFixed(2)
    );

    if (i > 1) {
      currentOffset = totalTimelineSec - xfadeDur;
    }

    const nextLabel = i === allClips.length - 1 ? '[vxfade]' : `[vx${i}]`;
    const trans = transitions[i - 1] ?? 'smoothleft';

    filterParts.push(
      `${prevLabel}[${i}:v]xfade=transition=${trans}:duration=${xfadeDur.toFixed(2)}:offset=${currentOffset.toFixed(3)}${nextLabel}`
    );

    if (i >= 1 && i <= scenes.length) {
      const startSec = currentOffset;
      const endSec = currentOffset + dur;
      windows.push({
        sceneIndex: i - 1,
        startSec,
        endSec,
        durationSec: dur,
        plan: scenes[i - 1],
      });
    }

    totalTimelineSec = currentOffset + dur;
    prevLabel = nextLabel;
  }

  const assPath = path.join(clipsDir, 'motion_graphics.ass');
  const assContent = buildMotionGraphicsAss(
    videoTitle,
    windows,
    totalTimelineSec,
    captionStyle
  );
  fs.writeFileSync(assPath, assContent, 'utf8');

  const escapedAssPath = assPath.replace(/\\/g, '/').replace(/:/g, '\\:');
  filterParts.push(`[vxfade]ass='${escapedAssPath}'[vout]`);

  // Synchronize Piper voice-over audio inputs with speed adjustment if playback speed != 1
  const validVoiceEntries: Array<{ inputIdx: number; delayMs: number; atempoPrefix: string }> = [];
  const ffmpegArgs: string[] = ['-v', 'error', '-y'];

  for (const clipPath of allClips) {
    ffmpegArgs.push('-i', clipPath);
  }

  let nextInputIndex = allClips.length;
  for (let i = 0; i < windows.length; i++) {
    const voice = voiceClips[i];
    if (voice && fs.existsSync(voice.wavPath)) {
      ffmpegArgs.push('-i', voice.wavPath);
      const delayMs = Math.max(0, Math.round((windows[i].startSec + 0.35) * 1000));
      validVoiceEntries.push({
        inputIdx: nextInputIndex,
        delayMs,
        atempoPrefix: buildAtempoChain(sceneSpeeds[i] ?? 1),
      });
      nextInputIndex++;
    }
  }

  const hasVoiceOver = validVoiceEntries.length > 0;

  if (hasVoiceOver) {
    const delayedLabels: string[] = [];
    for (let k = 0; k < validVoiceEntries.length; k++) {
      const entry = validVoiceEntries[k];
      const lbl = `[a${k}]`;
      filterParts.push(
        `[${entry.inputIdx}:a]${entry.atempoPrefix}aformat=sample_rates=44100:channel_layouts=stereo,afade=t=in:d=0.04,adelay=${entry.delayMs}|${entry.delayMs}${lbl}`
      );
      delayedLabels.push(lbl);
    }

    ffmpegArgs.push(
      '-f',
      'lavfi',
      '-t',
      totalTimelineSec.toFixed(3),
      '-i',
      'anullsrc=r=44100:cl=stereo'
    );
    const silenceIdx = nextInputIndex;
    filterParts.push(
      `[${silenceIdx}:a]${delayedLabels.join('')}amix=inputs=${delayedLabels.length + 1}:duration=first:dropout_transition=0:normalize=0,volume=1.35,alimiter=limit=0.95[aout]`
    );
  }

  const filterScriptPath = path.join(clipsDir, 'filter_complex.txt');
  fs.writeFileSync(filterScriptPath, filterParts.join(';\n'), 'utf8');

  ffmpegArgs.push(
    '-filter_complex_script',
    filterScriptPath,
    '-map',
    '[vout]',
    ...(hasVoiceOver ? ['-map', '[aout]', '-c:a', 'aac', '-b:a', '192k'] : ['-an']),
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    outVideoPath
  );

  await new Promise<void>((resolve, reject) => {
    const child = spawn('ffmpeg', ffmpegArgs, { shell: false });
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore
      }
      reject(new Error('Final motion graphics video assembly timed out.'));
    }, 120000);

    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (isCancelled?.()) {
        reject(new Error('Job cancelled'));
        return;
      }
      if (code !== 0) {
        reject(new Error(stderr || `FFmpeg exited with code ${code}`));
        return;
      }
      resolve();
    });
  });

  if (outPosterPath) {
    try {
      await execFileAsync(
        'ffmpeg',
        [
          '-v',
          'error',
          '-y',
          '-ss',
          '1.0',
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

  try {
    fs.rmSync(clipsDir, { recursive: true, force: true });
  } catch {
    // Ignore cleanup errors
  }

  const stat = fs.statSync(outVideoPath);
  return {
    durationSec: Number(totalTimelineSec.toFixed(2)),
    width: OUT_W,
    height: OUT_H,
    fileSizeBytes: stat.size,
    hasVoiceOver,
  };
}
