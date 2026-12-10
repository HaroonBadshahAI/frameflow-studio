import React from 'react';
import { Composition, registerRoot } from 'remotion';
import {
  REMOTION_FPS,
  computeRemotionTimeline,
} from '../lib/motionTimeline';
import {
  TutorialComposition,
  type TutorialCompositionProps,
} from './TutorialComposition';

const DEFAULT_PROPS: TutorialCompositionProps = {
  videoTitle: 'Technical Tutorial Walkthrough',
  scenes: [],
  sceneUrlMap: {},
  settings: {
    transitionDurationSec: 0.45,
    playbackSpeed: 1,
    captionStyle: 'lower_third',
    frameStyle: 'browser_frame',
    showCursorFocus: true,
  },
};

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="TutorialWalkthrough"
      component={TutorialComposition}
      width={1280}
      height={720}
      fps={REMOTION_FPS}
      durationInFrames={90}
      defaultProps={DEFAULT_PROPS}
      calculateMetadata={({ props }) => {
        const timeline = computeRemotionTimeline(props.scenes, props.settings, REMOTION_FPS);
        return {
          durationInFrames: Math.max(60, timeline.totalFrames),
          fps: REMOTION_FPS,
          width: 1280,
          height: 720,
        };
      }}
    />
  );
};

registerRoot(RemotionRoot);
