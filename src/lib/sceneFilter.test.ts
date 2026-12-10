import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  ExtractedScene,
  MotionScenePlan,
  VideoClipItem,
} from '../types/extraction';
import {
  buildFixedClipRanges,
  buildSceneClipRanges,
  filterExtractedScenes,
  parseTimestampInputSec,
  removeClipByFilename,
  removeMotionScenesBySceneId,
  removeSceneByFilename,
  reorderArray,
} from './sceneFilter';

function makeScene(
  index: number,
  timestampMs: number,
  timestampFormatted: string,
  detectedTitle: string,
  detectedKeywords: string[] = []
): ExtractedScene {
  return {
    id: `job-${index}`,
    index,
    filename: `scene_${String(index).padStart(3, '0')}_${timestampMs}.png`,
    url: `/api/jobs/job/scenes/scene_${index}.png`,
    timestampMs,
    timestampFormatted,
    width: 1280,
    height: 720,
    fileSizeBytes: 50000,
    technicalScore: 80,
    changeReason: 'Full screen or view transition',
    detectedTitle,
    detectedKeywords,
  };
}

test('reorderArray moves element cleanly without mutating source array', () => {
  const input = ['a', 'b', 'c', 'd'];
  const movedForward = reorderArray(input, 0, 2);
  assert.deepEqual(movedForward, ['b', 'c', 'a', 'd']);
  assert.deepEqual(input, ['a', 'b', 'c', 'd']);

  const movedBackward = reorderArray(input, 3, 1);
  assert.deepEqual(movedBackward, ['a', 'd', 'b', 'c']);
});

test('parseTimestampInputSec handles numeric seconds, MM:SS, and HH:MM:SS formats', () => {
  assert.equal(parseTimestampInputSec(''), null);
  assert.equal(parseTimestampInputSec('12'), 12);
  assert.equal(parseTimestampInputSec('01:15'), 75);
  assert.equal(parseTimestampInputSec('1:02:05'), 3725);
  assert.equal(parseTimestampInputSec('00:75'), null);
  assert.equal(parseTimestampInputSec('abc'), null);
});

test('filterExtractedScenes filters by keyword in detectedTitle and timestamp range', () => {
  const scenes = [
    makeScene(1, 1500, '00:01', 'Analytics Dashboard Overview', ['revenue', 'metrics']),
    makeScene(2, 5200, '00:05', 'Settings and API Configuration', ['webhook']),
    makeScene(3, 8400, '00:08', 'Confirm API Key Rotation', ['signing', 'secret']),
    makeScene(4, 12500, '00:12', 'Terminal Deploy Script', ['npm', 'build']),
  ];

  const byKeyword = filterExtractedScenes(scenes, { keyword: 'api' });
  assert.deepEqual(
    byKeyword.map((s) => s.index),
    [2, 3]
  );

  const byRange = filterExtractedScenes(scenes, {
    minTimeSec: 5,
    maxTimeSec: 10,
  });
  assert.deepEqual(
    byRange.map((s) => s.index),
    [2, 3]
  );

  const combined = filterExtractedScenes(scenes, {
    keyword: 'rotation',
    minTimeSec: 5,
    maxTimeSec: 10,
  });
  assert.deepEqual(
    combined.map((s) => s.index),
    [3]
  );
});

test('buildFixedClipRanges and buildSceneClipRanges divide long videos cleanly', () => {
  const fixed = buildFixedClipRanges(35, 15);
  assert.equal(fixed.length, 3);
  assert.deepEqual(
    fixed.map((r) => [r.startSec, r.endSec]),
    [
      [0, 15],
      [15, 30],
      [30, 35],
    ]
  );

  const scenes = [
    makeScene(1, 2000, '00:02', 'Intro Dashboard'),
    makeScene(2, 7000, '00:07', 'API Settings'),
    makeScene(3, 12000, '00:12', 'Terminal Output'),
  ];
  const byScene = buildSceneClipRanges(scenes, 16);
  assert.equal(byScene.length, 3);
  assert.equal(byScene[0].startSec, 0);
  assert.equal(byScene[0].endSec, 7);
  assert.equal(byScene[1].startSec, 7);
  assert.equal(byScene[1].endSec, 12);
  assert.equal(byScene[2].startSec, 12);
  assert.equal(byScene[2].endSec, 16);
});

test('removeSceneByFilename and removeMotionScenesBySceneId remove target and renumber cleanly', () => {
  const s1 = makeScene(1, 1000, '00:01', 'Intro');
  const s2 = makeScene(2, 4000, '00:04', 'Settings');
  const s3 = makeScene(3, 9000, '00:09', 'Deploy');

  const res = removeSceneByFilename([s1, s2, s3], s2.filename);
  assert.equal(res.removed?.id, 'job-2');
  assert.deepEqual(
    res.scenes.map((s) => [s.id, s.index]),
    [
      ['job-1', 1],
      ['job-3', 2],
    ]
  );

  const notFound = removeSceneByFilename(res.scenes, 'scene_999_0.png');
  assert.equal(notFound.removed, null);
  assert.equal(notFound.scenes.length, 2);

  const motionPlans: MotionScenePlan[] = [
    {
      sceneId: 'job-1',
      sceneIndex: 1,
      filename: s1.filename,
      timestampFormatted: '00:01',
      stepTitle: 'Intro',
      caption: 'Intro',
      narrationText: 'Intro',
      role: 'overview',
      cameraMotion: 'zoom_focus',
      transition: 'smoothleft',
      durationSec: 3.5,
      focusX: 0.5,
      focusY: 0.5,
      focusW: 0.4,
      focusH: 0.4,
      detectedKeywords: ['intro'],
    },
    {
      sceneId: 'job-2',
      sceneIndex: 2,
      filename: s2.filename,
      timestampFormatted: '00:04',
      stepTitle: 'Settings',
      caption: 'Settings',
      narrationText: 'Settings',
      role: 'settings_panel',
      cameraMotion: 'pan_sweep',
      transition: 'fadeblack',
      durationSec: 4,
      focusX: 0.5,
      focusY: 0.5,
      focusW: 0.4,
      focusH: 0.4,
      detectedKeywords: ['settings'],
    },
  ];
  const updatedPlans = removeMotionScenesBySceneId(motionPlans, 'job-1');
  assert.equal(updatedPlans.length, 1);
  assert.equal(updatedPlans[0].sceneId, 'job-2');
  assert.equal(updatedPlans[0].sceneIndex, 1);
});

test('removeClipByFilename removes unwanted generated clip', () => {
  const clips: VideoClipItem[] = [
    {
      id: 'c1',
      index: 1,
      title: 'Clip 1',
      filename: 'clip_001_0_5000.mp4',
      url: '/api/jobs/j/clips/clip_001_0_5000.mp4',
      downloadUrl: '/api/jobs/j/clips/clip_001_0_5000.mp4?download=1',
      startSec: 0,
      endSec: 5,
      durationSec: 5,
      sourceMode: 'original',
      width: 1280,
      height: 720,
      fileSizeBytes: 120000,
    },
    {
      id: 'c2',
      index: 2,
      title: 'Clip 2',
      filename: 'clip_002_5000_10000.mp4',
      url: '/api/jobs/j/clips/clip_002_5000_10000.mp4',
      downloadUrl: '/api/jobs/j/clips/clip_002_5000_10000.mp4?download=1',
      startSec: 5,
      endSec: 10,
      durationSec: 5,
      sourceMode: 'original',
      width: 1280,
      height: 720,
      fileSizeBytes: 135000,
    },
  ];

  const result = removeClipByFilename(clips, 'clip_001_0_5000.mp4');
  assert.equal(result.removed?.id, 'c1');
  assert.deepEqual(
    result.clips.map((c) => c.filename),
    ['clip_002_5000_10000.mp4']
  );

  const missing = removeClipByFilename(result.clips, 'clip_999_0_1000.mp4');
  assert.equal(missing.removed, null);
  assert.equal(missing.clips.length, 1);
});
