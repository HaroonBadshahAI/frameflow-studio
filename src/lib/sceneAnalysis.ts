export interface FrameAnalysisConfig {
  skipPresenters: boolean;
  removeDuplicates: boolean;
  targetSceneCount: number;
  minTemporalGapMs?: number;
}

export interface AnalyzedFrame {
  index: number;
  timestampMs: number;
  meanLuma: number;
  stdLuma: number;
  sharpness: number;
  sharpEdgeRatio: number;
  flatPixelRatio: number;
  axisAlignedScore: number;
  globalSkinRatio: number;
  centerSkinRatio: number;
  cornerSkinRatio: number;
  uiStructureScore: number;
  uiCompletenessScore: number;
  technicalScore: number;
  isBlackOrBlank: boolean;
  isBlurry: boolean;
  isFullScreenPresenter: boolean;
  globalDiffFromPrev: number;
  top3CellDiffFromPrev: number;
  maxCellDiffFromPrev: number;
  changedCellsFromPrev: number;
  dHash: bigint;
  patchVector: Float32Array; // 16x9 = 144 normalized luma values (0..1)
  gridMeans: Float32Array; // 8x6 = 48 cell means (0..1)
}

export interface SelectedSceneCandidate {
  frame: AnalyzedFrame;
  changeReason: string;
}

const GRID_COLS = 8;
const GRID_ROWS = 6;
const PATCH_W = 16;
const PATCH_H = 9;

export interface PreviousFrameState {
  gridMeans: Float32Array;
  patchVector: Float32Array;
}

export function analyzeRgbFrame(
  rgb: Uint8Array,
  width: number,
  height: number,
  timestampMs: number,
  index: number,
  prev?: PreviousFrameState
): { analyzed: AnalyzedFrame; state: PreviousFrameState } {
  const pixelCount = width * height;
  const luma = new Float32Array(pixelCount);

  let sumLuma = 0;
  let sumSqLuma = 0;
  let globalSkinCount = 0;
  let centerSkinCount = 0;
  let centerTotalCount = 0;
  let cornerSkinCount = 0;
  let cornerTotalCount = 0;

  const centerXMin = Math.floor(width * 0.25);
  const centerXMax = Math.floor(width * 0.75);
  const centerYMin = Math.floor(height * 0.14);
  const centerYMax = Math.floor(height * 0.82);

  const cornerLeftMax = Math.floor(width * 0.28);
  const cornerRightMin = Math.floor(width * 0.72);
  const cornerBottomMin = Math.floor(height * 0.62);
  const cornerTopMax = Math.floor(height * 0.35);

  for (let y = 0; y < height; y++) {
    const inCenterY = y >= centerYMin && y <= centerYMax;
    const inCornerY = y >= cornerBottomMin || y <= cornerTopMax;
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const p = idx * 3;
      const r = rgb[p];
      const g = rgb[p + 1];
      const b = rgb[p + 2];

      const yVal = 0.299 * r + 0.587 * g + 0.114 * b;
      luma[idx] = yVal;
      sumLuma += yVal;
      sumSqLuma += yVal * yVal;

      const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      const isSkin = yVal > 45 && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173;

      if (isSkin) {
        globalSkinCount++;
      }
      if (inCenterY && x >= centerXMin && x <= centerXMax) {
        centerTotalCount++;
        if (isSkin) centerSkinCount++;
      }
      if (inCornerY && (x <= cornerLeftMax || x >= cornerRightMin)) {
        cornerTotalCount++;
        if (isSkin) cornerSkinCount++;
      }
    }
  }

  const meanLuma = sumLuma / Math.max(1, pixelCount);
  const variance = Math.max(0, sumSqLuma / Math.max(1, pixelCount) - meanLuma * meanLuma);
  const stdLuma = Math.sqrt(variance);

  // Gradients, Laplacian sharpness, flat UI pixel runs, border stability, and axis-aligned edge detection
  let laplacianSum = 0;
  let sharpEdgeCount = 0;
  let softRampCount = 0;
  let flatPixelCount = 0;
  let axisAlignedHitCount = 0;
  let interiorPixels = 0;
  let perimeterAxisHits = 0;
  let perimeterPixels = 0;

  const borderYTop = Math.floor(height * 0.16);
  const borderYBottom = Math.floor(height * 0.84);
  const borderXLeft = Math.floor(width * 0.16);
  const borderXRight = Math.floor(width * 0.84);

  for (let y = 1; y < height - 1; y++) {
    const isOuterY = y < borderYTop || y > borderYBottom;
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      const c = luma[idx];
      const l = luma[idx - 1];
      const r = luma[idx + 1];
      const u = luma[idx - width];
      const d = luma[idx + width];

      const gx = Math.abs(r - l);
      const gy = Math.abs(d - u);
      const lap = Math.abs(4 * c - l - r - u - d);
      laplacianSum += lap;

      const maxGrad = gx > gy ? gx : gy;
      if (maxGrad <= 2.5) {
        flatPixelCount++;
      } else if (maxGrad >= 22) {
        sharpEdgeCount++;
      } else if (maxGrad >= 5 && maxGrad <= 13) {
        softRampCount++;
      }

      // Axis-aligned UI border/text heuristic: strong gradient on one axis while constant along the orthogonal neighbor
      let isAxisHit = false;
      if (gy >= 20 && Math.abs(l - c) <= 3 && Math.abs(r - c) <= 3) {
        axisAlignedHitCount++;
        isAxisHit = true;
      } else if (gx >= 20 && Math.abs(u - c) <= 3 && Math.abs(d - c) <= 3) {
        axisAlignedHitCount++;
        isAxisHit = true;
      }

      if (isOuterY || x < borderXLeft || x > borderXRight) {
        perimeterPixels++;
        if (isAxisHit || maxGrad <= 2.5) {
          perimeterAxisHits++;
        }
      }

      interiorPixels++;
    }
  }

  const sharpness = laplacianSum / Math.max(1, interiorPixels);
  const sharpEdgeRatio = sharpEdgeCount / Math.max(1, interiorPixels);
  const softRampRatio = softRampCount / Math.max(1, interiorPixels);
  const flatPixelRatio = flatPixelCount / Math.max(1, interiorPixels);
  const axisAlignedScore = Math.min(1, (axisAlignedHitCount / Math.max(1, interiorPixels)) * 12);

  const globalSkinRatio = globalSkinCount / Math.max(1, pixelCount);
  const centerSkinRatio = centerSkinCount / Math.max(1, centerTotalCount);
  const cornerSkinRatio = cornerSkinCount / Math.max(1, cornerTotalCount);

  // UI structure score blends flat backgrounds, rectilinear edges, and crisp text/UI contrast
  const uiStructureScore = Math.min(
    1,
    flatPixelRatio * 0.48 +
      axisAlignedScore * 0.34 +
      Math.min(1, sharpEdgeRatio * 6) * 0.18
  );

  const perimeterClarity = perimeterAxisHits / Math.max(1, perimeterPixels);
  const crispToSoftRatio = sharpEdgeRatio / Math.max(0.002, softRampRatio);

  const isBlackOrBlank = meanLuma < 12 || meanLuma > 250 || stdLuma < 6.5;

  // A frame is blurry if it has visible contrast (stdLuma >= 6.5) yet lacks crisp high-frequency edges
  // or is dominated by soft out-of-focus ramps rather than sharp edges
  const isBlurry =
    !isBlackOrBlank &&
    sharpness < 7.5 &&
    sharpEdgeRatio < 0.025 &&
    crispToSoftRatio < 0.25;

  // Completeness score rewards crisp edges, rectilinear outer shell stability, and absence of soft smear
  const uiCompletenessScore = isBlackOrBlank || isBlurry
    ? 0
    : Math.max(
        0,
        Math.min(
          1,
          uiStructureScore * 0.45 +
            Math.min(1, crispToSoftRatio / 1.2) * 0.3 +
            perimeterClarity * 0.25
        )
      );

  // Full-screen human presenter / talking-head detection:
  // Rejects centered camera talking heads (both natural rooms and solid studio backdrops)
  // while retaining screen recordings with small corner PiP overlays.
  const hasSignificantCenterSkin = centerSkinRatio >= 0.09;
  const hasDominantSkin = globalSkinRatio >= 0.15 && centerSkinRatio >= 0.055;
  const lacksUiStructure = uiStructureScore < 0.42 && axisAlignedScore < 0.28;
  const isStudioBackdropPresenter = centerSkinRatio >= 0.12 && sharpEdgeRatio < 0.04;
  const isFullScreenPresenter =
    !isBlackOrBlank &&
    ((hasSignificantCenterSkin && lacksUiStructure) ||
      (hasDominantSkin && flatPixelRatio < 0.34 && axisAlignedScore < 0.25) ||
      isStudioBackdropPresenter);

  // Compute 8x6 regional grid means
  const gridMeans = new Float32Array(GRID_COLS * GRID_ROWS);
  for (let gy = 0; gy < GRID_ROWS; gy++) {
    const y0 = Math.floor((gy * height) / GRID_ROWS);
    const y1 = Math.floor(((gy + 1) * height) / GRID_ROWS);
    for (let gx = 0; gx < GRID_COLS; gx++) {
      const x0 = Math.floor((gx * width) / GRID_COLS);
      const x1 = Math.floor(((gx + 1) * width) / GRID_COLS);
      let cellSum = 0;
      let cellCount = 0;
      for (let y = y0; y < y1; y++) {
        const rowOffset = y * width;
        for (let x = x0; x < x1; x++) {
          cellSum += luma[rowOffset + x];
          cellCount++;
        }
      }
      gridMeans[gy * GRID_COLS + gx] = cellSum / Math.max(1, cellCount * 255);
    }
  }

  // Compute 16x9 patch vector (0..1) for spatial comparison and deduplication
  const patchVector = new Float32Array(PATCH_W * PATCH_H);
  for (let py = 0; py < PATCH_H; py++) {
    const y0 = Math.floor((py * height) / PATCH_H);
    const y1 = Math.floor(((py + 1) * height) / PATCH_H);
    for (let px = 0; px < PATCH_W; px++) {
      const x0 = Math.floor((px * width) / PATCH_W);
      const x1 = Math.floor(((px + 1) * width) / PATCH_W);
      let pSum = 0;
      let pCount = 0;
      for (let y = y0; y < y1; y++) {
        const rowOffset = y * width;
        for (let x = x0; x < x1; x++) {
          pSum += luma[rowOffset + x];
          pCount++;
        }
      }
      patchVector[py * PATCH_W + px] = pSum / Math.max(1, pCount * 255);
    }
  }

  // Compute 64-bit dHash (9x8 downsampled luma comparison)
  const dHash = computeDHash(luma, width, height);

  // Compute frame-to-frame global and regional grid differences
  let globalDiffFromPrev = 1;
  let top3CellDiffFromPrev = 1;
  let maxCellDiffFromPrev = 1;
  let changedCellsFromPrev = GRID_COLS * GRID_ROWS;

  if (prev) {
    const cellDiffs: number[] = [];
    let sumDiff = 0;
    let changed = 0;
    for (let i = 0; i < gridMeans.length; i++) {
      const diff = Math.abs(gridMeans[i] - prev.gridMeans[i]);
      cellDiffs.push(diff);
      sumDiff += diff;
      if (diff > 0.045) changed++;
    }
    cellDiffs.sort((a, b) => b - a);
    globalDiffFromPrev = sumDiff / gridMeans.length;
    maxCellDiffFromPrev = cellDiffs[0] ?? 0;
    top3CellDiffFromPrev =
      ((cellDiffs[0] ?? 0) + (cellDiffs[1] ?? 0) + (cellDiffs[2] ?? 0)) / 3;
    changedCellsFromPrev = changed;
  }

  // Composite technical UI score (0..100)
  const sharpnessNorm = Math.min(1, sharpness / 32);
  const edgeNorm = Math.min(1, sharpEdgeRatio / 0.14);
  const skinPenalty = isFullScreenPresenter ? 0.65 : centerSkinRatio * 1.4;
  const rawScore =
    (uiStructureScore * 0.4 +
      uiCompletenessScore * 0.15 +
      sharpnessNorm * 0.25 +
      edgeNorm * 0.2 -
      skinPenalty) *
    100;
  const technicalScore = Math.max(0, Math.min(100, Math.round(rawScore)));

  return {
    analyzed: {
      index,
      timestampMs,
      meanLuma,
      stdLuma,
      sharpness,
      sharpEdgeRatio,
      flatPixelRatio,
      axisAlignedScore,
      globalSkinRatio,
      centerSkinRatio,
      cornerSkinRatio,
      uiStructureScore,
      uiCompletenessScore,
      technicalScore,
      isBlackOrBlank,
      isBlurry,
      isFullScreenPresenter,
      globalDiffFromPrev,
      top3CellDiffFromPrev,
      maxCellDiffFromPrev,
      changedCellsFromPrev,
      dHash,
      patchVector,
      gridMeans,
    },
    state: {
      gridMeans,
      patchVector,
    },
  };
}

export function computeDHash(luma: Float32Array, width: number, height: number): bigint {
  const cols = 9;
  const rows = 8;
  const small = new Float32Array(cols * rows);

  for (let y = 0; y < rows; y++) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / rows));
    for (let x = 0; x < cols; x++) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / cols));
      small[y * cols + x] = luma[sy * width + sx];
    }
  }

  let hash = 0n;
  let bit = 0n;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols - 1; x++) {
      if (small[y * cols + x] > small[y * cols + x + 1]) {
        hash |= 1n << bit;
      }
      bit++;
    }
  }
  return hash;
}

export function hammingDistance64(a: bigint, b: bigint): number {
  let x = a ^ b;
  let count = 0;
  while (x > 0n) {
    count += Number(x & 1n);
    x >>= 1n;
  }
  return count;
}

export function comparePatches(
  a: Float32Array,
  b: Float32Array
): { meanAbsDiff: number; maxPatchDiff: number; top10PercentDiff: number } {
  let sum = 0;
  let maxDiff = 0;
  const diffs: number[] = [];
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    sum += d;
    if (d > maxDiff) maxDiff = d;
    diffs.push(d);
  }
  diffs.sort((x, y) => y - x);
  const topCount = Math.max(1, Math.floor(diffs.length * 0.1));
  let topSum = 0;
  for (let i = 0; i < topCount; i++) {
    topSum += diffs[i];
  }
  return {
    meanAbsDiff: sum / Math.max(1, a.length),
    maxPatchDiff: maxDiff,
    top10PercentDiff: topSum / topCount,
  };
}

export function isFrameDuplicate(
  candidate: AnalyzedFrame,
  existing: AnalyzedFrame[]
): boolean {
  for (const ref of existing) {
    const hamming = hammingDistance64(candidate.dHash, ref.dHash);
    const patch = comparePatches(candidate.patchVector, ref.patchVector);

    // Identical or near-identical everywhere (including localized UI subregions)
    if (patch.meanAbsDiff < 0.025 && patch.maxPatchDiff < 0.085) {
      return true;
    }
    if (hamming <= 5 && patch.meanAbsDiff < 0.036 && patch.top10PercentDiff < 0.075) {
      return true;
    }
  }
  return false;
}

function hasMeaningfulVisualNovelty(
  candidate: AnalyzedFrame,
  existing: AnalyzedFrame[]
): boolean {
  if (existing.length === 0) return true;

  for (const ref of existing) {
    const patch = comparePatches(candidate.patchVector, ref.patchVector);
    const isSimilar =
      patch.meanAbsDiff < 0.042 &&
      patch.top10PercentDiff < 0.105 &&
      patch.maxPatchDiff < 0.19;
    if (isSimilar) {
      return false;
    }
  }
  return true;
}

function detectZoneChanges(
  currGrid: Float32Array,
  prevGrid: Float32Array
): {
  topBarDiff: number;
  leftRailDiff: number;
  centerDiff: number;
  bottomDiff: number;
  changedCellRatio: number;
} {
  let topSum = 0;
  let topCount = 0;
  let leftSum = 0;
  let leftCount = 0;
  let centerSum = 0;
  let centerCount = 0;
  let bottomSum = 0;
  let bottomCount = 0;
  let changedCells = 0;

  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 0; c < GRID_COLS; c++) {
      const idx = r * GRID_COLS + c;
      const d = Math.abs(currGrid[idx] - prevGrid[idx]);
      if (d > 0.045) changedCells++;

      if (r === 0) {
        topSum += d;
        topCount++;
      } else if (c <= 1 && r >= 1) {
        leftSum += d;
        leftCount++;
      } else if (r >= 4 && c >= 2) {
        bottomSum += d;
        bottomCount++;
      } else if (r >= 1 && r <= 3 && c >= 2 && c <= 6) {
        centerSum += d;
        centerCount++;
      }
    }
  }

  return {
    topBarDiff: topSum / Math.max(1, topCount),
    leftRailDiff: leftSum / Math.max(1, leftCount),
    centerDiff: centerSum / Math.max(1, centerCount),
    bottomDiff: bottomSum / Math.max(1, bottomCount),
    changedCellRatio: changedCells / Math.max(1, GRID_COLS * GRID_ROWS),
  };
}

function classifyChangeReason(
  frame: AnalyzedFrame,
  prevSelected?: AnalyzedFrame,
  isLastFrame = false
): string {
  if (!prevSelected) {
    return frame.uiStructureScore >= 0.45
      ? 'Initial software interface'
      : 'Initial technical frame';
  }

  const patch = comparePatches(frame.patchVector, prevSelected.patchVector);
  const zones = detectZoneChanges(frame.gridMeans, prevSelected.gridMeans);

  const outerChromeStable =
    zones.topBarDiff < 0.075 &&
    zones.leftRailDiff < 0.075 &&
    zones.changedCellRatio < 0.58;

  if (
    outerChromeStable &&
    zones.centerDiff >= 0.1 &&
    zones.centerDiff >= Math.max(zones.topBarDiff, zones.leftRailDiff) * 1.8
  ) {
    return 'Dialog, modal, or center panel update';
  }

  if (patch.meanAbsDiff >= 0.14 || zones.changedCellRatio >= 0.62) {
    if (isLastFrame && frame.uiStructureScore >= 0.45) {
      return 'Final screen or summary view';
    }
    return frame.uiStructureScore >= 0.45
      ? 'Full screen or view transition'
      : 'Major scene transition';
  }

  if (patch.top10PercentDiff >= 0.085 && patch.meanAbsDiff < 0.14) {
    if (zones.centerDiff >= zones.bottomDiff * 1.25 && zones.centerDiff >= 0.065) {
      return 'Dialog, modal, or center panel update';
    }
    if (zones.bottomDiff >= zones.centerDiff * 1.15 && zones.bottomDiff >= 0.065) {
      return 'Bottom panel, console, or output update';
    }
    if (zones.leftRailDiff >= 0.065 && zones.leftRailDiff > zones.centerDiff) {
      return 'Sidebar or navigation menu update';
    }
    if (zones.topBarDiff >= 0.065 && zones.topBarDiff > zones.centerDiff) {
      return 'Header, toolbar, or tab update';
    }
    return 'Static UI panel or terminal update';
  }

  if (frame.axisAlignedScore >= 0.35) {
    return 'Code or settings view change';
  }
  return 'Distinct technical step';
}

function detectUnstableOrGhostFrames(frames: AnalyzedFrame[]): boolean[] {
  const unstable = new Array<boolean>(frames.length).fill(false);

  for (let i = 1; i < frames.length - 1; i++) {
    const prev = frames[i - 1];
    const curr = frames[i];
    const next = frames[i + 1];

    if (curr.isBlackOrBlank || curr.isBlurry) {
      unstable[i] = true;
      continue;
    }

    // Reject partial fade-in frames ramping up out of black/blank or dim opacity into the full settled frame
    if (!next.isBlackOrBlank && !next.isBlurry) {
      const sameLayoutAsNext = hammingDistance64(curr.dHash, next.dHash) <= 8;
      const monotonicBrightnessRamp =
        prev.meanLuma < curr.meanLuma * 0.88 && curr.meanLuma < next.meanLuma * 0.94;
      const monotonicContrastRamp =
        prev.stdLuma < curr.stdLuma * 0.88 && curr.stdLuma < next.stdLuma * 0.94;
      const isRampingFadeIn =
        (prev.isBlackOrBlank || monotonicBrightnessRamp || monotonicContrastRamp) &&
        sameLayoutAsNext &&
        (curr.sharpness < next.sharpness * 0.93 ||
          curr.stdLuma < next.stdLuma * 0.93 ||
          curr.meanLuma < next.meanLuma * 0.92);

      if (isRampingFadeIn) {
        unstable[i] = true;
        continue;
      }
    }

    // Do not penalize a valid sharp frame simply because the video later cuts to black or blur
    if (prev.isBlackOrBlank || prev.isBlurry || next.isBlackOrBlank || next.isBlurry) {
      continue;
    }

    // 1. Crossfade / dissolve ghost frame check:
    // Current patch vector sits near midpoint of prev and next while sharpness dips below the sharp endpoint
    const endpointDiff = comparePatches(prev.patchVector, next.patchVector);
    const maxEndpointSharpness = Math.max(prev.sharpness, next.sharpness);
    const avgEndpointSharpness = 0.5 * (prev.sharpness + next.sharpness);
    if (endpointDiff.meanAbsDiff >= 0.08) {
      const midpoint = new Float32Array(curr.patchVector.length);
      for (let k = 0; k < midpoint.length; k++) {
        midpoint[k] = 0.5 * (prev.patchVector[k] + next.patchVector[k]);
      }
      const distToMid = comparePatches(curr.patchVector, midpoint).meanAbsDiff;
      const distToPrev = comparePatches(curr.patchVector, prev.patchVector).meanAbsDiff;
      const distToNext = comparePatches(curr.patchVector, next.patchVector).meanAbsDiff;
      const minEndpointDist = Math.min(distToPrev, distToNext);

      if (
        distToMid < minEndpointDist * 0.78 &&
        curr.sharpness < maxEndpointSharpness * 0.92
      ) {
        unstable[i] = true;
        continue;
      }
    }

    // 2. Rapid animation / scroll / transition velocity check:
    // Only reject rapid multi-frame motion bursts (frames closely spaced in time or degraded in sharpness)
    const currMoving =
      curr.globalDiffFromPrev >= 0.045 || curr.top3CellDiffFromPrev >= 0.065;
    const nextMoving =
      next.globalDiffFromPrev >= 0.045 || next.top3CellDiffFromPrev >= 0.065;
    const spanMs = next.timestampMs - prev.timestampMs;
    const hasQualityDip =
      curr.sharpness < avgEndpointSharpness * 0.85 ||
      curr.uiCompletenessScore < Math.max(prev.uiCompletenessScore, next.uiCompletenessScore) * 0.82;

    if (currMoving && nextMoving && (spanMs <= 1800 || hasQualityDip)) {
      unstable[i] = true;
    }
  }

  return unstable;
}

export function selectOptimalScenes(
  frames: AnalyzedFrame[],
  config: FrameAnalysisConfig
): SelectedSceneCandidate[] {
  if (frames.length === 0) return [];

  const targetCount = Math.max(1, config.targetSceneCount);
  const minTemporalGapMs = config.minTemporalGapMs ?? 800;

  const unstableFlags = detectUnstableOrGhostFrames(frames);

  // Filter out unusable frames (black/blank, blurry, or full-screen presenters if enabled)
  const rawValidIndices: number[] = [];
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (f.isBlackOrBlank || f.isBlurry) continue;
    if (config.skipPresenters && f.isFullScreenPresenter) continue;
    rawValidIndices.push(i);
  }

  if (rawValidIndices.length === 0) return [];

  const settledValidIndices = rawValidIndices.filter((idx) => !unstableFlags[idx]);
  const validIndices =
    settledValidIndices.length > 0 ? settledValidIndices : rawValidIndices;

  // Identify settled frames (avoid mid-transition frames where the next frame also changes drastically)
  const isSettled = (idx: number): boolean => {
    if (unstableFlags[idx]) return false;
    if (idx + 1 >= frames.length) return true;
    const next = frames[idx + 1];
    return next.globalDiffFromPrev < 0.09 && next.top3CellDiffFromPrev < 0.12;
  };

  // True post-transition settle: transition has completed and UI holds steady into the next frame
  const isPostTransitionStable = (idx: number): boolean => {
    if (!isSettled(idx)) return false;
    if (idx + 1 >= frames.length) return true;
    const next = frames[idx + 1];
    return next.globalDiffFromPrev < 0.03 && next.maxCellDiffFromPrev < 0.07;
  };

  // Interior plateau frame: settled both entering from prev and exiting into next (avoids transition tail frames)
  const isPlateauCenter = (idx: number): boolean => {
    if (!isPostTransitionStable(idx)) return false;
    const curr = frames[idx];
    return curr.globalDiffFromPrev < 0.025 && curr.maxCellDiffFromPrev < 0.055;
  };

  // Pass 1: Segment the video by visual change spikes (both global transitions and local UI grid spikes)
  const segments: number[][] = [];
  let currentSegment: number[] = [];

  for (const idx of validIndices) {
    const f = frames[idx];
    const isStrongChange =
      f.globalDiffFromPrev >= 0.045 ||
      f.top3CellDiffFromPrev >= 0.055 ||
      f.maxCellDiffFromPrev >= 0.105;

    if (currentSegment.length === 0) {
      currentSegment.push(idx);
    } else {
      const lastIdx = currentSegment[currentSegment.length - 1];
      const timeSinceSegStart = f.timestampMs - frames[currentSegment[0]].timestampMs;
      if (isStrongChange && timeSinceSegStart >= minTemporalGapMs) {
        segments.push(currentSegment);
        currentSegment = [idx];
      } else if (f.timestampMs - frames[lastIdx].timestampMs > 2500 && currentSegment.length >= 2) {
        segments.push(currentSegment);
        currentSegment = [idx];
      } else {
        currentSegment.push(idx);
      }
    }
  }
  if (currentSegment.length > 0) {
    segments.push(currentSegment);
  }

  const pickedFrames: AnalyzedFrame[] = [];
  const pickedSet = new Set<number>();

  const tryPickFrame = (frame: AnalyzedFrame): boolean => {
    if (pickedSet.has(frame.index)) return false;
    if (config.removeDuplicates && isFrameDuplicate(frame, pickedFrames)) {
      return false;
    }
    pickedFrames.push(frame);
    pickedSet.add(frame.index);
    return true;
  };

  // Pick sharpest, completely settled UI frame from each visual segment
  for (const seg of segments) {
    const settledSubset = seg.filter((idx) => !unstableFlags[idx]);
    const pool = settledSubset.length > 0 ? settledSubset : seg;

    const ranked = [...pool].sort((a, b) => {
      const fa = frames[a];
      const fb = frames[b];
      const sa =
        fa.technicalScore +
        (isPostTransitionStable(a) ? 24 : isSettled(a) ? 14 : 0) +
        (isPlateauCenter(a) ? 6 : 0) +
        fa.uiCompletenessScore * 16 +
        Math.min(12, fa.sharpness * 0.35);
      const sb =
        fb.technicalScore +
        (isPostTransitionStable(b) ? 24 : isSettled(b) ? 14 : 0) +
        (isPlateauCenter(b) ? 6 : 0) +
        fb.uiCompletenessScore * 16 +
        Math.min(12, fb.sharpness * 0.35);
      return sb - sa;
    });

    for (const candidateIdx of ranked) {
      if (tryPickFrame(frames[candidateIdx])) {
        break;
      }
    }
  }

  // Pass 2: Fill remaining slots up to targetCount ONLY with genuinely novel, settled technical states
  if (pickedFrames.length < targetCount) {
    const remainingRanked = validIndices
      .filter((idx) => !pickedSet.has(idx) && !unstableFlags[idx])
      .sort((a, b) => {
        const fa = frames[a];
        const fb = frames[b];
        const scoreA =
          fa.technicalScore +
          (isPostTransitionStable(a) ? 20 : isSettled(a) ? 12 : 0) +
          fa.uiCompletenessScore * 15 +
          fa.top3CellDiffFromPrev * 55 +
          fa.globalDiffFromPrev * 35;
        const scoreB =
          fb.technicalScore +
          (isPostTransitionStable(b) ? 20 : isSettled(b) ? 12 : 0) +
          fb.uiCompletenessScore * 15 +
          fb.top3CellDiffFromPrev * 55 +
          fb.globalDiffFromPrev * 35;
        return scoreB - scoreA;
      });

    for (const spacingMs of [1200, 500, 0]) {
      for (const idx of remainingRanked) {
        if (pickedFrames.length >= targetCount) break;
        const candidate = frames[idx];
        const tooClose =
          spacingMs > 0 &&
          pickedFrames.some(
            (p) => Math.abs(p.timestampMs - candidate.timestampMs) < spacingMs
          );
        if (tooClose) continue;
        if (!hasMeaningfulVisualNovelty(candidate, pickedFrames)) continue;
        tryPickFrame(candidate);
      }
      if (pickedFrames.length >= targetCount) break;
    }
  }

  // Sort strictly chronologically
  pickedFrames.sort((a, b) => a.timestampMs - b.timestampMs);

  // If more scenes than targetCount on a long video, preserve first + last anchors and bucket middle chronologically
  let finalFrames = pickedFrames;
  if (pickedFrames.length > Math.max(targetCount, 20) && config.targetSceneCount > 0) {
    const limit = Math.max(targetCount, 2);
    if (pickedFrames.length > limit) {
      const firstFrame = pickedFrames[0];
      const lastFrame = pickedFrames[pickedFrames.length - 1];
      const middle = pickedFrames.slice(1, -1);
      const middleSlots = limit - 2;
      const bucketed: AnalyzedFrame[] = [firstFrame];

      if (middleSlots > 0 && middle.length > 0) {
        const bucketSize = middle.length / middleSlots;
        for (let b = 0; b < middleSlots; b++) {
          const start = Math.floor(b * bucketSize);
          const end = Math.min(middle.length, Math.floor((b + 1) * bucketSize));
          let best = middle[start];
          for (let k = start + 1; k < end; k++) {
            const kScore = middle[k].technicalScore + middle[k].uiCompletenessScore * 15;
            const bestScore = best.technicalScore + best.uiCompletenessScore * 15;
            if (kScore > bestScore) {
              best = middle[k];
            }
          }
          if (best && !bucketed.some((x) => x.index === best.index)) {
            bucketed.push(best);
          }
        }
      }

      if (!bucketed.some((x) => x.index === lastFrame.index)) {
        bucketed.push(lastFrame);
      }
      finalFrames = bucketed.sort((a, b) => a.timestampMs - b.timestampMs);
    }
  }

  return finalFrames.map((frame, i) => ({
    frame,
    changeReason: classifyChangeReason(
      frame,
      i > 0 ? finalFrames[i - 1] : undefined,
      i === finalFrames.length - 1 && finalFrames.length > 1
    ),
  }));
}
