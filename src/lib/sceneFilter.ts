import type {
  ExtractedScene,
  MotionScenePlan,
  VideoClipItem,
  VideoClipRange,
} from '../types/extraction.ts';
import { formatTimestamp } from './youtube.ts';

export function removeSceneByFilename(
  scenes: ExtractedScene[],
  filename: string
): { removed: ExtractedScene | null; scenes: ExtractedScene[] } {
  const target = scenes.find((s) => s.filename === filename) ?? null;
  if (!target) {
    return { removed: null, scenes };
  }
  const next = scenes
    .filter((s) => s.filename !== filename)
    .map((s, idx) => ({ ...s, index: idx + 1 }));
  return { removed: target, scenes: next };
}

export function removeMotionScenesBySceneId(
  motionScenes: MotionScenePlan[],
  sceneId: string
): MotionScenePlan[] {
  return motionScenes
    .filter((item) => item.sceneId !== sceneId)
    .map((item, idx) => ({ ...item, sceneIndex: idx + 1 }));
}

export function removeClipByFilename(
  clips: VideoClipItem[],
  filename: string
): { removed: VideoClipItem | null; clips: VideoClipItem[] } {
  const target = clips.find((c) => c.filename === filename) ?? null;
  if (!target) {
    return { removed: null, clips };
  }
  return {
    removed: target,
    clips: clips.filter((c) => c.filename !== filename),
  };
}

export function reorderArray<T>(items: T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return items;
  }

  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function parseTimestampInputSec(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Plain numeric seconds (e.g. "45" or "12.5")
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number.parseFloat(trimmed);
    return Number.isFinite(num) && num >= 0 ? num : null;
  }

  const parts = trimmed.split(':').map((p) => p.trim());
  if (parts.length < 2 || parts.length > 3) return null;

  for (let i = 0; i < parts.length; i++) {
    const pattern = i === parts.length - 1 ? /^\d+(?:\.\d+)?$/ : /^\d+$/;
    if (!pattern.test(parts[i])) return null;
  }

  const nums = parts.map((p) => Number.parseFloat(p));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;

  if (nums.length === 2) {
    const [mins, secs] = nums;
    if (secs >= 60) return null;
    return mins * 60 + secs;
  }

  const [hours, mins, secs] = nums;
  if (mins >= 60 || secs >= 60) return null;
  return hours * 3600 + mins * 60 + secs;
}

export interface SceneFilterQuery {
  keyword?: string;
  minTimeSec?: number | null;
  maxTimeSec?: number | null;
}

export function filterExtractedScenes(
  scenes: ExtractedScene[],
  query: SceneFilterQuery
): ExtractedScene[] {
  const keyword = (query.keyword ?? '').trim().toLowerCase();
  const minMs =
    typeof query.minTimeSec === 'number' && Number.isFinite(query.minTimeSec)
      ? Math.max(0, query.minTimeSec * 1000)
      : null;
  const maxMs =
    typeof query.maxTimeSec === 'number' && Number.isFinite(query.maxTimeSec)
      ? Math.max(0, query.maxTimeSec * 1000)
      : null;

  return scenes.filter((scene) => {
    if (minMs !== null && scene.timestampMs < minMs) {
      return false;
    }
    if (maxMs !== null && scene.timestampMs > maxMs) {
      return false;
    }
    if (keyword.length > 0) {
      const haystack = [
        scene.detectedTitle ?? '',
        scene.changeReason ?? '',
        scene.timestampFormatted ?? '',
        ...(scene.detectedKeywords ?? []),
      ]
        .join(' ')
        .toLowerCase();
      const tokens = keyword.split(/\s+/).filter(Boolean);
      for (const token of tokens) {
        if (!haystack.includes(token)) return false;
      }
    }
    return true;
  });
}

export function buildFixedClipRanges(
  totalDurationSec: number,
  chunkDurationSec: number,
  maxClips = 16
): VideoClipRange[] {
  if (!Number.isFinite(totalDurationSec) || totalDurationSec <= 0.4) return [];
  const step = Math.max(2, Math.min(300, chunkDurationSec));
  const ranges: VideoClipRange[] = [];

  let cursor = 0;
  let idx = 1;
  while (cursor < totalDurationSec - 0.35 && ranges.length < maxClips) {
    const startSec = Number(cursor.toFixed(2));
    const rawEnd = Math.min(totalDurationSec, cursor + step);
    const endSec = Number(rawEnd.toFixed(2));
    if (endSec - startSec >= 0.4) {
      ranges.push({
        title: `Clip ${String(idx).padStart(2, '0')} (${formatTimestamp(Math.round(startSec * 1000))} – ${formatTimestamp(Math.round(endSec * 1000))})`,
        startSec,
        endSec,
      });
      idx++;
    }
    cursor = rawEnd;
  }

  return ranges;
}

export function buildSceneClipRanges(
  scenes: ExtractedScene[],
  totalDurationSec: number,
  minClipSec = 2.0,
  maxClips = 16
): VideoClipRange[] {
  if (!Number.isFinite(totalDurationSec) || totalDurationSec <= 0.5) return [];
  if (scenes.length === 0) {
    return buildFixedClipRanges(totalDurationSec, Math.min(15, totalDurationSec), maxClips);
  }

  // Sort chronologically to build contiguous non-overlapping chapter clips
  const sorted = [...scenes].sort((a, b) => a.timestampMs - b.timestampMs);
  const rawBoundaries: Array<{ startSec: number; endSec: number; title: string }> = [];

  for (let i = 0; i < sorted.length; i++) {
    const startSec = i === 0 ? 0 : Math.max(0, Number((sorted[i].timestampMs / 1000).toFixed(2)));
    const nextStartSec =
      i < sorted.length - 1
        ? Number((sorted[i + 1].timestampMs / 1000).toFixed(2))
        : Number(totalDurationSec.toFixed(2));
    const endSec = Math.min(totalDurationSec, Math.max(startSec, nextStartSec));
    if (endSec <= startSec) continue;

    const label =
      sorted[i].detectedTitle?.trim() ||
      sorted[i].changeReason ||
      `Scene ${i + 1}`;
    rawBoundaries.push({ startSec, endSec, title: label });
  }

  // Merge overly tiny fragments (< minClipSec) into the previous clip
  const merged: VideoClipRange[] = [];
  for (const seg of rawBoundaries) {
    if (
      merged.length > 0 &&
      seg.endSec - seg.startSec < minClipSec &&
      merged[merged.length - 1].endSec - merged[merged.length - 1].startSec < 45
    ) {
      merged[merged.length - 1].endSec = seg.endSec;
    } else {
      merged.push({ ...seg });
    }
  }

  // Ensure the last clip is at least 0.5s
  if (merged.length > 1) {
    const last = merged[merged.length - 1];
    if (last.endSec - last.startSec < 0.5) {
      merged[merged.length - 2].endSec = last.endSec;
      merged.pop();
    }
  }

  return merged.slice(0, maxClips).map((item, idx) => ({
    title: `${String(idx + 1).padStart(2, '0')}. ${item.title}`.slice(0, 56),
    startSec: Number(item.startSec.toFixed(2)),
    endSec: Number(item.endSec.toFixed(2)),
  }));
}
