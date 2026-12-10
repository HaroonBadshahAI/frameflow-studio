import React from 'react';
import {
  AbsoluteFill,
  Easing,
  Img,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { TransitionSeries, springTiming } from '@remotion/transitions';
import { fade } from '@remotion/transitions/fade';
import { slide } from '@remotion/transitions/slide';
import { wipe } from '@remotion/transitions/wipe';
import {
  REMOTION_FPS,
  REMOTION_INTRO_FRAMES,
  REMOTION_OUTRO_FRAMES,
  REMOTION_SLATE_TRANSITION_FRAMES,
  computeRemotionTimeline,
} from '../lib/motionTimeline';
import type {
  CaptionStylePreset,
  CaptureFrameStyle,
  MotionGlobalSettings,
  MotionScenePlan,
  TransitionPreset,
} from '../types/extraction';

export { REMOTION_FPS, computeRemotionTimeline };

export type TutorialCompositionProps = {
  videoTitle: string;
  scenes: MotionScenePlan[];
  sceneUrlMap: Record<string, string>;
  settings: MotionGlobalSettings;
};

const STAGE_W = 1152;
const STAGE_H = 626;
const STAGE_X = 64;
const STAGE_Y = 20;

const StaggeredKineticWords: React.FC<{
  text: string;
  startFrame?: number;
  wordStaggerFrames?: number;
  style?: React.CSSProperties;
  wordStyle?: React.CSSProperties;
}> = ({
  text,
  startFrame = 2,
  wordStaggerFrames = 2.4,
  style,
  wordStyle,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const words = text.split(/\s+/).filter(Boolean);

  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: '0.18em 0.34em',
        ...style,
      }}
    >
      {words.map((word, idx) => {
        const enter = spring({
          frame: Math.max(0, frame - startFrame - idx * wordStaggerFrames),
          fps,
          config: { damping: 16, stiffness: 155, mass: 0.7 },
        });
        const y = interpolate(enter, [0, 1], [115, 0]);
        return (
          <span
            key={`${idx}-${word}`}
            style={{
              display: 'inline-block',
              overflow: 'hidden',
              verticalAlign: 'bottom',
              paddingBottom: '0.06em',
            }}
          >
            <span
              style={{
                display: 'inline-block',
                transform: `translateY(${y}%)`,
                opacity: interpolate(enter, [0, 0.35, 1], [0, 1, 1], {
                  extrapolateLeft: 'clamp',
                  extrapolateRight: 'clamp',
                }),
                ...wordStyle,
              }}
            >
              {word}
            </span>
          </span>
        );
      })}
    </div>
  );
};

const StudioBackdropGrid: React.FC = () => (
  <div
    style={{
      position: 'absolute',
      inset: 0,
      backgroundColor: '#080C16',
      backgroundImage:
        'linear-gradient(to right, rgba(37, 99, 235, 0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(37, 99, 235, 0.08) 1px, transparent 1px)',
      backgroundSize: '48px 48px',
      pointerEvents: 'none',
    }}
  />
);

const IntroSlate: React.FC<{ videoTitle: string; sceneCount: number }> = ({
  videoTitle,
  sceneCount,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const barSpring = spring({
    frame,
    fps,
    config: { damping: 18, stiffness: 130, mass: 0.8 },
  });
  const barWidth = interpolate(barSpring, [0, 1], [0, 108]);
  const subOpacity = interpolate(frame, [10, 22], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const subY = interpolate(frame, [10, 22], [14, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill
      style={{
        backgroundColor: '#080C16',
        justifyContent: 'center',
        padding: '0 96px',
      }}
    >
      <StudioBackdropGrid />
      <div
        style={{
          position: 'absolute',
          inset: 36,
          border: '1.5px solid rgba(51, 65, 85, 0.72)',
          borderRadius: 18,
          pointerEvents: 'none',
        }}
      />
      <div
        style={{
          position: 'relative',
          zIndex: 2,
          fontFamily: '"JetBrains Mono", monospace',
          fontSize: 13,
          fontWeight: 600,
          letterSpacing: '0.08em',
          color: '#60A5FA',
          marginBottom: 16,
          opacity: barSpring,
        }}
      >
        AUTOMATED MOTION WALKTHROUGH
      </div>
      <div
        style={{
          position: 'relative',
          zIndex: 2,
          width: barWidth,
          height: 5,
          borderRadius: 3,
          backgroundColor: '#2563EB',
          marginBottom: 24,
        }}
      />
      <StaggeredKineticWords
        text={videoTitle || 'Technical Tutorial Walkthrough'}
        startFrame={3}
        wordStaggerFrames={2.5}
        style={{
          position: 'relative',
          zIndex: 2,
          color: '#FFFFFF',
          fontSize: 46,
          fontWeight: 700,
          lineHeight: 1.15,
          letterSpacing: '-0.02em',
          fontFamily: '"Plus Jakarta Sans", system-ui, sans-serif',
          maxWidth: 980,
        }}
      />
      <div
        style={{
          position: 'relative',
          zIndex: 2,
          transform: `translateY(${subY}px)`,
          opacity: subOpacity,
          color: '#CBD5E1',
          fontSize: 20,
          marginTop: 18,
          fontFamily: '"DM Sans", system-ui, sans-serif',
        }}
      >
        {sceneCount} Key UI Steps · Animated Focus, Typography &amp; Transitions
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
        backgroundColor: '#080C16',
        justifyContent: 'center',
        padding: '0 96px',
      }}
    >
      <StudioBackdropGrid />
      <div
        style={{
          position: 'absolute',
          inset: 36,
          border: '1.5px solid rgba(51, 65, 85, 0.72)',
          borderRadius: 18,
          pointerEvents: 'none',
        }}
      />
      <div
        style={{
          position: 'relative',
          zIndex: 2,
          width: interpolate(enter, [0, 1], [0, 104]),
          height: 5,
          borderRadius: 3,
          backgroundColor: '#2563EB',
          marginBottom: 22,
        }}
      />
      <StaggeredKineticWords
        text="Walkthrough Complete"
        startFrame={3}
        wordStaggerFrames={3}
        style={{
          position: 'relative',
          zIndex: 2,
          color: '#FFFFFF',
          fontSize: 44,
          fontWeight: 700,
          fontFamily: '"Plus Jakarta Sans", system-ui, sans-serif',
        }}
      />
      <div
        style={{
          position: 'relative',
          zIndex: 2,
          color: '#94A3B8',
          fontSize: 20,
          marginTop: 14,
          opacity: interpolate(frame, [8, 20], [0, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          }),
          fontFamily: '"DM Sans", system-ui, sans-serif',
        }}
      >
        {videoTitle || 'Technical Tutorial'} · {sceneCount} steps in chronological sequence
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
  const slideY = interpolate(enterSpring, [0, 1], [22, 0]);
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
          bottom: 56,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          transform: `translateY(${slideY}px)`,
          opacity: enterSpring,
          zIndex: 10,
        }}
      >
        <div
          style={{
            backgroundColor: 'rgba(11, 17, 32, 0.94)',
            border: '1px solid rgba(148, 163, 184, 0.28)',
            borderRadius: 14,
            padding: '13px 24px',
            maxWidth: 960,
            textAlign: 'center',
            boxShadow: '0 18px 40px rgba(2, 6, 23, 0.55)',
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
              gap: '4px 7px',
              fontSize: 22,
              fontWeight: 700,
              lineHeight: 1.32,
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
                    display: 'inline-block',
                    padding: '1px 7px',
                    borderRadius: 6,
                    backgroundColor: isCurrent ? '#2563EB' : 'transparent',
                    color: isCurrent
                      ? '#FFFFFF'
                      : isSpoken
                        ? '#F8FAFC'
                        : 'rgba(203, 213, 225, 0.62)',
                    transform: isCurrent ? 'scale(1.04)' : 'scale(1)',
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
          backgroundColor: 'rgba(11, 17, 32, 0.96)',
          borderTop: '2px solid #2563EB',
          padding: '14px 48px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 28,
          transform: `translateY(${slideY}px)`,
          opacity: enterSpring,
          zIndex: 10,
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
            <StaggeredKineticWords
              text={stepTitle}
              startFrame={4}
              wordStaggerFrames={1.8}
              style={{
                color: '#FFFFFF',
                fontSize: 22,
                fontWeight: 700,
                fontFamily: '"Plus Jakarta Sans", system-ui, sans-serif',
              }}
            />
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
          padding: '56px 64px 28px',
          background:
            'linear-gradient(to top, rgba(2, 6, 23, 0.94) 0%, rgba(2, 6, 23, 0.58) 60%, transparent 100%)',
          transform: `translateY(${slideY}px)`,
          opacity: enterSpring,
          zIndex: 10,
        }}
      >
        <StaggeredKineticWords
          text={stepTitle}
          startFrame={4}
          wordStaggerFrames={2}
          style={{
            color: '#FFFFFF',
            fontSize: 27,
            fontWeight: 700,
            fontFamily: '"Plus Jakarta Sans", system-ui, sans-serif',
            textShadow: '0 2px 10px rgba(0,0,0,0.45)',
          }}
        />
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

  // Default: 'lower_third' (Modern Lower Third Card with Staggered Title)
  return (
    <div
      style={{
        position: 'absolute',
        left: 64,
        right: 64,
        bottom: 54,
        backgroundColor: 'rgba(11, 17, 32, 0.92)',
        border: '1px solid rgba(71, 85, 105, 0.72)',
        borderRadius: 12,
        overflow: 'hidden',
        transform: `translateY(${slideY}px)`,
        opacity: enterSpring,
        boxShadow: '0 14px 32px rgba(2, 6, 23, 0.5)',
        zIndex: 10,
      }}
    >
      <div
        style={{
          height: 4,
          width: `${Math.round(progress * 100)}%`,
          backgroundColor: '#2563EB',
        }}
      />
      <div style={{ padding: '13px 24px 15px' }}>
        <StaggeredKineticWords
          text={stepTitle}
          startFrame={4}
          wordStaggerFrames={1.8}
          style={{
            color: '#FFFFFF',
            fontSize: 24,
            fontWeight: 700,
            lineHeight: 1.25,
            fontFamily: '"Plus Jakarta Sans", system-ui, sans-serif',
          }}
        />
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

const AnimatedCursorAndFocus: React.FC<{
  targetX: number;
  targetY: number;
  reticleLeft: number;
  reticleTop: number;
  reticleW: number;
  reticleH: number;
  stageInnerHeight: number;
}> = ({
  targetX,
  targetY,
  reticleLeft,
  reticleTop,
  reticleW,
  reticleH,
  stageInnerHeight,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const glide = spring({
    frame: Math.max(0, frame - 8),
    fps,
    config: { damping: 16, stiffness: 95, mass: 0.9 },
  });

  // Start cursor slightly below-right of target or off-center and curve smoothly onto target
  const startX = targetX > STAGE_W * 0.5 ? targetX - 240 : targetX + 240;
  const startY = Math.min(stageInnerHeight - 40, targetY + 140);
  const arcOffset = Math.sin(glide * Math.PI) * -32;

  const cursorX = interpolate(glide, [0, 1], [startX, targetX]);
  const cursorY = interpolate(glide, [0, 1], [startY, targetY]) + arcOffset;

  // Click micro-press once cursor lands (~frame 24..34)
  const clickProgress = interpolate(frame, [24, 28, 33], [0, 1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const cursorScale = 1 - clickProgress * 0.22;

  // Expanding ripple ring upon click
  const rippleProgress = interpolate(frame, [26, 48], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const rippleRadius = interpolate(rippleProgress, [0, 1], [6, 52]);
  const rippleOpacity = interpolate(rippleProgress, [0, 0.2, 1], [0, 0.85, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const reticleOpacity = interpolate(
    frame,
    [6, 18, Math.max(20, durationInFrames - 10), durationInFrames],
    [0, 0.92, 0.92, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
  );

  const cursorOpacity = interpolate(
    frame,
    [6, 12, Math.max(14, durationInFrames - 8), durationInFrames],
    [0, 1, 1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
  );

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 6,
      }}
    >
      {/* Subtle Focus Highlight Box with gentle outer dimming */}
      <div
        style={{
          position: 'absolute',
          left: reticleLeft,
          top: reticleTop,
          width: reticleW,
          height: reticleH,
          opacity: reticleOpacity,
          borderRadius: 10,
          boxShadow: '0 0 0 2000px rgba(2, 6, 23, 0.24)',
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
            borderTopLeftRadius: 6,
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
            borderTopRightRadius: 6,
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
            borderBottomLeftRadius: 6,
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
            borderBottomRightRadius: 6,
          }}
        />
      </div>

      {/* Click Ripple Ring */}
      {rippleOpacity > 0.01 && (
        <div
          style={{
            position: 'absolute',
            left: targetX - rippleRadius,
            top: targetY - rippleRadius,
            width: rippleRadius * 2,
            height: rippleRadius * 2,
            borderRadius: '50%',
            border: '2.5px solid #38BDF8',
            backgroundColor: 'rgba(56, 189, 248, 0.14)',
            opacity: rippleOpacity,
          }}
        />
      )}

      {/* Vector Tutorial Pointer Cursor */}
      <div
        style={{
          position: 'absolute',
          left: cursorX,
          top: cursorY,
          opacity: cursorOpacity,
          transform: `scale(${cursorScale})`,
          transformOrigin: '4px 4px',
          filter: 'drop-shadow(0 6px 12px rgba(2, 6, 23, 0.65))',
        }}
      >
        <svg width="28" height="32" viewBox="0 0 28 32" fill="none">
          <path
            d="M3.5 2.5L23.5 15.2L14.3 17.6L18.8 26.8L15.1 28.6L10.6 19.4L4.2 25.1L3.5 2.5Z"
            fill="#FFFFFF"
            stroke="#0F172A"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    </div>
  );
};

const SceneClipSequence: React.FC<{
  scene: MotionScenePlan;
  imageUrl: string;
  stepNum: number;
  totalSteps: number;
  captionStyle: CaptionStylePreset;
  frameStyle: CaptureFrameStyle;
  showCursorFocus: boolean;
}> = ({
  scene,
  imageUrl,
  stepNum,
  totalSteps,
  captionStyle,
  frameStyle,
  showCursorFocus,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const progress = Math.min(1, Math.max(0, frame / Math.max(1, durationInFrames - 1)));
  const enterSpring = spring({
    frame: Math.max(0, frame - 2),
    fps,
    config: { damping: 18, stiffness: 135 },
  });

  // Camera motion zoom & pan interpolated smoothly
  const easeProgress = Easing.inOut(Easing.sin)(progress);
  const fx = Math.max(0.22, Math.min(0.78, scene.focusX));
  const fy = Math.max(0.22, Math.min(0.78, scene.focusY));

  let zoom = 1;
  let originX = fx * 100;
  let originY = fy * 100;
  let panOffsetX = 0;

  switch (scene.cameraMotion) {
    case 'pullback_overview':
      zoom = interpolate(easeProgress, [0, 1], [1.11, 1.0]);
      break;
    case 'pan_sweep':
      zoom = 1.06;
      panOffsetX = interpolate(easeProgress, [0, 1], [20, -20]);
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

  // Optional 3D perspective studio tilt settling smoothly toward readability
  const tiltProgress = spring({
    frame,
    fps,
    config: { damping: 20, stiffness: 90 },
  });
  const rotateY =
    frameStyle === 'studio_tilt'
      ? interpolate(tiltProgress, [0, 1], [stepNum % 2 === 0 ? -4.5 : 4.5, 0])
      : 0;
  const rotateX =
    frameStyle === 'studio_tilt'
      ? interpolate(tiltProgress, [0, 1], [2.4, 0])
      : 0;
  const containerScale =
    frameStyle === 'studio_tilt'
      ? interpolate(tiltProgress, [0, 1], [0.96, 1])
      : 1;

  const browserHeaderH = frameStyle === 'browser_frame' ? 38 : 0;
  const innerStageH = STAGE_H - browserHeaderH;

  // Focus target coordinates inside the inner image stage
  const reticleW = Math.min(250, Math.max(120, scene.focusW * STAGE_W * 0.45));
  const reticleH = Math.min(150, Math.max(84, scene.focusH * innerStageH * 0.45));
  const targetX = Math.max(
    40,
    Math.min(STAGE_W - 40, fx * STAGE_W)
  );
  const targetY = Math.max(
    36,
    Math.min(innerStageH - 36, fy * innerStageH)
  );
  const reticleLeft = Math.max(
    14,
    Math.min(STAGE_W - reticleW - 14, targetX - reticleW / 2)
  );
  const reticleTop = Math.max(
    14,
    Math.min(innerStageH - reticleH - 14, targetY - reticleH / 2)
  );

  return (
    <AbsoluteFill style={{ backgroundColor: '#080C16' }}>
      <StudioBackdropGrid />

      {/* Framed High-Res Capture Container */}
      <div
        style={{
          position: 'absolute',
          left: STAGE_X,
          top: STAGE_Y,
          width: STAGE_W,
          height: STAGE_H,
          borderRadius: frameStyle === 'clean_canvas' ? 12 : 16,
          overflow: 'hidden',
          border:
            frameStyle === 'studio_tilt'
              ? '1.5px solid rgba(96, 165, 250, 0.35)'
              : '1.5px solid #1E293B',
          backgroundColor: '#0F172A',
          boxShadow: '0 24px 56px rgba(2, 6, 23, 0.65)',
          transform:
            frameStyle === 'studio_tilt'
              ? `perspective(1400px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) scale(${containerScale})`
              : undefined,
        }}
      >
        {frameStyle === 'browser_frame' && (
          <div
            style={{
              height: browserHeaderH,
              backgroundColor: '#0F172A',
              borderBottom: '1px solid #1E293B',
              padding: '0 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  backgroundColor: '#EF4444',
                }}
              />
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  backgroundColor: '#F59E0B',
                }}
              />
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  backgroundColor: '#10B981',
                }}
              />
            </div>

            <div
              style={{
                backgroundColor: '#080C16',
                border: '1px solid #1E293B',
                borderRadius: 6,
                padding: '3px 14px',
                fontFamily: '"JetBrains Mono", monospace',
                fontSize: 12,
                color: '#94A3B8',
                maxWidth: 520,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              step-{String(stepNum).padStart(2, '0')} · {scene.stepTitle}
            </div>

            <div
              style={{
                fontFamily: '"JetBrains Mono", monospace',
                fontSize: 12,
                color: '#60A5FA',
              }}
            >
              {scene.timestampFormatted}
            </div>
          </div>
        )}

        <div
          style={{
            position: 'relative',
            width: STAGE_W,
            height: innerStageH,
            overflow: 'hidden',
            backgroundColor: '#0B1120',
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

          {showCursorFocus && (
            <AnimatedCursorAndFocus
              targetX={targetX}
              targetY={targetY}
              reticleLeft={reticleLeft}
              reticleTop={reticleTop}
              reticleW={reticleW}
              reticleH={reticleH}
              stageInnerHeight={innerStageH}
            />
          )}
        </div>
      </div>

      {/* Top-left Step Counter Badge (shown on studio_tilt & clean_canvas) */}
      {frameStyle !== 'browser_frame' && (
        <div
          style={{
            position: 'absolute',
            top: 40,
            left: 84,
            backgroundColor: 'rgba(11, 17, 32, 0.90)',
            border: '1px solid rgba(71, 85, 105, 0.85)',
            borderRadius: 8,
            padding: '6px 14px',
            color: '#FFFFFF',
            fontSize: 14,
            fontWeight: 700,
            fontFamily: '"JetBrains Mono", monospace',
            letterSpacing: '0.03em',
            opacity: enterSpring,
            transform: `translateX(${interpolate(enterSpring, [0, 1], [-12, 0])}px)`,
            zIndex: 9,
          }}
        >
          STEP {String(stepNum).padStart(2, '0')} / {String(totalSteps).padStart(2, '0')} ·{' '}
          {scene.timestampFormatted}
        </div>
      )}

      {/* Animated Caption Style Overlay */}
      <CaptionOverlay
        stylePreset={captionStyle}
        stepTitle={scene.stepTitle}
        caption={scene.caption}
        stepNum={stepNum}
        totalSteps={totalSteps}
        timestampFormatted={scene.timestampFormatted}
        progress={progress}
        enterSpring={enterSpring}
      />
    </AbsoluteFill>
  );
};

function renderTransitionNode(
  preset: TransitionPreset,
  durationInFrames: number,
  key: string
): React.ReactNode {
  const timing = springTiming({
    config: { damping: 24, stiffness: 120 },
    durationInFrames,
  });

  switch (preset) {
    case 'smoothleft':
      return (
        <TransitionSeries.Transition
          key={key}
          presentation={slide({ direction: 'from-right' })}
          timing={timing}
        />
      );
    case 'slideright':
      return (
        <TransitionSeries.Transition
          key={key}
          presentation={slide({ direction: 'from-left' })}
          timing={timing}
        />
      );
    case 'wipeleft':
      return (
        <TransitionSeries.Transition
          key={key}
          presentation={wipe({ direction: 'from-left' })}
          timing={timing}
        />
      );
    case 'dissolve':
    case 'fadeblack':
    default:
      return (
        <TransitionSeries.Transition
          key={key}
          presentation={fade()}
          timing={timing}
        />
      );
  }
}

export const TutorialComposition: React.FC<TutorialCompositionProps> = ({
  videoTitle,
  scenes,
  sceneUrlMap,
  settings,
}) => {
  const { fps } = useVideoConfig();
  const { slots } = computeRemotionTimeline(scenes, settings, fps);

  const frameStyle: CaptureFrameStyle = settings.frameStyle ?? 'browser_frame';
  const showCursorFocus = settings.showCursorFocus ?? true;
  const validSlots = slots.filter((slot) => Boolean(sceneUrlMap[slot.scene.filename]));

  const globalTransSec = Math.max(0.2, Math.min(1.5, settings.transitionDurationSec || 0.45));
  const introOverlap = Math.min(REMOTION_SLATE_TRANSITION_FRAMES, Math.round(globalTransSec * fps));

  const children: React.ReactNode[] = [];

  children.push(
    <TransitionSeries.Sequence key="intro-slate" durationInFrames={REMOTION_INTRO_FRAMES}>
      <IntroSlate videoTitle={videoTitle} sceneCount={scenes.length} />
    </TransitionSeries.Sequence>
  );

  if (validSlots.length > 0) {
    children.push(
      <TransitionSeries.Transition
        key="trans-intro"
        presentation={fade()}
        timing={springTiming({ config: { damping: 200 }, durationInFrames: introOverlap })}
      />
    );
  }

  validSlots.forEach((slot, idx) => {
    const imgUrl = sceneUrlMap[slot.scene.filename];
    children.push(
      <TransitionSeries.Sequence
        key={`scene-${slot.scene.sceneId}-${idx}`}
        durationInFrames={slot.durationFrames}
      >
        <SceneClipSequence
          scene={slot.scene}
          imageUrl={imgUrl}
          stepNum={idx + 1}
          totalSteps={validSlots.length}
          captionStyle={settings.captionStyle}
          frameStyle={frameStyle}
          showCursorFocus={showCursorFocus}
        />
      </TransitionSeries.Sequence>
    );

    if (idx < validSlots.length - 1) {
      children.push(
        renderTransitionNode(
          slot.scene.transition,
          slot.transitionFrames,
          `trans-scene-${idx}`
        )
      );
    } else {
      const outroOverlap = Math.min(REMOTION_SLATE_TRANSITION_FRAMES, slot.transitionFrames);
      children.push(
        <TransitionSeries.Transition
          key="trans-outro"
          presentation={fade()}
          timing={springTiming({ config: { damping: 200 }, durationInFrames: outroOverlap })}
        />
      );
    }
  });

  children.push(
    <TransitionSeries.Sequence key="outro-slate" durationInFrames={REMOTION_OUTRO_FRAMES}>
      <OutroSlate videoTitle={videoTitle} sceneCount={scenes.length} />
    </TransitionSeries.Sequence>
  );

  return (
    <AbsoluteFill style={{ backgroundColor: '#080C16' }}>
      <TransitionSeries>{children}</TransitionSeries>
    </AbsoluteFill>
  );
};
