import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMotionStoryboard,
  extractCleanOcrLines,
  findVisualFocusRegion,
  selectMotionKeyScenes,
} from './motionStoryboard';

test('findVisualFocusRegion locates changed quadrant between scenes', () => {
  const prev = new Float32Array(48).fill(0.2);
  const curr = new Float32Array(48).fill(0.2);

  // Simulate modal or terminal output change in bottom-right region (cols 5..7, rows 4..5)
  for (let r = 4; r <= 5; r++) {
    for (let c = 5; c <= 7; c++) {
      curr[r * 8 + c] = 0.85;
    }
  }

  const focus = findVisualFocusRegion(curr, prev);
  assert.ok(focus.focusX > 0.65, `expected focusX > 0.65, got ${focus.focusX}`);
  assert.ok(focus.focusY > 0.65, `expected focusY > 0.65, got ${focus.focusY}`);
});

test('extractCleanOcrLines strips noisy artifacts and preserves real UI labels', () => {
  const raw = `
    ||| === ~~~
    a
    Dashboard Settings Panel
    npm install @tanstack/react-query
    Dashboard Settings Panel
    # @ %
  `;
  const lines = extractCleanOcrLines(raw);
  assert.deepEqual(lines, [
    'Dashboard Settings Panel',
    'npm install @tanstack/react-query',
  ]);
});

test('buildMotionStoryboard assigns context-aware titles, narration, and camera motion', () => {
  const gridA = new Float32Array(48).fill(0.15);
  const gridB = new Float32Array(48).fill(0.15);
  gridB[2 * 8 + 2] = 0.82;

  const plans = buildMotionStoryboard([
    {
      sceneId: 's1',
      sceneIndex: 1,
      filename: 'scene_001_0.png',
      timestampFormatted: '00:00',
      changeReason: 'Initial software interface',
      technicalScore: 80,
      meanLuma: 140,
      uiStructureScore: 0.72,
      gridMeans: gridA,
      rawOcrText: 'Project Overview\nAnalytics Dashboard\nActive Endpoints',
    },
    {
      sceneId: 's2',
      sceneIndex: 2,
      filename: 'scene_002_3000.png',
      timestampFormatted: '00:03',
      changeReason: 'Static UI panel or terminal update',
      technicalScore: 86,
      meanLuma: 60,
      uiStructureScore: 0.78,
      gridMeans: gridB,
      prevGridMeans: gridA,
      rawOcrText: 'bash terminal\nnpm run build\ndocker compose up',
    },
  ]);

  assert.equal(plans.length, 2);
  assert.equal(plans[0].role, 'overview');
  assert.equal(plans[1].role, 'terminal');
  assert.equal(plans[1].transition, 'fadeblack');
  assert.ok(plans[1].narrationText.includes('Step 2'));
  assert.ok(plans[1].caption.length > 10 && plans[1].caption.length <= 74);
});

test('selectMotionKeyScenes preserves chronological endpoints and caps long extractions', () => {
  const many = Array.from({ length: 30 }, (_, i) => ({
    id: i,
    technicalScore: i % 3 === 0 ? 95 : 50,
  }));
  const picked = selectMotionKeyScenes(many, 12);
  assert.equal(picked.length, 12);
  assert.equal(picked[0].id, 0);
  assert.equal(picked[picked.length - 1].id, 29);
  for (let i = 1; i < picked.length; i++) {
    assert.ok(picked[i].id > picked[i - 1].id);
  }
});

import { computeRemotionTimeline } from './motionTimeline';

test('computeRemotionTimeline sums sequence durations minus overlaps accurately', () => {
  const grid = new Float32Array(48).fill(0.2);
  const scenes = buildMotionStoryboard([
    {
      sceneId: 's1',
      sceneIndex: 1,
      filename: 'scene_001.png',
      timestampFormatted: '00:00',
      changeReason: 'Initial view',
      technicalScore: 80,
      meanLuma: 120,
      uiStructureScore: 0.7,
      gridMeans: grid,
      rawOcrText: 'Dashboard Overview',
    },
    {
      sceneId: 's2',
      sceneIndex: 2,
      filename: 'scene_002.png',
      timestampFormatted: '00:04',
      changeReason: 'Modal opened',
      technicalScore: 85,
      meanLuma: 110,
      uiStructureScore: 0.72,
      gridMeans: grid,
      prevGridMeans: grid,
      rawOcrText: 'API Settings Panel',
    },
  ]);

  const normal = computeRemotionTimeline(scenes, {
    transitionDurationSec: 0.45,
    playbackSpeed: 1,
    captionStyle: 'lower_third',
    frameStyle: 'browser_frame',
    showCursorFocus: true,
  });
  const fast = computeRemotionTimeline(scenes, {
    transitionDurationSec: 0.45,
    playbackSpeed: 2,
    captionStyle: 'kinetic_highlight',
    frameStyle: 'studio_tilt',
    showCursorFocus: false,
  });

  assert.equal(normal.slots.length, 2);
  assert.ok(normal.slots[1].fromFrame > normal.slots[0].fromFrame);
  assert.ok(normal.outroFrom > normal.slots[1].fromFrame);
  assert.ok(fast.totalFrames < normal.totalFrames);
});
