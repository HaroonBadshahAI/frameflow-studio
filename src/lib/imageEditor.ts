export interface NormalizedRect {
  x: number; // 0..1
  y: number; // 0..1
  width: number; // 0.05..1
  height: number; // 0.05..1
}

export type CropAspectPreset = 'free' | '16:9' | '9:16' | '1:1' | '4:3';

export interface ImageAdjustments {
  brightness: number; // 50..150 (%)
  contrast: number; // 50..150 (%)
  saturation: number; // 0..200 (%)
  blur: number; // 0..8 (px)
}

export const DEFAULT_IMAGE_ADJUSTMENTS: ImageAdjustments = {
  brightness: 100,
  contrast: 100,
  saturation: 100,
  blur: 0,
};

export const FULL_NORMALIZED_RECT: NormalizedRect = {
  x: 0,
  y: 0,
  width: 1,
  height: 1,
};

export function clampNormalizedRect(
  rect: NormalizedRect,
  minSize = 0.08
): NormalizedRect {
  const width = Math.max(minSize, Math.min(1, rect.width));
  const height = Math.max(minSize, Math.min(1, rect.height));
  const x = Math.max(0, Math.min(1 - width, rect.x));
  const y = Math.max(0, Math.min(1 - height, rect.y));
  return {
    x: Number(x.toFixed(4)),
    y: Number(y.toFixed(4)),
    width: Number(width.toFixed(4)),
    height: Number(height.toFixed(4)),
  };
}

export function getPresetTargetRatio(preset: CropAspectPreset): number | null {
  switch (preset) {
    case '16:9':
      return 16 / 9;
    case '9:16':
      return 9 / 16;
    case '1:1':
      return 1;
    case '4:3':
      return 4 / 3;
    default:
      return null;
  }
}

export function applyAspectPresetToRect(
  preset: CropAspectPreset,
  mediaWidth: number,
  mediaHeight: number
): NormalizedRect {
  const targetRatio = getPresetTargetRatio(preset);
  if (!targetRatio || mediaWidth <= 0 || mediaHeight <= 0) {
    return { x: 0.05, y: 0.05, width: 0.9, height: 0.9 };
  }

  const mediaAspect = mediaWidth / mediaHeight;
  let normW = 0.84;
  let normH = (normW * mediaAspect) / targetRatio;

  if (normH > 0.86) {
    normH = 0.86;
    normW = (normH * targetRatio) / mediaAspect;
  }

  return clampNormalizedRect({
    x: (1 - normW) / 2,
    y: (1 - normH) / 2,
    width: normW,
    height: normH,
  });
}

export function toPixelCropRect(
  rect: NormalizedRect,
  mediaWidth: number,
  mediaHeight: number,
  forceEven = false
): { x: number; y: number; width: number; height: number } {
  const clamped = clampNormalizedRect(rect, 0.04);
  const safeW = Math.max(2, Math.round(mediaWidth));
  const safeH = Math.max(2, Math.round(mediaHeight));

  let x = Math.round(clamped.x * safeW);
  let y = Math.round(clamped.y * safeH);
  let width = Math.max(16, Math.round(clamped.width * safeW));
  let height = Math.max(16, Math.round(clamped.height * safeH));

  if (forceEven) {
    x = x - (x % 2);
    y = y - (y % 2);
    width = Math.max(32, width - (width % 2));
    height = Math.max(32, height - (height % 2));
  }

  if (x + width > safeW) {
    width = Math.max(forceEven ? 32 : 16, safeW - x);
    if (forceEven) width = width - (width % 2);
  }
  if (y + height > safeH) {
    height = Math.max(forceEven ? 32 : 16, safeH - y);
    if (forceEven) height = height - (height % 2);
  }

  return { x, y, width, height };
}

export function buildCanvasFilterString(adj: ImageAdjustments): string {
  const parts: string[] = [];
  if (adj.brightness !== 100) parts.push(`brightness(${adj.brightness}%)`);
  if (adj.contrast !== 100) parts.push(`contrast(${adj.contrast}%)`);
  if (adj.saturation !== 100) parts.push(`saturate(${adj.saturation}%)`);
  if (adj.blur > 0) parts.push(`blur(${adj.blur}px)`);
  return parts.length > 0 ? parts.join(' ') : 'none';
}

export function clampVideoTrimRange(
  startSec: number,
  endSec: number,
  durationSec: number,
  minLengthSec = 0.4
): { startSec: number; endSec: number } {
  const safeDuration = Math.max(minLengthSec, Number.isFinite(durationSec) ? durationSec : 1);
  const rawStart = Number.isFinite(startSec) ? startSec : 0;
  const rawEnd = Number.isFinite(endSec) ? endSec : safeDuration;

  const clampedStart = Math.max(0, Math.min(safeDuration - minLengthSec, rawStart));
  const clampedEnd = Math.max(
    clampedStart + minLengthSec,
    Math.min(safeDuration, rawEnd)
  );

  return {
    startSec: Number(clampedStart.toFixed(2)),
    endSec: Number(clampedEnd.toFixed(2)),
  };
}

export function isFullCropRect(rect: NormalizedRect, tolerance = 0.005): boolean {
  return (
    rect.x <= tolerance &&
    rect.y <= tolerance &&
    rect.width >= 1 - tolerance * 2 &&
    rect.height >= 1 - tolerance * 2
  );
}

export function resolveDisplayVideoDimensions(
  codedWidth: number,
  codedHeight: number,
  rotationDeg = 0
): { width: number; height: number } {
  const safeW = Math.max(32, Math.round(codedWidth || 1280));
  const safeH = Math.max(32, Math.round(codedHeight || 720));
  const normalizedRot = ((Math.round(rotationDeg) % 360) + 360) % 360;
  if (normalizedRot === 90 || normalizedRot === 270) {
    return { width: safeH, height: safeW };
  }
  return { width: safeW, height: safeH };
}

export function formatTrimTimeInput(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00.0';
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  const tenths = Math.floor((clamped - Math.floor(clamped)) * 10 + 1e-6);
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(remMins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
  }
  return `${String(remMins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function parseTrimTimeInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const val = Number.parseFloat(trimmed);
    return Number.isFinite(val) && val >= 0 ? Number(val.toFixed(2)) : null;
  }

  const parts = trimmed.split(':');
  if (parts.length < 2 || parts.length > 3) return null;

  const nums = parts.map((p) => Number.parseFloat(p));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;

  if (parts.length === 2) {
    const [m, s] = nums;
    if (s >= 60) return null;
    return Number((m * 60 + s).toFixed(2));
  }

  const [h, m, s] = nums;
  if (m >= 60 || s >= 60) return null;
  return Number((h * 3600 + m * 60 + s).toFixed(2));
}

export class HttpStatusError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'HttpStatusError';
  }
}

export function isRecoverableFetchFailure(err: unknown): boolean {
  if (err instanceof HttpStatusError) {
    return err.status === 404 || err.status === 408 || err.status >= 500;
  }
  if (err instanceof TypeError) {
    return true;
  }
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('load failed') ||
      msg.includes('network request failed') ||
      msg.includes('connection reset') ||
      msg.includes('server unavailable')
    );
  }
  return false;
}

export function buildTrimExportFilename(
  originalFilename: string,
  opts: {
    trimApplied: boolean;
    cropApplied: boolean;
    width: number;
    height: number;
    ext: 'mp4' | 'webm';
  }
): string {
  const baseName =
    originalFilename
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'video';
  const suffix =
    opts.trimApplied && opts.cropApplied
      ? `_trimmed_cropped_${opts.width}x${opts.height}`
      : opts.cropApplied
        ? `_cropped_${opts.width}x${opts.height}`
        : '_trimmed';
  return `${baseName}${suffix}.${opts.ext}`;
}

