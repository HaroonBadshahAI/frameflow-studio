import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeRgbFrame,
  selectOptimalScenes,
  type AnalyzedFrame,
  type PreviousFrameState,
} from './sceneAnalysis';

const W = 160;
const H = 90;

function makeSolidRgb(r: number, g: number, b: number): Uint8Array {
  const buf = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    buf[i * 3] = r;
    buf[i * 3 + 1] = g;
    buf[i * 3 + 2] = b;
  }
  return buf;
}

function drawRect(
  buf: Uint8Array,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  g: number,
  b: number
) {
  for (let y = Math.max(0, y0); y < Math.min(H, y1); y++) {
    for (let x = Math.max(0, x0); x < Math.min(W, x1); x++) {
      const p = (y * W + x) * 3;
      buf[p] = r;
      buf[p + 1] = g;
      buf[p + 2] = b;
    }
  }
}

function makeCodeEditorUiFrame(variant: number, withCornerPip: boolean): Uint8Array {
  // Dark IDE canvas with crisp rectilinear sidebar, header, and code lines
  const buf = makeSolidRgb(24, 28, 36);
  // Top bar
  drawRect(buf, 0, 0, W, 10, 42, 48, 60);
  // Left sidebar
  drawRect(buf, 0, 10, 34, H, 32, 37, 48);
  // Crisp divider line
  drawRect(buf, 34, 10, 35, H, 90, 105, 130);
  // Code lines varying by variant
  for (let line = 0; line < 8; line++) {
    const y = 16 + line * 8;
    const len = 25 + ((line * 13 + variant * 19) % 70);
    drawRect(buf, 42, y, 42 + len, y + 3, 210, 225, 245);
  }
  // Optional panel modal for static-UI regional change test
  if (variant >= 10) {
    drawRect(buf, 85, 36, 152, 82, 240, 245, 252);
    drawRect(buf, 88, 40, 148, 46, 30, 64, 175);
    drawRect(buf, 90, 52, 140, 55, 20, 20, 25);
  }
  // Optional small corner presenter PiP overlay (bottom-right)
  if (withCornerPip) {
    drawRect(buf, 126, 62, 156, 86, 215, 165, 135);
  }
  return buf;
}

function makeTalkingHeadFrame(seed: number): Uint8Array {
  // Natural camera-like soft gradient room + centered skin-tone face/neck region
  const buf = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 3;
      const dx = (x - W / 2) / 30;
      const dy = (y - H * 0.45) / 28;
      const dist = dx * dx + dy * dy;
      if (dist < 1.0) {
        // Skin tone with natural shading
        const shade = Math.floor(15 * Math.sin((x + seed) * 0.2));
        buf[p] = Math.min(255, Math.max(0, 212 + shade));
        buf[p + 1] = Math.min(255, Math.max(0, 158 + shade));
        buf[p + 2] = Math.min(255, Math.max(0, 132 + shade));
      } else {
        // Textured warm background gradient (non-flat)
        buf[p] = 55 + ((x + y + seed) % 25);
        buf[p + 1] = 48 + ((x * 2 + y) % 22);
        buf[p + 2] = 62 + ((y * 2 + seed) % 20);
      }
    }
  }
  return buf;
}

function makeBlurryFrame(): Uint8Array {
  // Smooth low-frequency gradient without crisp high-frequency edges
  const buf = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 3;
      const val = Math.floor(110 + 45 * Math.sin(x * 0.05) * Math.cos(y * 0.07));
      buf[p] = val;
      buf[p + 1] = val;
      buf[p + 2] = val;
    }
  }
  return buf;
}

test('rejects black/blank frames and blurry frames', () => {
  const black = analyzeRgbFrame(makeSolidRgb(4, 4, 4), W, H, 0, 0).analyzed;
  assert.equal(black.isBlackOrBlank, true);

  const blurry = analyzeRgbFrame(makeBlurryFrame(), W, H, 1000, 1).analyzed;
  assert.equal(blurry.isBlackOrBlank, false);
  assert.equal(blurry.isBlurry, true);

  const crispUi = analyzeRgbFrame(makeCodeEditorUiFrame(1, false), W, H, 2000, 2).analyzed;
  assert.equal(crispUi.isBlackOrBlank, false);
  assert.equal(crispUi.isBlurry, false);
  assert.ok(crispUi.uiStructureScore > 0.45);
});

test('skips full-screen talking head while keeping screen recording with corner PiP', () => {
  const talkingHead = analyzeRgbFrame(makeTalkingHeadFrame(1), W, H, 0, 0).analyzed;
  assert.equal(talkingHead.isFullScreenPresenter, true);

  const screenWithPip = analyzeRgbFrame(makeCodeEditorUiFrame(2, true), W, H, 1000, 1).analyzed;
  assert.equal(screenWithPip.isFullScreenPresenter, false);
  assert.ok(screenWithPip.technicalScore > talkingHead.technicalScore);
});

test('detects subtle changes within static software UI and deduplicates identical frames', () => {
  const rawFrames: Uint8Array[] = [
    makeSolidRgb(0, 0, 0), // black intro (skip)
    makeTalkingHeadFrame(1), // talking head (skip)
    makeTalkingHeadFrame(2), // talking head (skip)
    makeCodeEditorUiFrame(1, false), // UI state A
    makeCodeEditorUiFrame(1, false), // duplicate UI state A
    makeCodeEditorUiFrame(10, true), // UI state A + popup modal + corner PiP
    makeBlurryFrame(), // blurry transition (skip)
    makeCodeEditorUiFrame(3, false), // UI state B
    makeCodeEditorUiFrame(1, false), // return to exact duplicate UI state A
  ];

  const analyzed: AnalyzedFrame[] = [];
  let prev: PreviousFrameState | undefined;
  rawFrames.forEach((rgb, i) => {
    const res = analyzeRgbFrame(rgb, W, H, i * 1500, i, prev);
    analyzed.push(res.analyzed);
    prev = res.state;
  });

  const selected = selectOptimalScenes(analyzed, {
    skipPresenters: true,
    removeDuplicates: true,
    targetSceneCount: 20,
  });

  const selectedIndices = selected.map((s) => s.frame.index);
  assert.deepEqual(selectedIndices, [3, 5, 7]);
});

test('fills up to targetSceneCount when 20+ distinct technical UI states exist', () => {
  const analyzed: AnalyzedFrame[] = [];
  let prev: PreviousFrameState | undefined;

  for (let i = 0; i < 26; i++) {
    const rgb = makeCodeEditorUiFrame(i, i % 3 === 0);
    // Add distinct bright header stripe position per scene so each is genuinely unique
    drawRect(rgb, 40 + (i % 8) * 12, 22 + (i % 5) * 10, 60 + (i % 8) * 12, 34 + (i % 5) * 10, 56, 189, 248);
    const res = analyzeRgbFrame(rgb, W, H, i * 2000, i, prev);
    analyzed.push(res.analyzed);
    prev = res.state;
  }

  const selected = selectOptimalScenes(analyzed, {
    skipPresenters: true,
    removeDuplicates: true,
    targetSceneCount: 20,
  });

  assert.ok(selected.length >= 20, `Expected >= 20 scenes, got ${selected.length}`);
  // Verify chronological ordering
  for (let i = 1; i < selected.length; i++) {
    assert.ok(selected[i].frame.timestampMs > selected[i - 1].frame.timestampMs);
  }
});

function blendRgb(a: Uint8Array, b: Uint8Array, alpha: number): Uint8Array {
  const out = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) {
    out[i] = Math.round(a[i] * (1 - alpha) + b[i] * alpha);
  }
  return out;
}

test('rejects mid-transition crossfade ghost frames in favor of settled sharp UI states', () => {
  const uiStart = makeCodeEditorUiFrame(1, false);
  const uiEnd = makeSolidRgb(242, 245, 250);
  drawRect(uiEnd, 0, 0, W, 14, 15, 23, 42);
  drawRect(uiEnd, 14, 22, 146, 78, 255, 255, 255);
  drawRect(uiEnd, 20, 30, 120, 42, 37, 99, 235);

  const ghost35 = blendRgb(uiStart, uiEnd, 0.35);
  const ghost55 = blendRgb(uiStart, uiEnd, 0.55);

  const seq = [uiStart, uiStart, ghost35, ghost55, uiEnd, uiEnd];
  const analyzed: AnalyzedFrame[] = [];
  let prev: PreviousFrameState | undefined;
  seq.forEach((rgb, i) => {
    const res = analyzeRgbFrame(rgb, W, H, i * 1000, i, prev);
    analyzed.push(res.analyzed);
    prev = res.state;
  });

  const selected = selectOptimalScenes(analyzed, {
    skipPresenters: true,
    removeDuplicates: true,
    targetSceneCount: 20,
  });

  const indices = selected.map((s) => s.frame.index);
  assert.ok(!indices.includes(2), 'Must reject crossfade ghost35 frame');
  assert.ok(!indices.includes(3), 'Must reject crossfade ghost55 frame');
  assert.equal(selected.length, 2);
  assert.ok(indices[0] <= 1 && indices[1] >= 4);
  assert.equal(selected[1].changeReason, 'Final screen or summary view');
});

test('does not pad with minor-jitter near-duplicates when only a few unique screens exist', () => {
  const screenA = makeCodeEditorUiFrame(1, false);
  const screenAJitter = new Uint8Array(screenA);
  // Simulate tiny cursor hover pill change (very small localized difference)
  drawRect(screenAJitter, 60, 40, 64, 43, 240, 248, 255);

  const screenB = makeSolidRgb(245, 247, 250);
  drawRect(screenB, 10, 10, 150, 80, 30, 41, 59);
  drawRect(screenB, 20, 20, 140, 32, 56, 189, 248);

  const seq = [screenA, screenAJitter, screenA, screenB, screenB];
  const analyzed: AnalyzedFrame[] = [];
  let prev: PreviousFrameState | undefined;
  seq.forEach((rgb, i) => {
    const res = analyzeRgbFrame(rgb, W, H, i * 1200, i, prev);
    analyzed.push(res.analyzed);
    prev = res.state;
  });

  const selected = selectOptimalScenes(analyzed, {
    skipPresenters: true,
    removeDuplicates: true,
    targetSceneCount: 20,
  });

  assert.equal(selected.length, 2, `Expected 2 unique screens without jitter padding, got ${selected.length}`);
});

test('skips partial fade-in frames after black intro and selects settled full-contrast UI', () => {
  const black = makeSolidRgb(4, 4, 4);
  const fullUi = makeCodeEditorUiFrame(1, false);
  const dimFade55 = blendRgb(black, fullUi, 0.55);

  const seq = [black, black, dimFade55, fullUi, fullUi];
  const analyzed: AnalyzedFrame[] = [];
  let prev: PreviousFrameState | undefined;
  seq.forEach((rgb, i) => {
    const res = analyzeRgbFrame(rgb, W, H, i * 400, i, prev);
    analyzed.push(res.analyzed);
    prev = res.state;
  });

  const selected = selectOptimalScenes(analyzed, {
    skipPresenters: true,
    removeDuplicates: true,
    targetSceneCount: 20,
  });

  assert.equal(selected.length, 1);
  assert.ok(
    selected[0].frame.index >= 3,
    `Expected settled full-contrast UI frame (>=3), got index ${selected[0].frame.index}`
  );
});

