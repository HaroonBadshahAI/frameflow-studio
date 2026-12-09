import React from 'react';
import {
  AbsoluteFill,
  Easing,
  Img,
  Sequence,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import type {
  CaptionStylePreset,
  MotionGlobalSettings,
  MotionScenePlan,
} from '../types/extraction';

export type TutorialCompositionProps = {
  videoTitle: string;
  scenes: MotionScenePlan[];
  sceneUrlMap: Record<string, string>;
  settings: MotionGlobalSettings;
};

export interface ComputedSceneSlot {
  scene: MotionScenePlan;
  fromFrame: number;
  durationFrames: number;
  transitionFrames: number;
}

export const REMOTION_FPS = 30;
export const REMOTION_INTRO_FRAMES = 45; // 1.5s
export const REMOTION_OUTRO_FRAMES = 42; // 1.4s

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

  let cursorFrame = REMOTION_INTRO_FRAMES - Math.round(Math.min(0.45, globalTransSec) * fps);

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
    const transitionFrames = Math.max(4, Math.round(transSec * fps));

    slots.push({
      scene,
      fromFrame: Math.max(0, cursorFrame),
      durationFrames,
      transitionFrames,
    });

    cursorFrame += durationFrames - transitionFrames;
  }

  const outroFrom = Math.max(REMOTION_INTRO_FRAMES, cursorFrame);
  const totalFrames = outroFrom + REMOTION_OUTRO_FRAMES;

  return { slots, outroFrom, totalFrames };
}

const IntroSlate: React.FC<{ videoTitle: string; sceneCount: number }> = ({
  videoTitle,
  sceneCount,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const entrance = spring({
    frame,
    fps,
    config: { damping: 18, stiffness: 120, mass: 0.8 },
  });
  const barWidth = interpolate(entrance, [0, 1], [0, 96]);
  const titleY = interpolate(entrance, [0, 1], [24, 0]);
  const exitOpacity = interpolate(
    frame,
    [Math.max(0, durationInFrames - 10), durationInFrames],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
  );

  return (
    <AbsoluteFill
      style={{
        backgroundColor: '#0B1120',
        opacity: exitOpacity,
        justifyContent: 'center',
        padding: '0 96px',
      }}
    >
      <div
        style={{
          position: 'absolute',
          inset: 36,
          border: '1.5px solid rgba(51, 65, 85, 0.75)',
          borderRadius: 16,
          pointerEvents: 'none',
        }}
      />
      <div
        style={{
          width: barWidth,
          height: 5,
          borderRadius: 3,
          backgroundColor: '#2563EB',
          marginBottom: 24,
        }}
      />
      <div
        style={{
          transform: `translateY(${titleY}px)`,
          opacity: entrance,
          color: '#FFFFFF',
          fontSize: 44,
          fontWeight: 700,
          lineHeight: 1.15,
          letterSpacing: '-0.02em',
          fontFamily: '"Plus Jakarta Sans", system-ui, sans-serif',
          maxWidth: 960,
        }}
      >
        {videoTitle || 'Technical Tutorial Walkthrough'}
      </div>
      <div
        style={{
          transform: `translateY(${titleY * 1.15}px)`,
          opacity: interpolate(frame, [6, 18], [0, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          }),
          color: '#CBD5E1',
          fontSize: 20,
          marginTop: 14,
          fontFamily: '"DM Sans", system-ui, sans-serif',
        }}
      >
        {sceneCount} Key Technical Steps · Automated Motion Summary
      </div>
    </AbsoluteFill>
  );
};

const OutroSlate: React.FC<{ videoTitle: string; sceneCount: number }> = ({
  videoTitle,
  sceneCount,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({
    frame,
    fps,
    config: { damping: 18, stiffness: 120 },
  });

  return (
    <AbsoluteFill
      style={{
        backgroundColor: '#0B1120',
        opacity: enter,
        justifyContent: 'center',
        padding: '0 96px',
      }}
    >
      <div
        style={{
          position: 'absolute',
          inset: 36,
          border: '1.5px solid rgba(51, 65, 85, 0.75)',
          borderRadius: 16,
          pointerEvents: 'none',
        }}
      />
      <div
        style={{
          width: interpolate(enter, [0, 1], [0, 96]),
          height: 5,
          borderRadius: 3,
          backgroundColor: '#2563EB',
          marginBottom: 22,
        }}
      />
      <div
        style={{
          color: '#FFFFFF',
          fontSize: 42,
          fontWeight: 700,
          transform: `translateY(${interpolate(enter, [0, 1], [18, 0])}px)`,
          fontFamily: '"Plus Jakarta Sans", system-ui, sans-serif',
        }}
      >
        Walkthrough Complete
      </div>
      <div
        style={{
          color: '#94A3B8',
          fontSize: 20,
          marginTop: 12,
          fontFamily: '"DM Sans", system-ui, sans-serif',
        }}
      >
        {videoTitle || 'Technical Tutorial'} · {sceneCount} steps in sequence
      </div>
    </AbsoluteFill>
  );
};

const CaptionOverlay: React.FC<{
  stylePreset: CaptionStylePreset;
  stepTitle: string;
  caption: string;
  stepNum: number;
  totalSteps: number;
  timestampFormatted: string;
  progress: number;
  enterSpring: number;
}> = ({
  stylePreset,
  stepTitle,
  caption,
  stepNum,
  totalSteps,
  timestampFormatted,
  progress,
  enterSpring,
}) => {
  const slideY = interpolate(enterSpring, [0, 1], [20, 0]);
  const words = caption.split(/\s+/).filter(Boolean);
  const activeWordIdx = Math.min(
    words.length - 1,
    Math.floor(progress * Math.max(1, words.length))
  );

  if (stylePreset === 'kinetic_highlight') {
    return (
      <div
        style={{
          position: 'absolute',
          left: 72,
          right: 72,
          bottom: 34,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          transform: `translateY(${slideY}px)`,
          opacity: enterSpring,
        }}
      >
        <div
          style={{
            backgroundColor: 'rgba(15, 23, 42, 0.92)',
            border: '1px solid rgba(148, 163, 184, 0.3)',
            borderRadius: 14,
            padding: '14px 24px',
            maxWidth: 960,
            textAlign: 'center',
            boxShadow: '0 16px 36px rgba(2, 6, 23, 0.5)',
          }}
        >
          <div
            style={{
              fontSize: 13,
              fontWeight: 600,
              color: '#93C5FD',
              marginBottom: 6,
              fontFamily: '"JetBrains Mono", monospace',
              letterSpacing: '0.04em',
            }}
          >
            {String(stepNum).padStart(2, '0')} / {String(totalSteps).padStart(2, '0')} ·{' '}
            {stepTitle}
          </div>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'center',
              gap: '4px 8px',
              fontSize: 22,
              fontWeight: 700,
              lineHeight: 1.3,
              fontFamily: '"Plus Jakarta Sans", system-ui, sans-serif',
            }}
          >
            {words.map((word, wIdx) => {
              const isCurrent = wIdx === activeWordIdx;
              const isSpoken = wIdx < activeWordIdx;
              return (
                <span
                  key={`${wIdx}-${word}`}
                  style={{
                    padding: '1px 6px',
                    borderRadius: 6,
                    backgroundColor: isCurrent ? '#2563EB' : 'transparent',
                    color: isCurrent
                      ? '#FFFFFF'
                      : isSpoken
                        ? '#F8FAFC'
                        : 'rgba(203, 213, 225, 0.65)',
                    transition: 'background-color 120ms ease',
                  }}
                >
                  {word}
                </span>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  if (stylePreset === 'broadcast_bar') {
    return (
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(11, 17, 32, 0.95)',
          borderTop: '2px solid #2563EB',
          padding: '16px 48px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 28,
          transform: `translateY(${slideY}px)`,
          opacity: enterSpring,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 20, minWidth: 0 }}>
          <div
            style={{
              fontFamily: '"JetBrains Mono", monospace',
              fontSize: 15,
              fontWeight: 700,
              color: '#60A5FA',
              whiteSpace: 'nowrap',
            }}
          >
            STEP {String(stepNum).padStart(2, '0')}
          </div>
          <div style={{ minWidth: 0 }}>
            <div
              style={{
                color: '#FFFFFF',
                fontSize: 22,
                fontWeight: 700,
                fontFamily: '"Plus Jakarta Sans", system-ui, sans-serif',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {stepTitle}
            </div>
            <div
              style={{
                color: '#CBD5E1',
                fontSize: 16,
                marginTop: 2,
                fontFamily: '"DM Sans", system-ui, sans-serif',
              }}
            >
              {caption}
            </div>
          </div>
        </div>
        <div
          style={{
            fontFamily: '"JetBrains Mono", monospace',
            fontSize: 14,
            color: '#94A3B8',
            whiteSpace: 'nowrap',
          }}
        >
          {timestampFormatted}
        </div>
      </div>
    );
  }

  if (stylePreset === 'minimal_glass') {
    return (
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          padding: '56px 64px 32px',
          background:
            'linear-gradient(to top, rgba(2, 6, 23, 0.92) 0%, rgba(2, 6, 23, 0.55) 60%, transparent 100%)',
          transform: `translateY(${slideY}px)`,
          opacity: enterSpring,
        }}
      >
        <div
          style={{
            color: '#FFFFFF',
            fontSize: 27,
            fontWeight: 700,
            fontFamily: '"Plus Jakarta Sans", system-ui, sans-serif',
            textShadow: '0 2px 10px rgba(0,0,0,0.45)',
          }}
        >
          {stepTitle}
        </div>
        <div
          style={{
            color: '#E2E8F0',
            fontSize: 18,
            marginTop: 4,
            fontFamily: '"DM Sans", system-ui, sans-serif',
          }}
        >
          {caption}
        </div>
      </div>
    );
  }

  // Default: 'lower_third' (Modern Lower Third Card)
  return (
    <div
      style={{
        position: 'absolute',
        left: 64,
        right: 64,
        bottom: 28,
        backgroundColor: 'rgba(15, 23, 42, 0.90)',
        border: '1px solid rgba(71, 85, 105, 0.75)',
        borderRadius: 12,
        overflow: 'hidden',
        transform: `translateY(${slideY}px)`,
        opacity: enterSpring,
        boxShadow: '0 14px 32px rgba(2, 6, 23, 0.45)',
      }}
    >
      <div
        style={{
          height: 4,
          width: `${Math.round(progress * 100)}%`,
          backgroundColor: '#2563EB',
        }}
      />
      <div style={{ padding: '14px 24px 16px' }}>
        <div
          style={{
            color: '#FFFFFF',
            fontSize: 25,
            fontWeight: 700,
            lineHeight: 1.25,
            fontFamily: '"Plus Jakarta Sans", system-ui, sans-serif',
          }}
        >
          {stepTitle}
        </div>
        <div
          style={{
            color: '#CBD5E1',
            fontSize: 17,
            marginTop: 4,
            fontFamily: '"DM Sans", system-ui, sans-serif',
          }}
        >
          {caption}
        </div>
      </div>
    </div>
  );
};

const SceneClipSequence: React.FC<{
  scene: MotionScenePlan;
  imageUrl: string;
  stepNum: number;
  totalSteps: number;
  transitionFrames: number;
  captionStyle: CaptionStylePreset;
}> = ({
  scene,
  imageUrl,
  stepNum,
  totalSteps,
  transitionFrames,
  captionStyle,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const progress = Math.min(1, Math.max(0, frame / Math.max(1, durationInFrames - 1)));
  const enterSpring = spring({
    frame,
    fps,
    durationInFrames: Math.max(10, transitionFrames),
    config: { damping: 20, stiffness: 130 },
  });

  const fadeOut = interpolate(
    frame,
    [Math.max(0, durationInFrames - transitionFrames), durationInFrames],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
  );

  // Transition transforms based on plan.transition
  let translateX = 0;
  let clipRightPct = 0;
  let clipOpacity = enterSpring * fadeOut;

  switch (scene.transition) {
    case 'smoothleft':
      translateX = interpolate(enterSpring, [0, 1], [110, 0]);
      break;
    case 'slideright':
      translateX = interpolate(enterSpring, [0, 1], [-110, 0]);
      break;
    case 'wipeleft':
      clipRightPct = interpolate(enterSpring, [0, 1], [100, 0]);
      clipOpacity = fadeOut;
      break;
    case 'fadeblack':
    case 'dissolve':
    default:
      clipOpacity = enterSpring * fadeOut;
      break;
  }

  // Camera motion zoom & pan interpolated smoothly
  const easeProgress = Easing.inOut(Easing.sin)(progress);
  const fx = Math.max(0.24, Math.min(0.76, scene.focusX));
  const fy = Math.max(0.24, Math.min(0.76, scene.focusY));

  let zoom = 1;
  let originX = fx * 100;
  let originY = fy * 100;
  let panOffsetX = 0;

  switch (scene.cameraMotion) {
    case 'pullback_overview':
      zoom = interpolate(easeProgress, [0, 1], [1.11, 1.0]);
      break;
    case 'pan_sweep':
      zoom = 1.07;
      panOffsetX = interpolate(easeProgress, [0, 1], [24, -24]);
      break;
    case 'drift_highlight':
      zoom = interpolate(easeProgress, [0, 1], [1.01, 1.09]);
      originX = interpolate(easeProgress, [0, 1], [50, fx * 100]);
      originY = interpolate(easeProgress, [0, 1], [50, fy * 100]);
      break;
    case 'zoom_focus':
    default:
      zoom = interpolate(easeProgress, [0, 1], [1.0, 1.1]);
      break;
  }

  const captionSpring = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: { damping: 18, stiffness: 140 },
  });

  const reticleOpacity = interpolate(
    frame,
    [4, 14, Math.max(15, durationInFrames - 10), durationInFrames],
    [0, 0.88, 0.88, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
  );

  // Focus reticle geometry in 1280x720 stage coordinates (stage inset 64px x 24px, size 1152x648)
  const stageW = 1152;
  const stageH = 648;
  const reticleW = Math.min(240, Math.max(120, scene.focusW * stageW * 0.45));
  const reticleH = Math.min(150, Math.max(82, scene.focusH * stageH * 0.45));
  const reticleLeft = 64 + Math.max(14, Math.min(stageW - reticleW - 14, fx * stageW - reticleW / 2));
  const reticleTop = 24 + Math.max(14, Math.min(stageH - reticleH - 14, fy * stageH - reticleH / 2));

  return (
    <AbsoluteFill
      style={{
        backgroundColor: '#0B1120',
        opacity: clipOpacity,
        transform: `translateX(${translateX}px)`,
        clipPath: clipRightPct > 0 ? `inset(0 ${clipRightPct}% 0 0)` : undefined,
      }}
    >
      {/* Framed high-res screenshot canvas */}
      <div
        style={{
          position: 'absolute',
          left: 64,
          top: 24,
          width: stageW,
          height: stageH,
          borderRadius: 12,
          overflow: 'hidden',
          border: '2px solid #1E293B',
          backgroundColor: '#0F172A',
        }}
      >
        <Img
          src={imageUrl}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            transform: `translateX(${panOffsetX}px) scale(${zoom})`,
            transformOrigin: `${originX}% ${originY}%`,
          }}
        />
      </div>

      {/* Focus Reticle Corner Brackets */}
      <div
        style={{
          position: 'absolute',
          left: reticleLeft,
          top: reticleTop,
          width: reticleW,
          height: reticleH,
          opacity: reticleOpacity,
          pointerEvents: 'none',
        }}
      >
        <span
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: 18,
            height: 18,
            borderTop: '3px solid #FBBF24',
            borderLeft: '3px solid #FBBF24',
          }}
        />
        <span
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            width: 18,
            height: 18,
            borderTop: '3px solid #FBBF24',
            borderRight: '3px solid #FBBF24',
          }}
        />
        <span
          style={{
            position: 'absolute',
            bottom: 0,
            left: 0,
            width: 18,
            height: 18,
            borderBottom: '3px solid #FBBF24',
            borderLeft: '3px solid #FBBF24',
          }}
        />
        <span
          style={{
            position: 'absolute',
            bottom: 0,
            right: 0,
            width: 18,
            height: 18,
            borderBottom: '3px solid #FBBF24',
            borderRight: '3px solid #FBBF24',
          }}
        />
      </div>

      {/* Top-left Step Indicator Badge */}
      <div
        style={{
          position: 'absolute',
          top: 40,
          left: 84,
          backgroundColor: 'rgba(15, 23, 42, 0.90)',
          border: '1px solid rgba(71, 85, 105, 0.85)',
          borderRadius: 8,
          padding: '6px 14px',
          color: '#FFFFFF',
          fontSize: 14,
          fontWeight: 700,
          fontFamily: '"JetBrains Mono", monospace',
          letterSpacing: '0.03em',
          opacity: captionSpring,
          transform: `translateX(${interpolate(captionSpring, [0, 1], [-12, 0])}px)`,
        }}
      >
        STEP {String(stepNum).padStart(2, '0')} / {String(totalSteps).padStart(2, '0')} ·{' '}
        {scene.timestampFormatted}
      </div>

      {/* Caption Style Overlay */}
      <CaptionOverlay
        stylePreset={captionStyle}
        stepTitle={scene.stepTitle}
        caption={scene.caption}
        stepNum={stepNum}
        totalSteps={totalSteps}
        timestampFormatted={scene.timestampFormatted}
        progress={progress}
        enterSpring={captionSpring}
      />
    </AbsoluteFill>
  );
};

export const TutorialComposition: React.FC<TutorialCompositionProps> = ({
  videoTitle,
  scenes,
  sceneUrlMap,
  settings,
}) => {
  const { fps } = useVideoConfig();
  const { slots, outroFrom } = computeRemotionTimeline(scenes, settings, fps);

  return (
    <AbsoluteFill style={{ backgroundColor: '#0B1120' }}>
      <Sequence from={0} durationInFrames={REMOTION_INTRO_FRAMES}>
        <IntroSlate videoTitle={videoTitle} sceneCount={scenes.length} />
      </Sequence>

      {slots.map((slot, idx) => {
        const imgUrl = sceneUrlMap[slot.scene.filename];
        if (!imgUrl) return null;
        return (
          <Sequence
            key={`${slot.scene.sceneId}-${idx}`}
            from={slot.fromFrame}
            durationInFrames={slot.durationFrames}
          >
            <SceneClipSequence
              scene={slot.scene}
              imageUrl={imgUrl}
              stepNum={idx + 1}
              totalSteps={slots.length}
              transitionFrames={slot.transitionFrames}
              captionStyle={settings.captionStyle}
            />
          </Sequence>
        );
      })}

      <Sequence from={outroFrom} durationInFrames={REMOTION_OUTRO_FRAMES}>
        <OutroSlate videoTitle={videoTitle} sceneCount={scenes.length} />
      </Sequence>
    </AbsoluteFill>
  );
};
