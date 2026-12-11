import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAspectPresetToRect,
  buildCanvasFilterString,
  clampNormalizedRect,
  clampVideoTrimRange,
  DEFAULT_IMAGE_ADJUSTMENTS,
  formatTrimTimeInput,
  FULL_NORMALIZED_RECT,
  isFullCropRect,
  parseTrimTimeInput,
  resolveDisplayVideoDimensions,
  toPixelCropRect,
} from './imageEditor';

test('clampNormalizedRect enforces bounds and minimum size', () => {
  const clamped = clampNormalizedRect({ x: 0.9, y: 0.9, width: 0.3, height: 0.3 });
  assert.ok(clamped.x + clamped.width <= 1.0001);
  assert.ok(clamped.y + clamped.height <= 1.0001);
  assert.equal(clamped.width, 0.3);

  const tiny = clampNormalizedRect({ x: 0.2, y: 0.2, width: 0.01, height: 0.01 }, 0.08);
  assert.equal(tiny.width, 0.08);
  assert.equal(tiny.height, 0.08);
});

test('applyAspectPresetToRect produces accurate aspect ratio crops in normalized space', () => {
  // On 1920x1080 (16:9), a 1:1 crop should have pixel width == pixel height
  const square = applyAspectPresetToRect('1:1', 1920, 1080);
  const px = toPixelCropRect(square, 1920, 1080, true);
  assert.ok(Math.abs(px.width - px.height) <= 2);
  assert.equal(px.width % 2, 0);
  assert.equal(px.height % 2, 0);

  // On 1280x720, 9:16 portrait crop should be narrower than tall
  const vertical = applyAspectPresetToRect('9:16', 1280, 720);
  const vPx = toPixelCropRect(vertical, 1280, 720, true);
  assert.ok(vPx.height > vPx.width);
  assert.equal(vPx.x % 2, 0);
  assert.equal(vPx.y % 2, 0);
});

test('buildCanvasFilterString omits identity defaults and formats active filters', () => {
  assert.equal(buildCanvasFilterString(DEFAULT_IMAGE_ADJUSTMENTS), 'none');
  assert.equal(
    buildCanvasFilterString({ brightness: 115, contrast: 120, saturation: 90, blur: 2 }),
    'brightness(115%) contrast(120%) saturate(90%) blur(2px)'
  );
});

test('clampVideoTrimRange keeps start and end within bounds with minimum span', () => {
  assert.deepEqual(clampVideoTrimRange(-3, 50, 20), { startSec: 0, endSec: 20 });
  assert.deepEqual(clampVideoTrimRange(9.9, 10, 12, 0.5), { startSec: 9.9, endSec: 10.4 });
  assert.deepEqual(clampVideoTrimRange(15, 15, 15, 0.5), { startSec: 14.5, endSec: 15 });
});

test('isFullCropRect and resolveDisplayVideoDimensions handle full frame and phone rotation', () => {
  assert.equal(isFullCropRect(FULL_NORMALIZED_RECT), true);
  assert.equal(isFullCropRect({ x: 0.1, y: 0, width: 0.9, height: 1 }), false);
  assert.deepEqual(resolveDisplayVideoDimensions(1920, 1080, 0), { width: 1920, height: 1080 });
  assert.deepEqual(resolveDisplayVideoDimensions(1920, 1080, -90), { width: 1080, height: 1920 });
  assert.deepEqual(resolveDisplayVideoDimensions(1920, 1080, 270), { width: 1080, height: 1920 });
});

test('formatTrimTimeInput and parseTrimTimeInput roundtrip seconds and MM:SS.s', () => {
  assert.equal(formatTrimTimeInput(0), '00:00.0');
  assert.equal(formatTrimTimeInput(75.4), '01:15.4');
  assert.equal(parseTrimTimeInput('01:15.4'), 75.4);
  assert.equal(parseTrimTimeInput('12.5'), 12.5);
  assert.equal(parseTrimTimeInput('01:02:03.5'), 3723.5);
  assert.equal(parseTrimTimeInput('99:99'), null);
  assert.equal(parseTrimTimeInput('abc'), null);
});

