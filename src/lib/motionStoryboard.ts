import type {
  CameraMotionPreset,
  MotionScenePlan,
  SceneRole,
  TransitionPreset,
} from '../types/extraction.ts';

export interface FocusRegion {
  focusX: number;
  focusY: number;
  focusW: number;
  focusH: number;
}

export interface SceneVisualContextInput {
  sceneId: string;
  sceneIndex: number;
  filename: string;
  timestampFormatted: string;
  changeReason: string;
  technicalScore: number;
  meanLuma: number;
  uiStructureScore: number;
  gridMeans?: Float32Array;
  prevGridMeans?: Float32Array;
  rawOcrText?: string;
  ocrHeadline?: string;
}

const GRID_COLS = 8;
const GRID_ROWS = 6;

export function findVisualFocusRegion(
  currGrid?: Float32Array,
  prevGrid?: Float32Array
): FocusRegion {
  if (!currGrid || currGrid.length < GRID_COLS * GRID_ROWS) {
    return { focusX: 0.5, focusY: 0.45, focusW: 0.36, focusH: 0.34 };
  }

  if (!prevGrid || prevGrid.length !== currGrid.length) {
    // First scene: target upper-center UI workspace area
    return { focusX: 0.5, focusY: 0.44, focusW: 0.42, focusH: 0.38 };
  }

  let maxDiff = 0;
  const diffs = new Float32Array(GRID_COLS * GRID_ROWS);
  for (let i = 0; i < GRID_COLS * GRID_ROWS; i++) {
    const d = Math.abs(currGrid[i] - prevGrid[i]);
    diffs[i] = d;
    if (d > maxDiff) maxDiff = d;
  }

  if (maxDiff < 0.025) {
    return { focusX: 0.5, focusY: 0.46, focusW: 0.38, focusH: 0.34 };
  }

  const threshold = Math.max(0.03, maxDiff * 0.42);
  let weightedX = 0;
  let weightedY = 0;
  let totalWeight = 0;
  let minCol = GRID_COLS - 1;
  let maxCol = 0;
  let minRow = GRID_ROWS - 1;
  let maxRow = 0;

  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 0; c < GRID_COLS; c++) {
      const diff = diffs[r * GRID_COLS + c];
      if (diff >= threshold) {
        const w = diff * diff;
        const cx = (c + 0.5) / GRID_COLS;
        const cy = (r + 0.5) / GRID_ROWS;
        weightedX += cx * w;
        weightedY += cy * w;
        totalWeight += w;
        if (c < minCol) minCol = c;
        if (c > maxCol) maxCol = c;
        if (r < minRow) minRow = r;
        if (r > maxRow) maxRow = r;
      }
    }
  }

  if (totalWeight <= 0) {
    return { focusX: 0.5, focusY: 0.46, focusW: 0.36, focusH: 0.34 };
  }

  const rawX = weightedX / totalWeight;
  const rawY = weightedY / totalWeight;
  const focusX = Math.max(0.18, Math.min(0.82, Number(rawX.toFixed(3))));
  const focusY = Math.max(0.18, Math.min(0.8, Number(rawY.toFixed(3))));
  const focusW = Math.max(
    0.22,
    Math.min(0.65, Number((((maxCol - minCol + 1) / GRID_COLS) * 1.05).toFixed(3)))
  );
  const focusH = Math.max(
    0.2,
    Math.min(0.6, Number((((maxRow - minRow + 1) / GRID_ROWS) * 1.05).toFixed(3)))
  );

  return { focusX, focusY, focusW, focusH };
}

const OCR_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'your',
  'have',
  'will',
  'into',
  'you',
  'are',
  'was',
  'not',
  'but',
  'all',
  'can',
  'out',
  'use',
  'new',
  'one',
  'two',
  'step',
  'file',
  'edit',
  'view',
  'help',
  'window',
]);

export function extractCleanOcrLines(rawText: string | undefined): string[] {
  if (!rawText) return [];
  const rawLines = rawText.split(/\r?\n/);
  const cleaned: string[] = [];
  const seen = new Set<string>();

  for (const line of rawLines) {
    const normalized = line
      .replace(/[^\w\s./:@-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (normalized.length < 4 || normalized.length > 72) continue;

    // Require at least 60% alphanumeric/space to reject OCR symbol noise
    const alnumMatches = normalized.match(/[a-zA-Z0-9]/g) ?? [];
    if (alnumMatches.length < 3) continue;
    if (alnumMatches.length / normalized.length < 0.55) continue;

    // Reject single noisy repeated characters
    const words = normalized.split(' ').filter((w) => /[a-zA-Z]{2,}/.test(w));
    if (words.length === 0) continue;

    const key = normalized.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      cleaned.push(normalized);
    }
  }

  return cleaned.slice(0, 12);
}

export function extractUiKeywords(lines: string[]): string[] {
  const counts = new Map<string, number>();
  for (const line of lines) {
    for (const token of line.split(/\s+/)) {
      const clean = token.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9._-]+$/g, '');
      if (clean.length < 3 || clean.length > 26) continue;
      if (!/[a-zA-Z]{2,}/.test(clean)) continue;
      const lower = clean.toLowerCase();
      if (OCR_STOPWORDS.has(lower)) continue;
      counts.set(clean, (counts.get(clean) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, 5)
    .map(([word]) => word);
}

function classifySceneRole(
  input: SceneVisualContextInput,
  lines: string[],
  keywords: string[]
): SceneRole {
  const ocrJoined = `${lines.join(' ')} ${keywords.join(' ')}`.toLowerCase();

  if (
    input.sceneIndex === 1 &&
    (input.changeReason.toLowerCase().includes('initial') || lines.length <= 2) &&
    !/\b(terminal|npm|settings|config)\b/.test(ocrJoined)
  ) {
    return 'overview';
  }
  if (
    /\b(npm|npx|yarn|pnpm|git|docker|curl|python|bash|zsh|sudo|install|terminal|shell|command)\b/.test(
      ocrJoined
    ) ||
    ocrJoined.includes('$ ')
  ) {
    return 'terminal';
  }
  if (
    /\b(import|export|const|function|return|interface|class|async|await|\.tsx?|\.py|\.json)\b/.test(
      ocrJoined
    )
  ) {
    return 'code_editor';
  }
  if (
    /\b(settings|preferences|config|configuration|enable|toggle|permission|api|account|profile|options)\b/.test(
      ocrJoined
    )
  ) {
    return 'settings_panel';
  }
  if (
    /\b(dashboard|analytics|overview|metrics|status|projects|deployments|usage|billing|console|verification|results)\b/.test(
      ocrJoined
    )
  ) {
    return 'dashboard';
  }
  if (input.meanLuma < 85 && input.uiStructureScore >= 0.45) {
    return 'code_editor';
  }
  return 'workflow_step';
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  const sliced = text.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > 16 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

export function buildDetectedSceneTitle(input: {
  sceneIndex: number;
  changeReason: string;
  meanLuma: number;
  uiStructureScore: number;
  rawOcrText?: string;
  ocrHeadline?: string;
}): { title: string; keywords: string[] } {
  const lines = extractCleanOcrLines(input.rawOcrText);
  const keywords = extractUiKeywords(lines);
  const role = classifySceneRole(
    {
      sceneId: String(input.sceneIndex),
      sceneIndex: input.sceneIndex,
      filename: '',
      timestampFormatted: '',
      changeReason: input.changeReason,
      technicalScore: 80,
      meanLuma: input.meanLuma,
      uiStructureScore: input.uiStructureScore,
      rawOcrText: input.rawOcrText,
      ocrHeadline: input.ocrHeadline,
    },
    lines,
    keywords
  );

  const headline =
    input.ocrHeadline && input.ocrHeadline.length >= 4
      ? input.ocrHeadline
      : lines.find((l) => l.split(' ').length >= 2 && l.length >= 8) ?? lines[0];

  const roleDefaultTitles: Record<SceneRole, string> = {
    overview: 'Workspace & Tutorial Overview',
    code_editor: 'Code & Logic Implementation',
    terminal: 'Terminal Command Execution',
    settings_panel: 'Settings & Configuration Panel',
    dashboard: 'Dashboard & Interface Controls',
    workflow_step: input.changeReason || 'Active Interface Walkthrough',
  };

  let title = roleDefaultTitles[role];
  if (headline && headline.length >= 5 && headline.length <= 42) {
    title = headline;
  } else if (keywords.length >= 2) {
    title = `${keywords[0]} · ${keywords[1]}`;
  }

  return {
    title: truncateText(title, 44),
    keywords,
  };
}

function buildTextForScene(
  role: SceneRole,
  input: SceneVisualContextInput,
  lines: string[],
  keywords: string[],
  position: number,
  total: number
): { stepTitle: string; caption: string; narrationText: string } {
  const headline =
    input.ocrHeadline && input.ocrHeadline.length >= 4
      ? input.ocrHeadline
      : lines.find((l) => l.split(' ').length >= 2 && l.length >= 8) ?? lines[0];

  const keywordPhrase = keywords.slice(0, 3).join(', ');
  const isFirst = position === 0;
  const isLast = position === total - 1 && total > 1;

  const roleDefaultTitles: Record<SceneRole, string> = {
    overview: 'Workspace & Tutorial Overview',
    code_editor: 'Code & Logic Implementation',
    terminal: 'Terminal Command Execution',
    settings_panel: 'Settings & Configuration Panel',
    dashboard: 'Dashboard & Interface Controls',
    workflow_step: 'Active Interface Walkthrough',
  };

  let stepTitle = roleDefaultTitles[role];
  if (headline && headline.length >= 5 && headline.length <= 40) {
    stepTitle = headline;
  } else if (keywords.length >= 2) {
    stepTitle = `${keywords[0]} · ${keywords[1]}`;
  }
  stepTitle = truncateText(stepTitle, 42);

  let caption: string;
  if (isFirst) {
    caption = keywordPhrase
      ? `Initial workspace view featuring ${keywordPhrase}`
      : 'Initial technical workspace and layout setup';
  } else if (isLast) {
    caption = keywordPhrase
      ? `Final verified result with ${keywordPhrase}`
      : `Final walkthrough state at ${input.timestampFormatted}`;
  } else if (role === 'terminal') {
    caption = keywordPhrase
      ? `Running CLI operations (${keywordPhrase})`
      : 'Executing commands in the terminal';
  } else if (role === 'code_editor') {
    caption = keywordPhrase
      ? `Editing source code around ${keywordPhrase}`
      : 'Updating implementation files in the editor';
  } else if (role === 'settings_panel') {
    caption = keywordPhrase
      ? `Configuring ${keywordPhrase} options`
      : 'Adjusting settings and panel controls';
  } else if (role === 'dashboard') {
    caption = keywordPhrase
      ? `Reviewing ${keywordPhrase} in the dashboard`
      : 'Navigating dashboard views and live controls';
  } else {
    caption = keywordPhrase
      ? `${input.changeReason} — ${keywordPhrase}`
      : `${input.changeReason} at ${input.timestampFormatted}`;
  }
  caption = truncateText(caption, 74);

  const stepWord = `Step ${position + 1}`;
  let narrationText: string;
  if (isFirst) {
    narrationText = keywordPhrase
      ? `${stepWord} introduces the workspace, showing ${keywordPhrase}.`
      : `${stepWord} opens the main technical interface to begin the walkthrough.`;
  } else if (isLast) {
    narrationText = keywordPhrase
      ? `Finally, ${stepWord} displays the completed view for ${keywordPhrase}.`
      : `Finally, ${stepWord} confirms the completed workflow state.`;
  } else if (role === 'terminal') {
    narrationText = keywordPhrase
      ? `${stepWord} runs terminal commands focused on ${keywordPhrase}.`
      : `${stepWord} executes the next command inside the terminal.`;
  } else if (role === 'code_editor') {
    narrationText = keywordPhrase
      ? `${stepWord} updates the implementation around ${keywordPhrase}.`
      : `${stepWord} modifies the active code file in the editor.`;
  } else if (role === 'settings_panel') {
    narrationText = keywordPhrase
      ? `${stepWord} configures ${keywordPhrase} inside the settings panel.`
      : `${stepWord} opens configuration controls to update the setup.`;
  } else if (role === 'dashboard') {
    narrationText = keywordPhrase
      ? `${stepWord} highlights ${keywordPhrase} on the main dashboard.`
      : `${stepWord} switches to the dashboard to inspect updated state.`;
  } else {
    narrationText = keywordPhrase
      ? `${stepWord} focuses on the updated region showing ${keywordPhrase}.`
      : `${stepWord} captures the next interface update at ${input.timestampFormatted}.`;
  }

  return { stepTitle, caption, narrationText };
}

const CAMERA_ROTATION: CameraMotionPreset[] = [
  'zoom_focus',
  'drift_highlight',
  'pan_sweep',
  'pullback_overview',
];

const TRANSITION_ROTATION: TransitionPreset[] = [
  'smoothleft',
  'dissolve',
  'slideright',
  'wipeleft',
];

export function selectMotionKeyScenes<T extends { technicalScore: number }>(
  items: T[],
  maxScenes = 14
): T[] {
  if (items.length <= maxScenes) return items;
  if (maxScenes <= 2) return [items[0], items[items.length - 1]].slice(0, maxScenes);

  // Evenly divide middle indices and pick highest technicalScore in each bucket
  const selected: T[] = [items[0]];
  const middleCount = maxScenes - 2;
  const availableMiddle = items.length - 2;

  for (let bucket = 0; bucket < middleCount; bucket++) {
    const start = 1 + Math.floor((bucket * availableMiddle) / middleCount);
    const end = 1 + Math.floor(((bucket + 1) * availableMiddle) / middleCount);
    let bestIdx = start;
    for (let i = start + 1; i < Math.min(end, items.length - 1); i++) {
      if (items[i].technicalScore > items[bestIdx].technicalScore) {
        bestIdx = i;
      }
    }
    selected.push(items[bestIdx]);
  }

  selected.push(items[items.length - 1]);
  return selected;
}

export function buildMotionStoryboard(
  inputs: SceneVisualContextInput[]
): MotionScenePlan[] {
  if (inputs.length === 0) return [];

  const plans: MotionScenePlan[] = [];
  let prevRole: SceneRole | null = null;

  for (let i = 0; i < inputs.length; i++) {
    const item = inputs[i];
    const focus = findVisualFocusRegion(item.gridMeans, item.prevGridMeans);
    const lines = extractCleanOcrLines(item.rawOcrText);
    const keywords = extractUiKeywords(lines);
    const role = classifySceneRole(item, lines, keywords);
    const { stepTitle, caption, narrationText } = buildTextForScene(
      role,
      item,
      lines,
      keywords,
      i,
      inputs.length
    );

    const cameraMotion =
      i === 0
        ? 'pullback_overview'
        : CAMERA_ROTATION[i % CAMERA_ROTATION.length];

    const transition: TransitionPreset =
      prevRole && prevRole !== role
        ? 'fadeblack'
        : TRANSITION_ROTATION[i % TRANSITION_ROTATION.length];

    prevRole = role;

    plans.push({
      sceneId: item.sceneId,
      sceneIndex: item.sceneIndex,
      filename: item.filename,
      timestampFormatted: item.timestampFormatted,
      stepTitle,
      caption,
      narrationText,
      role,
      focusX: focus.focusX,
      focusY: focus.focusY,
      focusW: focus.focusW,
      focusH: focus.focusH,
      cameraMotion,
      transition,
      durationSec: i === 0 || i === inputs.length - 1 ? 4.4 : 4.2,
      playbackRate: 1,
      detectedKeywords: keywords,
    });
  }

  return plans;
}
