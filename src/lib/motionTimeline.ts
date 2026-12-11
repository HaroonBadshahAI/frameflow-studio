import type { MotionGlobalSettings, MotionScenePlan } from '../types/extraction.ts';

export interface ComputedSceneSlot {
  scene: MotionScenePlan;
  fromFrame: number;
  durationFrames: number;
  transitionFrames: number;
}

export const REMOTION_FPS = 30;
export const REMOTION_INTRO_FRAMES = 45; // 1.5s
export const REMOTION_OUTRO_FRAMES = 42; // 1.4s
export const REMOTION_SLATE_TRANSITION_FRAMES = 12; // 0.4s intro/outro overlap

export function computeRemotionTimeline(
  scenes: MotionScenePlan[],
  settings: MotionGlobalSettings,
  fps = REMOTION_FPS
): { slots: ComputedSceneSlot[]; outroFrom: number; totalFrames: number } {
  if (scenes.length === 0) {
    return {
      slots: [],
      outroFrom: REMOTION_INTRO_FRAMES,
      totalFrames: REMOTION_INTRO_FRAMES + REMOTION_OUTRO_FRAMES,
    };
  }

  const globalSpeed = Math.max(0.5, Math.min(2.5, settings.playbackSpeed || 1));
  const globalTransSec = Math.max(0.2, Math.min(1.5, settings.transitionDurationSec || 0.45));
  const slots: ComputedSceneSlot[] = [];

  // Account for TransitionSeries overlap semantics:
  // Total frames of TransitionSeries = sum(sequence durations) - sum(transition durations).
  const introOverlap = Math.min(REMOTION_SLATE_TRANSITION_FRAMES, Math.round(globalTransSec * fps));
  let cursorFrame = REMOTION_INTRO_FRAMES - introOverlap;

  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i];
    const sceneRate = Math.max(0.5, Math.min(2.0, scene.playbackRate ?? 1));
    const effectiveDurSec = Math.max(
      1.6,
      Math.min(12, scene.durationSec / (globalSpeed * sceneRate))
    );
    const durationFrames = Math.max(Math.round(1.6 * fps), Math.round(effectiveDurSec * fps));
    const transSec = Math.max(
      0.15,
      Math.min(effectiveDurSec * 0.42, scene.transitionDurationSec ?? globalTransSec)
    );
    const transitionFrames = Math.max(6, Math.round(transSec * fps));

    slots.push({
      scene,
      fromFrame: Math.max(0, cursorFrame),
      durationFrames,
      transitionFrames,
    });

    const nextOverlap =
      i < scenes.length - 1
        ? transitionFrames
        : Math.min(REMOTION_SLATE_TRANSITION_FRAMES, transitionFrames);
    cursorFrame += durationFrames - nextOverlap;
  }

  const outroFrom = Math.max(REMOTION_INTRO_FRAMES, cursorFrame);
  const totalFrames = outroFrom + REMOTION_OUTRO_FRAMES;

  return { slots, outroFrom, totalFrames };
}
