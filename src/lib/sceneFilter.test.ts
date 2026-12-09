import test from 'node:test';
import assert from 'node:assert/strict';
import type { ExtractedScene } from '../types/extraction';
import {
  buildFixedClipRanges,
  buildSceneClipRanges,
  filterExtractedScenes,
  parseTimestampInputSec,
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
